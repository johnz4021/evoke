// Codex's permission prompts and questions, answered on the page. The plugin's hook (plugin/hooks/codex.json) calls PERMISSION_TOOL on
// this session's own MCP server as Codex is about to ask (Codex never sees the tool: it isn't listed).
//
// Unlike Claude Code, Codex waits for the hook before it shows its own prompt (seen with Codex 0.173.0), so whatever
// waits here holds Codex up. The page therefore only gets a prompt the person can see there, for work that flow asked
// for: exactly one request must be in hand for the hook's chat and turn, and its page must be open.
// `{}` hands the prompt to Codex, at once if any of that doesn't hold, and later if the person chooses to answer there,
// the page closes, or nobody answers. After that the page can't see how it was answered, so it only says Codex asked.
// The call being cancelled (Esc in Codex, or Codex's own time limit) takes the prompt off the page.
// Questions work the same way, in two forms. QUESTION_TOOL (illuminate's own, offered to Codex, since its own question
// tool is off outside plan mode): the answer is the tool's result. Codex's own question, in plan mode: the plugin's hook
// refuses it with the person's answer as the reason, which Codex reads, and its window never asks.
// Hooks: https://learn.chatgpt.com/docs/hooks
import * as crypto from 'node:crypto';
import type { AskReply, Asking } from '../agent';
import type { AtWork } from '../bridge';
import { text, type Extra, type Text } from './common';
import { answersText, questionsOf } from './during';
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

/** Codex's question tool on the page; not one of Codex's own. */
export const QUESTION_TOOL = 'illuminate_question';
const IN_CHAT = text('The page isn\'t in front of the person right now, so ask them in this chat instead, and end your turn to wait for their answer. Then carry on with the request.');
const NOT_YET = text('They haven\'t answered yet, and the question is still on the page. Call illuminate_question again with the same questions to keep waiting.');
const NO_ANSWER = text('They haven\'t answered. Go with what you think is best, and say in what you hand in what you decided and why.');

type Open = {
  ask: Asking;
  at: AtWork;
  /** What Codex gets for each reply, and when it is to ask itself. */
  reply: (r: Exclude<AskReply, null>) => Text;
  handed: Text;
  /** What Codex gets when they press Stop meanwhile. */
  refused: (why: string) => Text;
  /** Ends the call that waits; null between two calls waiting for the same question. */
  settle: ((r: Text) => void) | null;
  /** The answer, when it came between two calls. */
  got?: Text;
  stop: () => void;
};

export function createCodexPermissions(o: {
  /** The request this chat and turn are working on, if it's clear which; `prompts`: only where the person answers Codex's prompts. */
  requestOf: (thread: string, turn: string, prompts: boolean) => AtWork | null;
  /** Codex asks the person in its own chat about this request, so its turn ends to wait for them. */
  inChat: (id: string) => void;
  /** Whether a page that shows this prompt is open, and in view. */
  showing: (id: string) => Promise<'in view' | 'open' | null>;
  /** How long the page can answer before Codex asks itself (default 5 min). */
  waitMs?: number;
  /** How long one call to QUESTION_TOOL can wait, and how long the person has in all. */
  questionMs: number;
  answerMs: number;
  /** How long the page can be gone before Codex asks itself (default 3 s, enough for a reload). */
  goneMs?: number;
  /** How long it can be open but out of view (another tab, a minimized window) before Codex asks itself (default 1 min). */
  hiddenMs?: number;
}) {
  const open: Open[] = [];
  const goneMs = o.goneMs ?? 3_000;
  const hiddenMs = o.hiddenMs ?? 60_000;

  const show = (at: AtWork) => at.asking(open.filter((x) => x.at.id === at.id).map((x) => x.ask));
  function drop(a: Open, answer: Text) {
    const i = open.indexOf(a);
    if (i < 0) return;
    open.splice(i, 1);
    a.stop();
    show(a.at);
    a.settle?.(answer);
  }
  /** Codex shows its own prompt now. Said as something that happened, since how it ends can't be seen from here. */
  const handOver = (a: Open) => {
    if (!open.includes(a)) return;
    if (a.ask.questions) o.inChat(a.at.id);
    a.got = a.handed;
    drop(a, a.handed);
    a.at.say(a.ask.questions ? 'Codex is asking you something in its own window' : `Codex asked in its own window to ${a.ask.what}`);
  };

  /** Puts it on the page, and hands it to Codex once the page isn't the place to answer it any more. */
  function put(at: AtWork, ask: Omit<Asking, 'id' | 'handTo'>, how: Pick<Open, 'reply' | 'handed' | 'refused'>, waitMs: number): Open {
    const timers: ReturnType<typeof setInterval>[] = [];
    const a: Open = { ask: { id: crypto.randomUUID(), ...ask, handTo: 'Codex' }, at, ...how, settle: null, stop: () => { for (const t of timers) clearInterval(t); } };
    open.push(a);
    show(at);
    let lastOpen = 0; // never: with no page open now, Codex asks straight away
    let lastInView = Date.now();
    const look = async () => {
      const page = await o.showing(a.ask.id);
      const now = Date.now();
      if (page) lastOpen = now;
      if (page === 'in view') lastInView = now;
      if (now - lastOpen > goneMs || now - lastInView > hiddenMs) handOver(a);
    };
    timers.push(setTimeout(() => handOver(a), waitMs), setInterval(() => void look(), Math.min(1_000, goneMs, hiddenMs)));
    for (const t of timers) t.unref?.();
    void look();
    return a;
  }

  /** Waits for what becomes of it. `left`: what the call gets if it can't wait longer (the question stays up), after `ms`. */
  const wait = (a: Open, extra: Extra, left?: { ms: number; text: Text }) => new Promise<Text>((resolve) => {
    const timer = left ? setTimeout(() => finish(left.text), left.ms) : null;
    const finish = (r: Text) => {
      if (timer) clearTimeout(timer);
      extra.signal.removeEventListener('abort', gone);
      a.settle = null;
      resolve(r);
    };
    const gone = () => drop(a, NO_DECISION);
    a.settle = finish;
    extra.signal.addEventListener('abort', gone, { once: true });
    if (extra.signal.aborted) gone();
  });

  /** Questions asked with QUESTION_TOOL, kept while Codex waits for them in several calls. */
  const questions = new Map<string, Open>();

  return {
    /** A call from the plugin's hook: Codex is about to ask for permission. */
    async call(args: Record<string, unknown>, extra: Extra): Promise<Text> {
      const at = o.requestOf(String(args.session ?? ''), String(args.turn ?? ''), true);
      if (!at) return NO_DECISION;
      const what = describeCodexAsk(String(args.tool ?? ''), args.input, args.cwd);
      // Never approved here half seen.
      if (!what) {
        at.say('Codex asked for your permission in its own window');
        return NO_DECISION;
      }
      return wait(put(at, what, { reply: (r) => decide(r === true), handed: NO_DECISION, refused: () => decide(false) }, o.waitMs ?? 5 * 60_000), extra);
    },
    /** A call from the plugin's hook: Codex is about to ask the person something with its own question tool. */
    async own(args: Record<string, unknown>, extra: Extra): Promise<Text> {
      const at = o.requestOf(String(args.session ?? ''), String(args.turn ?? ''), false);
      const asked = at && questionsOf(args.input);
      if (!asked) return NO_DECISION;
      return wait(put(at, { what: 'ask you something', questions: asked }, {
        reply: (r) => deny(answersText(asked, answersIn(r))),
        handed: NO_DECISION,
        refused: deny,
      }, o.waitMs ?? 5 * 60_000), extra);
    },
    /** QUESTION_TOOL: Codex asks the person something on the page. */
    async ask(at: AtWork | null, args: Record<string, unknown>, extra: Extra): Promise<Text> {
      if (!at) return text('You have no illuminate request in hand, so ask the person in this chat.', true);
      const asked = questionsOf(args);
      if (!asked) return text('Pass 1 to 6 `questions`, each with its own `question` and any `options` (`label`, `description`).', true);
      const key = `${at.id} ${JSON.stringify(asked)}`;
      let a = questions.get(key);
      if (!a) {
        a = put(at, { what: 'ask you something', questions: asked }, { reply: (r) => text(answersText(asked, answersIn(r))), handed: IN_CHAT, refused: (why) => text(why) }, 2 ** 30);
        questions.set(key, a);
        const late = setTimeout(() => { a!.got ??= NO_ANSWER; drop(a!, NO_ANSWER); }, o.answerMs);
        late.unref?.();
        const stop = a.stop;
        a.stop = () => { clearTimeout(late); stop(); };
      }
      const r = a.got ?? await wait(a, extra, { ms: o.questionMs, text: NOT_YET });
      if (r !== NOT_YET) questions.delete(key);
      return r;
    },
    /** The person's answer on the page (null: they'd rather answer in Codex). False when it isn't being asked any more. */
    answer(id: string, reply: AskReply): boolean {
      const a = open.find((x) => x.ask.id === id);
      if (!a || (reply !== null && (typeof reply === 'object') !== !!a.ask.questions)) return false;
      if (reply === null) handOver(a);
      else {
        a.got = a.reply(reply);
        drop(a, a.got);
      }
      return true;
    },
    /** They pressed Stop on the page: what is being asked for it is refused. */
    refuse(request: string, why: string) {
      for (const a of open.filter((x) => x.at.id === request)) drop(a, a.refused(why));
    },
    /** Whether something is being asked about a request, so it is the person it waits for. */
    open: (request: string) => open.some((a) => a.at.id === request),
    /** A request was finished with, or (no id) illuminate closed: nothing is asked for it any more. */
    clear(request?: string) {
      for (const a of open.filter((x) => !request || x.at.id === request)) drop(a, NO_DECISION);
      for (const [key, a] of questions) if (!request || a.at.id === request) questions.delete(key);
    },
  };
}

/** Refuses a step before Codex takes it, saying why. */
const deny = (why: string): Text => text(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: why } }));
const answersIn = (r: Exclude<AskReply, null>): Record<string, string> => (typeof r === 'object' ? r.answers : {});
