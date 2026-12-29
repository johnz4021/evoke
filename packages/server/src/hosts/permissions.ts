// Claude Code's permission prompts and questions, shown on the page while it works for illuminate, so a build doesn't sit waiting in a
// terminal nobody is looking at. The plugin's hooks (plugin/hooks/claude-code.json) call these two tools on this session's own
// MCP server; Claude never sees them (they aren't listed). No channel flag is needed.
// - PermissionRequest runs as Claude Code asks, and its answer can allow or deny. The terminal's own prompt shows at the
//   same time and whichever is answered first wins (seen with Claude Code 2.1.345), so waiting here never blocks anyone.
// - Notification (`permission_prompt`, after about 6 s) also covers prompts that hook never sees, like computer use asking
//   to control an app. Those can't be answered from here: the page says to go to the terminal.
// A "no" in the terminal cancels the hook's call. A "yes" tells us nothing, so a prompt is also over once the step it was
// for is (`stepped`, steps.ts).
// - A question for them (AskUserQuestion) comes the same way, in auto mode too: allowing it with the answers filled in
//   answers it (seen with Claude Code 2.1.345).
// Hooks: https://code.claude.com/docs/en/hooks
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import type { AskReply, Asking } from '../agent';
import type { AtWork, Bridge } from '../bridge';
import { plain, text, type Extra, type Text } from './common';
import { questionsOf } from './during';

export const PERMISSION_TOOL = 'illuminate_hook_permission';
export const WAITING_TOOL = 'illuminate_hook_waiting';
export const isHookTool = (name: string): boolean => name === PERMISSION_TOOL || name === WAITING_TOOL;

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
      message: 'The person said no to this on the illuminate page. Don\'t do the same thing another way. Carry on with what you can do without it, and say in your reply what you left out because of it.',
    },
  },
}));

/** Their answers to Claude Code's questions: the tool runs with them filled in, so it doesn't ask again. */
const answered = (input: Record<string, unknown>, answers: Record<string, string>): Text =>
  text(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow', updatedInput: { ...input, answers } } } }));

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
  if (tool === 'AskUserQuestion') {
    const questions = questionsOf(input);
    if (questions) return { what: CHOICES[tool]!, questions };
  }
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

type Open = Asking & { by: string; input: Record<string, unknown>; settle: (r: Text) => void };

export function createPermissions(o: { bridge: Bridge; /** How long the page can answer before only the terminal can (default 25 min). */ waitMs?: number }) {
  const open: Open[] = [];
  /** Tells the flow being worked on; kept so what it was told can be taken back once its request is handed in. */
  let tell: AtWork | null = null;

  const show = () => tell?.asking(open.map(({ by: _by, input: _input, settle: _settle, ...a }) => a));
  const word = (v: unknown) => String(v ?? '').replace(/[^\w-]/g, '').slice(0, 80);
  const byOf = (session: unknown, agent: unknown) => `${word(session) || 'session'}.${word(agent) || 'main'}`;

  function drop(gone: Open[], answer: Text = NO_DECISION) {
    if (!gone.length) return;
    for (const a of gone) {
      const i = open.indexOf(a);
      if (i >= 0) open.splice(i, 1);
      a.settle(answer);
    }
    show();
    if (!open.length) tell = null;
  }

  function add(a: Open) {
    // One session (or subagent) asks one thing at a time, so an earlier one was answered in the terminal.
    drop(open.filter((x) => x.by === a.by));
    tell = o.bridge.working() ?? tell;
    open.push(a);
    show();
  }

  return {
    /** A call from one of the plugin's hooks. */
    async call(name: string, args: Record<string, unknown>, extra: Extra): Promise<Text> {
      // Only while Claude is on illuminate's work: the person's own prompts in the terminal are none of its business.
      if (!o.bridge.working()) return NO_DECISION;
      const id = crypto.randomUUID();
      const by = byOf(args.session, args.agent);
      if (name === WAITING_TOOL) {
        if (!open.some((x) => x.by.startsWith(`${by.split('.')[0]}.`))) add({ id, what: '', inTerminal: true, by, input: {}, settle: () => {} });
        return NO_DECISION;
      }
      let input: Record<string, unknown> | null = null;
      try {
        input = JSON.parse(String(args.input ?? '')) as Record<string, unknown>;
      } catch { /* unreadable: answered in the terminal */ }
      const tool = String(args.tool ?? '');
      const ask: Omit<Asking, 'id'> = input && typeof input === 'object' ? describeAsk(tool, input, String(args.cwd ?? '')) : { what: `use ${tool}`, inTerminal: true };
      if (ask.inTerminal) {
        add({ id, ...ask, by, input: {}, settle: () => {} });
        return NO_DECISION;
      }
      return new Promise<Text>((resolve) => {
        const mine: Open = { id, ...ask, by, input: input ?? {}, settle: (r) => { clearTimeout(late); extra.signal.removeEventListener('abort', gone); resolve(r); } };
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
    /** The person's answer on the page. False when it isn't being asked any more, or can't be answered that way. */
    answer(id: string, reply: AskReply): boolean {
      const a = open.find((x) => x.id === id && !x.inTerminal);
      if (!a || reply === null || (typeof reply === 'object') !== !!a.questions) return false;
      if (typeof reply === 'boolean') drop([a], decide(reply));
      else {
        // By the questions as Claude wrote them: the page shows hidden characters written out.
        const asked = a.input.questions as { question: string }[];
        drop([a], answered(a.input, Object.fromEntries(a.questions!.map((q, i) => [asked[i]!.question, reply.answers[q.question] ?? '']))));
      }
      return true;
    },
    /** The session (or one of its subagents) finished a step, so whatever it asked before that was answered. */
    stepped(session: string, agent: string) {
      drop(open.filter((x) => x.by === byOf(session, agent)));
    },
    /** Work was handed in, or illuminate closed: nothing is being asked any more. */
    clear: (answer?: Text) => drop([...open], answer),
  };
}
