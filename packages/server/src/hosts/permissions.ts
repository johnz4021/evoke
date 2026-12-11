// Claude Code's permission prompts, shown on the map while it works for illuminate, so a build doesn't sit waiting in a
// terminal nobody is looking at. The plugin's hooks (plugin/hooks/claude-code.json) call these two tools on this session's own
// MCP server; Claude never sees them (they aren't listed). No channel flag is needed.
// - PermissionRequest runs as Claude Code asks, and its answer can allow or deny. The terminal's own prompt shows at the
//   same time and whichever is answered first wins (seen with Claude Code 2.1.345), so waiting here never blocks anyone.
// - Notification (`permission_prompt`, after about 6 s) also covers prompts that hook never sees, like computer use asking
//   to control an app. Those can't be answered from here: the page says to go to the terminal.
// A "no" in the terminal cancels the hook's call. A "yes" tells us nothing, so while something is being asked a marker
// file is left for the plugin's `settled.mjs`, which removes it once the step is over (PostToolBatch). That one is a
// quiet background script, since a hook calling an MCP server that isn't running prints an error after every step.
// Hooks: https://code.claude.com/docs/en/hooks
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Asking } from '../agent';
import type { AtWork, Bridge } from '../bridge';
import { text, type Extra, type Text } from './common';

export const PERMISSION_TOOL = 'illuminate_hook_permission';
export const WAITING_TOOL = 'illuminate_hook_waiting';
export const isHookTool = (name: string): boolean => name === PERMISSION_TOOL || name === WAITING_TOOL;

/** Where markers go. `plugin/hooks/settled.mjs` uses the same folder. */
export const ASKING_DIR = path.join(os.homedir(), '.cache', 'illuminate', 'asking');
/** The longest text the page is asked to approve: anything longer is answered in the terminal, never cut short here. */
const MOST = 20_000;
/** Tools whose prompt is a question or a choice, which yes or no doesn't answer. */
const CHOICES: Record<string, string> = { AskUserQuestion: 'ask you something', ExitPlanMode: 'show you its plan' };
/** Hands the prompt back to the agent's own program. */
export const NO_DECISION = text('{}');

/** The person's answer, as a PermissionRequest hook gives it (Claude Code and Codex read the same). */
export const decide = (allow: boolean): Text => text(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'PermissionRequest',
    decision: allow ? { behavior: 'allow' } : {
      behavior: 'deny',
      message: 'The person said no to this on the illuminate map. Don\'t do the same thing another way. Carry on with what you can do without it, and say in your reply what you left out because of it.',
    },
  },
}));

/** Characters that don't show, or that reorder text, written out: what is approved must be what is read. */
const plain = (s: string): string =>
  s.replace(/\r\n/g, '\n').replace(/(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`);

/** One thing to approve: in words, with the command or change itself whole (or not here at all, when it's too long). */
export function describeChange(what: string, detail = '', why = ''): Omit<Asking, 'id'> {
  const d = plain(detail);
  if (d.length > MOST) return { what: plain(what), inTerminal: true };
  return { what: plain(what), ...(d ? { detail: d } : {}), ...(why ? { why: plain(why).slice(0, 300) } : {}) };
}

/** What Claude Code is asking to do, in words, with the command or change itself. */
export function describeAsk(tool: string, input: Record<string, unknown>, cwd: string): Omit<Asking, 'id'> {
  const str = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const file = (p: string) => {
    const rel = cwd ? path.relative(cwd, p) : p;
    return plain(rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : p);
  };
  const marked = (mark: string, s: string) => s.split('\n').map((l) => `${mark} ${l}`).join('\n');
  const ask = describeChange;
  const choice = CHOICES[tool];
  if (choice) return { what: choice, inTerminal: true };
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
    case 'Monitor':
      return ask(input.dangerouslyDisableSandbox === true ? 'run a command outside its sandbox' : 'run a command', str('command'), str('description'));
    case 'Write':
      return ask(`write ${file(str('file_path'))}`, marked('+', str('content').replace(/\n$/, '')));
    case 'Edit':
      return ask(`edit ${file(str('file_path'))}${input.replace_all === true ? ', everywhere this appears' : ''}`, `${marked('-', str('old_string'))}\n${marked('+', str('new_string'))}`);
    case 'Read':
      return ask(`read ${file(str('file_path'))}`);
    case 'WebFetch':
      return ask('open a web page', str('url'));
    case 'WebSearch':
      return ask('search the web', str('query'));
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool);
  return ask(mcp ? `use ${plain(mcp[2]!)} (${plain(mcp[1]!)})` : `use ${plain(tool)}`, Object.keys(input).length ? JSON.stringify(input, null, 2) : '');
}

type Open = Asking & { by: string; settle: (r: Text) => void };

export function createPermissions(o: { bridge: Bridge; dir?: string; /** How long the page can answer before only the terminal can (default 25 min). */ waitMs?: number; pollMs?: number }) {
  const dir = o.dir ?? ASKING_DIR;
  const open: Open[] = [];
  /** Tells the map being worked on; kept so what it was told can be taken back once its request is handed in. */
  let tell: AtWork | null = null;
  let polling: ReturnType<typeof setInterval> | null = null;

  const marker = (by: string) => path.join(dir, by);
  const show = () => tell?.asking(open.map(({ by: _by, settle: _settle, ...a }) => a));

  function drop(gone: Open[], answer: Text = NO_DECISION) {
    if (!gone.length) return;
    for (const a of gone) {
      const i = open.indexOf(a);
      if (i >= 0) open.splice(i, 1);
      a.settle(answer);
      if (!open.some((x) => x.by === a.by)) fs.rmSync(marker(a.by), { force: true });
    }
    show();
    if (!open.length) {
      if (polling) clearInterval(polling);
      polling = null;
      tell = null;
    }
  }

  function add(a: Open) {
    // One session (or subagent) asks one thing at a time, so an earlier one was answered in the terminal.
    drop(open.filter((x) => x.by === a.by));
    tell = o.bridge.working() ?? tell;
    open.push(a);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(marker(a.by), '');
    } catch { /* a "yes" in the terminal then shows once the request is handed in */ }
    show();
    polling ??= setInterval(() => drop(open.filter((x) => !fs.existsSync(marker(x.by)))), o.pollMs ?? 500);
    polling.unref?.();
  }

  return {
    /** A call from one of the plugin's hooks. */
    async call(name: string, args: Record<string, unknown>, extra: Extra): Promise<Text> {
      // Only while Claude is on illuminate's work: the person's own prompts in the terminal are none of its business.
      if (!o.bridge.working()) return NO_DECISION;
      const id = crypto.randomUUID();
      const word = (v: unknown) => String(v ?? '').replace(/[^\w-]/g, '').slice(0, 80);
      const by = `${word(args.session) || 'session'}.${word(args.agent) || 'main'}`;
      if (name === WAITING_TOOL) {
        if (!open.some((x) => x.by.startsWith(`${by.split('.')[0]}.`))) add({ id, what: '', inTerminal: true, by, settle: () => {} });
        return NO_DECISION;
      }
      let input: Record<string, unknown> | null = null;
      try {
        input = JSON.parse(String(args.input ?? '')) as Record<string, unknown>;
      } catch { /* unreadable: answered in the terminal */ }
      const tool = String(args.tool ?? '');
      const ask: Omit<Asking, 'id'> = input && typeof input === 'object' ? describeAsk(tool, input, String(args.cwd ?? '')) : { what: `use ${tool}`, inTerminal: true };
      if (ask.inTerminal) {
        add({ id, ...ask, by, settle: () => {} });
        return NO_DECISION;
      }
      return new Promise<Text>((resolve) => {
        const mine: Open = { id, ...ask, by, settle: (r) => { clearTimeout(late); extra.signal.removeEventListener('abort', gone); resolve(r); } };
        const gone = () => drop([mine]);
        // Before Claude Code gives up on this call itself: the terminal still has the prompt, so say to answer there.
        const late = setTimeout(() => {
          mine.inTerminal = true;
          show();
          mine.settle(NO_DECISION);
        }, o.waitMs ?? 25 * 60_000);
        late.unref?.();
        extra.signal.addEventListener('abort', gone, { once: true });
        add(mine);
        if (extra.signal.aborted) gone();
      });
    },
    /** The person's answer on the page. False when it isn't being asked any more. */
    answer(id: string, allow: boolean): boolean {
      const a = open.find((x) => x.id === id && !x.inTerminal);
      if (!a) return false;
      drop([a], decide(allow));
      return true;
    },
    /** Work was handed in, or illuminate closed: nothing is being asked any more. */
    clear: () => drop([...open]),
  };
}
