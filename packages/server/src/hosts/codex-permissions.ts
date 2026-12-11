// Codex's permission prompts, answered on the map. The plugin's hook (plugin/hooks/codex.json) calls PERMISSION_TOOL on
// this session's own MCP server as Codex is about to ask (Codex never sees the tool: it isn't listed).
//
// Unlike Claude Code, Codex waits for the hook before it shows its own prompt (seen with Codex 0.173.0), so whatever
// waits here holds Codex up. The map therefore only gets a prompt the person can see there, for work that map asked
// for: exactly one request must be in hand for the hook's chat and turn, and a page on that map must be open.
// `{}` hands the prompt to Codex, at once if any of that doesn't hold, and later if the person chooses to answer there,
// the page closes, or nobody answers. After that the map can't see how it was answered, so it only says Codex asked.
// The call being cancelled (Esc in Codex, or Codex's own time limit) takes the prompt off the map.
// Hooks: https://learn.chatgpt.com/docs/hooks
import * as crypto from 'node:crypto';
import type { Asking } from '../agent';
import type { AtWork } from '../bridge';
import { text, type Extra, type Text } from './common';
import { decide, describeAsk, describeChange, NO_DECISION } from './permissions';

/** The longest reason shown with a command; Codex's may say what it gets (network, folders), so it is never cut. */
const WHY_MOST = 300;

/**
 * What Codex is asking to do: in words, with the command or change itself, where it runs, and the most that allowing it
 * can mean (the hook doesn't say what access goes with it). Null when the page couldn't show all of that: a tool or a
 * payload not seen before, or text too long. Then Codex asks itself.
 */
export function describeCodexAsk(tool: string, input: unknown, cwd: unknown): Omit<Asking, 'id'> | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const { command, description, ...rest } = input as Record<string, unknown>;
  const shown = (a: Omit<Asking, 'id'>) => (a.inTerminal ? null : a);
  if (/^mcp__.+?__.+$/.test(tool)) return shown(describeAsk(tool, input as Record<string, unknown>, ''));
  if (typeof command !== 'string' || !command.trim() || Object.keys(rest).length || typeof cwd !== 'string' || !cwd) return null;
  if (description !== undefined && description !== null && (typeof description !== 'string' || description.length > WHY_MOST)) return null;
  const why = typeof description === 'string' ? description : '';
  const where = describeChange(cwd).what;
  if (tool === 'Bash') return shown({ ...describeChange('run a command', command, why), where, scope: 'If you allow it, it can run outside Codex\'s sandbox.' });
  if (tool !== 'apply_patch') return null;

  const lines = command.trimEnd().split('\n');
  if (lines.shift() !== '*** Begin Patch' || lines.pop() !== '*** End Patch') return null;
  const files = lines.flatMap((l) => {
    const m = /^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(l);
    return m ? [{ verb: m[1] === 'Add' ? 'write' : m[1] === 'Update' ? 'edit' : 'delete', file: m[2]! }] : [];
  });
  if (!files.length) return null;
  const what = files.length === 1 ? `${files[0]!.verb} ${files[0]!.file}` : `edit ${files.length} files`;
  // Marked the way the page shows a change; the patch's own file lines stay.
  const detail = lines.map((l) => (/^[+-]/.test(l) ? `${l[0]} ${l.slice(1)}` : l)).join('\n');
  return shown({ ...describeChange(what, detail, why), where, scope: 'If you allow it, it can write outside the project.' });
}

type Open = { ask: Asking; request: string; at: AtWork; settle: (r: Text) => void };

export function createCodexPermissions(o: {
  /** The request this chat and turn are working on, if any. */
  requestOf: (thread: string, turn: string) => { id: string; at: AtWork } | null;
  /** Whether a page that shows this prompt is open, and in view. */
  showing: (id: string) => Promise<'in view' | 'open' | null>;
  /** How long the map can answer before Codex asks itself (default 5 min). */
  waitMs?: number;
  /** How long the page can be gone before Codex asks itself (default 3 s, enough for a reload). */
  goneMs?: number;
  /** How long it can be open but out of view (another tab, a minimized window) before Codex asks itself (default 1 min). */
  hiddenMs?: number;
}) {
  const open: Open[] = [];
  const goneMs = o.goneMs ?? 3_000;
  const hiddenMs = o.hiddenMs ?? 60_000;

  function drop(a: Open, answer: Text) {
    const i = open.indexOf(a);
    if (i < 0) return;
    open.splice(i, 1);
    show(a);
    a.settle(answer);
  }
  const show = (a: Open) => a.at.asking(open.filter((x) => x.request === a.request).map((x) => x.ask));
  /** Codex shows its own prompt now. Said as something that happened, since how it ends can't be seen from here. */
  const handOver = (a: Open) => {
    if (!open.includes(a)) return;
    drop(a, NO_DECISION);
    a.at.say(`Codex asked in its own window to ${a.ask.what}`);
  };

  return {
    /** A call from the plugin's hook. */
    async call(args: Record<string, unknown>, extra: Extra): Promise<Text> {
      const work = o.requestOf(String(args.session ?? ''), String(args.turn ?? ''));
      if (!work) return NO_DECISION;
      const tool = String(args.tool ?? '');
      const what = describeCodexAsk(tool, args.input, args.cwd);
      // Never approved here half seen.
      if (!what) {
        work.at.say('Codex asked for your permission in its own window');
        return NO_DECISION;
      }
      return new Promise<Text>((resolve) => {
        const timers: ReturnType<typeof setInterval>[] = [];
        const gone = () => drop(a, text('{}'));
        const a: Open = {
          ask: { id: crypto.randomUUID(), ...what, handTo: 'Codex' },
          request: work.id,
          at: work.at,
          settle: (r) => {
            for (const t of timers) clearInterval(t);
            extra.signal.removeEventListener('abort', gone);
            resolve(r);
          },
        };
        open.push(a);
        show(a);
        extra.signal.addEventListener('abort', gone, { once: true });
        if (extra.signal.aborted) return gone();
        const late = setTimeout(() => handOver(a), o.waitMs ?? 5 * 60_000);
        let lastOpen = 0; // never: with no page open now, Codex asks straight away
        let lastInView = Date.now();
        const look = async () => {
          const page = await o.showing(a.ask.id);
          const now = Date.now();
          if (page) lastOpen = now;
          if (page === 'in view') lastInView = now;
          if (now - lastOpen > goneMs || now - lastInView > hiddenMs) handOver(a);
        };
        timers.push(late, setInterval(() => void look(), Math.min(1_000, goneMs, hiddenMs)));
        for (const t of timers) t.unref?.();
        void look();
      });
    },
    /** The person's answer on the page (null: they'd rather answer in Codex). False when it isn't being asked any more. */
    answer(id: string, allow: boolean | null): boolean {
      const a = open.find((x) => x.ask.id === id);
      if (!a) return false;
      if (allow === null) handOver(a);
      else drop(a, decide(allow));
      return true;
    },
    /** A request was finished with, or (no id) illuminate closed: nothing is asked for it any more. */
    clear(request?: string) {
      for (const a of open.filter((x) => !request || x.request === request)) drop(a, NO_DECISION);
    },
  };
}
