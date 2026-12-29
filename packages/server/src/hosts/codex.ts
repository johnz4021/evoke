// illuminate in Codex. Codex starts the same MCP server as Claude Code (it names itself "codex-mcp-client" in the
// initialize request; host.ts), and here it works differently:
// - the page opens in the default browser. A chat that passed its id (`thread_id`, or the desktop app's
//   `_meta.threadId`) is paired: things are said on the page, and work started there reaches the chat as a queued
//   turn (`codex queue`, codex-queue.ts) carrying a ticket that `illuminate_next` claims. That is the job
//   `illuminate_listen` does in Claude Code, which Codex can't do: it has no background calls and drops notifications
//   it doesn't know. A later chat that opens the page takes the pairing over;
// - without pairing (no chat id, a Codex too old to take queued turns, or no CLI with `queue` found), the person says it
//   in the chat, and the page says why when they can change it (`whyChat`); `illuminate_say` passes it to the flow that
//   is open. A paired chat can be used that way too;
// - no call waits longer than about 40 s (Codex's tool timeout), and `illuminate_next` is how Codex carries on waiting;
// - a request longer than Codex keeps of a tool result comes in parts (`illuminate_more`);
// - what it needs permission for, and what it wants to ask the person, is asked on the page first, and in Codex only after
//   (codex-permissions.ts);
// - the plugin's script says when it takes a step and when its turn ends (steps.ts), which is how what the person says on
//   the page, or that they pressed Stop, reaches it meanwhile. Nothing is said when it runs into its usage limit (seen with
//   Codex 0.173.0), so the page says when it has taken no step for a while.
import { randomUUID } from 'node:crypto';
import type { AtWork, BridgeRequest } from '../bridge';
import type { AgentHost } from '../host';
import type { IlluminateServer } from '../server';
import { browserLink, local, requestText, text, withHostTools, type ChannelKit, type Extra, type HostAdapter, type ToolDef } from './common';
import { createCodexPermissions, QUESTION_TOOL } from './codex-permissions';
import { gaveUp, reminder, saidText, stopText } from './during';
import { PERMISSION_TOOL } from './permissions';
import { findQueueCommand, QUEUE_SINCE, queueRequest, takesQueuedTurns } from './codex-queue';
import { createNow } from './now';
import { createSteps, type Step } from './steps';

export const CODEX_CLIENT = 'codex-mcp-client';

/** What the plugin's hook on Codex's own question tool calls. Not listed. */
export const OWN_QUESTION_TOOL = 'illuminate_hook_question';
const STOP = stopText('End your turn with a few words at most. If they say something else on the page, it reaches this chat by itself.');

export const CODEX: AgentHost = {
  id: 'codex',
  name: 'Codex',
  page: { name: 'Codex', asks: 'chat' },
  claimed: 'Codex is working on this in the Codex chat',
  waiting: 'Waiting for Codex to pick this up',
  // Without a paired chat, Codex can't be woken from the page, so this is said as soon as it's clear nobody has it.
  notPickedUp: 'Codex can\'t see work started on this page. In the Codex chat, say "carry on with illuminate", and it will pick this up.',
  neverPickedUp: 'Codex never picked this up, so nothing was done. Say it in the Codex chat instead.',
  nudgeMs: 1_500,
  // Codex's documented default tool timeout is 60 s; progress doesn't extend it.
  waitMs: 40_000,
};

/** Codex once a chat is paired: it is said on the page, and a queued turn may wait behind one already running. */
const PAIRED: AgentHost = {
  ...CODEX,
  page: { name: 'Codex', asks: 'page' },
  nudgeMs: 30_000,
  notPickedUp: 'Waiting for Codex. If the chat is idle, say “carry on with illuminate” there.',
};

/** Codex's part of the channel's instructions (sent to every client, so each agent's part is headed). */
export const CODEX_INSTRUCTIONS = [
  'In Codex (no illuminate_listen there):',
  '- Pass `repo`, the absolute path of the project, to illuminate_ux, and `thread_id`, the current chat\'s UUID (printenv CODEX_THREAD_ID), if available: then what the person says on the page reaches this chat. It comes as a queued message that names a ticket: call illuminate_next with that ticket. illuminate opens their default browser; give them the link in case the tab didn\'t appear.',
  '- When the person says something about the flow here in the chat (a screen, how it looks, a change), call illuminate_say with it: it joins the conversation on the page, and your reply shows there.',
  '- If something about the work is really the person\'s to decide, call illuminate_question: it shows on the page, where they are. Don\'t ask it in the chat.',
  '- A long request comes in parts: read every part with illuminate_more before you start. If a result says illuminate is still working, or the person says to carry on with illuminate, call illuminate_next.',
];

const OWN_TOOLS: ToolDef[] = [
  {
    name: 'illuminate_say',
    description: 'Pass on something the person said in this chat about a flow that is open in the browser, as if they had said it on its page. Returns the first piece of work for you to do; what you hand in shows on the page.',
    annotations: local('Say it on the page'),
    inputSchema: {
      type: 'object',
      properties: {
        said: { type: 'string', maxLength: 4000, description: 'What they said, in their own words.' },
        url: { type: 'string', description: 'The page\'s current URL in the browser (http://127.0.0.1:…/ux/…), if you know it.' },
      },
      required: ['said'],
    },
  },
  {
    name: 'illuminate_more',
    description: 'Read the next part of an illuminate request that came in parts. Read every part before you start on it.',
    annotations: local('Read the rest of a request', true),
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string' },
        part: { type: 'number', description: 'Which part (2 for the second). Leave out for the next one.' },
      },
      required: ['request_id'],
    },
  },
  {
    name: QUESTION_TOOL,
    description: 'Ask the person to decide something while you work on an illuminate request. It shows on the page they are looking at, with your options as buttons and room for their own answer; returns what they answered. Only for what is really theirs to decide.',
    annotations: local('Ask on the page'),
    inputSchema: {
      type: 'object',
      properties: {
        questions: {
          type: 'array', minItems: 1, maxItems: 6,
          items: {
            type: 'object',
            properties: {
              question: { type: 'string', description: 'In plain words, without code where it can be.' },
              options: { type: 'array', maxItems: 6, items: { type: 'object', properties: { label: { type: 'string', description: 'A few words.' }, description: { type: 'string', description: 'What choosing it means.' } }, required: ['label'] } },
              multiSelect: { type: 'boolean', description: 'More than one option can be picked.' },
            },
            required: ['question', 'options'],
          },
        },
      },
      required: ['questions'],
    },
  },
];

/** How the shared tools read in Codex. */
function inCodex(tool: ToolDef): ToolDef {
  const props = { ...(tool.inputSchema.properties as Record<string, unknown>) };
  if (tool.name === 'illuminate_next') {
    return {
      ...tool,
      description: 'Get the next piece of work illuminate has for you, waiting up to 40 seconds for it. Call it when a result says illuminate is still working, when a queued turn supplies a ticket, or when the person says to carry on with illuminate.',
      inputSchema: { ...tool.inputSchema, properties: { ...props, ticket: { type: 'string', description: 'The opaque ticket from a queued Illuminate message. Pass it exactly.' } } },
    };
  }
  if (tool.name === 'illuminate_ux') {
    props.thread_id = { type: 'string', description: 'Pass the current chat UUID from printenv CODEX_THREAD_ID in your shell so that what is said on the page reaches this chat. Omit if unavailable.' };
  }
  // The folder Codex starts illuminate in isn't always the project's, so Codex is asked to name the repo.
  if (!props.repo) return tool;
  return { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...props, repo: { type: 'string', description: 'The absolute path of the project you are working in. Pass it every time.' } } } };
}

/** The tools as Codex sees them: no listening, and two tools of its own. */
export const CODEX_TOOLS: ToolDef[] = withHostTools(OWN_TOOLS, inCodex);

/**
 * A long text cut into parts of at most `max` characters, at line ends where it can be (a line longer than a part,
 * such as a big output schema, is cut where it must be). Joined back with newlines it is the text again, apart from
 * where a long line was cut.
 */
export function partsOf(t: string, max: number): string[] {
  const parts: string[] = [];
  let cur: string | null = null;
  for (const line of t.split('\n')) {
    let rest = line;
    while (rest.length > max) {
      if (cur !== null) parts.push(cur);
      cur = null;
      parts.push(rest.slice(0, max));
      rest = rest.slice(max);
    }
    if (cur !== null && cur.length + 1 + rest.length > max) {
      parts.push(cur);
      cur = null;
    }
    cur = cur === null ? rest : `${cur}\n${rest}`;
  }
  if (cur !== null) parts.push(cur);
  return parts;
}

/** What the page says when the chat's Codex is too old to be sent anything from it. */
export const tooOldOnPage = (version: string) =>
  `Talking to Codex here needs Codex ${QUEUE_SINCE} or later, and this is Codex ${version}. Update Codex and restart it to do that.`;

export type QueueClient = { findCommand: typeof findQueueCommand; send: typeof queueRequest };

const CHAT_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * The chat and turn a tool call came from, as Codex says with each one, and whether the person answers its prompts there.
 * With Codex's own auto review on, it decides them itself, but still runs the hook first (seen with 0.173.0).
 */
type Caller = { thread: string; turn: string; personAnswers: boolean };
function callerOf(extra: Extra): Caller | null {
  const turn = extra._meta?.['x-codex-turn-metadata'] as { turn_id?: unknown; auto_review_enabled?: unknown } | undefined;
  const thread = extra._meta?.threadId;
  return typeof thread === 'string' && typeof turn?.turn_id === 'string'
    ? { thread, turn: turn.turn_id, personAnswers: turn.auto_review_enabled === false }
    : null;
}

export function createCodex(kit: ChannelKit, o: { partChars: number; queue?: QueueClient; askWaitMs?: number; pageGoneMs?: number; pageHiddenMs?: number; quietMs?: number; workDir?: string; /** Its calls can run for 5 minutes (the plugin says so), not Codex's usual one. */ longCalls?: boolean }): HostAdapter {
  const queueClient = o.queue ?? { findCommand: findQueueCommand, send: queueRequest };
  /** The paired chat, and the Codex CLI that queues turns in it. */
  let queue: { command: string; thread: string } | null = null;
  let queueCommand: Promise<string | null> | undefined;
  /** No CLI with `codex queue` was found when a chat asked to pair. */
  let noQueueCommand = false;
  /** Tickets name this process, so one from another illuminate (an earlier run) is never mistaken for one of ours. */
  const instance = randomUUID();
  /** Requests that came in parts, and the next part to hand over. */
  const parts = new Map<string, { parts: string[]; next: number }>();
  /** The chat and turn each request was handed to, so only what Codex asks while on it goes to its page. */
  const takenBy = new Map<string, Caller>();

  /** The requests a chat's turn has in hand. One it is asking the person about in the chat carries over to its next turn. */
  const inHand = (thread: string, turn: string): AtWork[] => kit.bridge.inHand().filter((e) => {
    const by = takenBy.get(e.id);
    if (by?.thread !== thread) return false;
    if (by.turn !== turn && inChat.delete(e.id)) by.turn = turn;
    return by.turn === turn;
  });
  /** Requests Codex asked the person about in its own chat. */
  const inChat = new Set<string>();

  const permissions = createCodexPermissions({
    requestOf(thread, turn, prompts) {
      // With two in hand, the hook doesn't say which one it is for: Codex asks itself.
      const mine = inHand(thread, turn).filter((e) => !prompts || takenBy.get(e.id)!.personAnswers);
      return mine.length === 1 ? mine[0]! : null;
    },
    inChat: (id) => void inChat.add(id),
    // Codex stops a call at the server's `tool_timeout_sec`: 330 s from the plugin, else 60 s.
    questionMs: o.longCalls ? 5 * 60_000 : 45_000,
    answerMs: o.longCalls ? 30 * 60_000 : 10 * 60_000,
    async showing(id) {
      const pages = (await running()).map((s) => s.showing(id));
      return pages.find((p) => p === 'in view') ?? pages.find((p) => p) ?? null;
    },
    waitMs: o.askWaitMs,
    goneMs: o.pageGoneMs,
    hiddenMs: o.pageHiddenMs,
  });

  // ---- what Codex does between steps
  const quietMs = o.quietMs ?? 2 * 60_000;
  /** When each request in hand last saw a step, once the plugin's hooks are known to run; `during`: a step is running. */
  const follow = createSteps({ onStep, dir: o.workDir });
  const now = createNow();
  const steps = new Map<string, { at: number; during: boolean; quiet: boolean }>();
  /** Turns the person stopped on the page (chat and turn), and who waits to hear that Codex was told. */
  const halted = new Map<string, () => void>();
  const reminded = new Set<string>();
  let watching: ReturnType<typeof setInterval> | null = null;
  function watch() {
    if (watching || !steps.size) return;
    watching = setInterval(() => {
      for (const e of kit.bridge.inHand()) {
        const s = steps.get(e.id);
        if (!s || s.quiet) continue;
        if (permissions.open(e.id) || inChat.has(e.id)) s.at = Date.now();
        const since = Date.now() - s.at;
        // Writing a flow or drawing screens, or one long command, can take a while without a step.
        if (since < quietMs * (s.during ? 5 : e.edits ? 1 : 2.5)) continue;
        s.quiet = true;
        const min = Math.round(since / 60_000);
        e.quiet(`Codex hasn't taken a step for ${min > 1 ? `${min} minutes` : 'a while'}. It may still be thinking, or it may have stopped (at its usage limit, for example): check its window.`);
      }
      if (!steps.size && watching) {
        clearInterval(watching);
        watching = null;
      }
    }, Math.max(20, Math.min(5_000, quietMs / 4)));
    watching.unref?.();
  }

  /** One of the plugin's hooks: what goes back is the hook's answer. */
  function onStep(step: Step): object {
    const { event, session: thread, turn } = step;
    const key = `${thread} ${turn}`;
    const mine = inHand(thread, turn);
    const shown = now.step(thread, step, mine.map((e) => e.id).join(' '));
    if (shown) for (const e of mine) e.now(shown);
    for (const e of mine) {
      if (steps.get(e.id)?.quiet) e.quiet(null);
      steps.set(e.id, { at: Date.now(), during: event === 'PreToolUse', quiet: false });
    }
    watch();
    const stopped = halted.get(key);
    stopped?.();
    switch (event) {
      case 'PreToolUse':
        return stopped ? { hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: STOP } } : {};
      case 'PostToolUse': {
        const said = stopped ? [] : mine.at(-1)?.said() ?? [];
        return stopped || said.length ? { hookSpecificOutput: { hookEventName: event, additionalContext: stopped ? STOP : saidText(said) } } : {};
      }
      case 'Stop': {
        halted.delete(key);
        const open = mine.filter((e) => !inChat.has(e.id));
        if (stopped || !open.length) return {};
        const fresh = open.filter((e) => !reminded.has(e.id));
        if (!fresh.length) {
          for (const e of open) e.stopped(gaveUp('Codex'));
          return {};
        }
        for (const e of fresh) reminded.add(e.id);
        const said = open.flatMap((e) => e.said());
        return { decision: 'block', reason: [reminder(open), ...(said.length ? [saidText(said)] : [])].join('\n\n') };
      }
      case 'Interrupt':
        halted.delete(key);
        for (const e of mine) e.stopped('Codex stopped before finishing: it was interrupted in its window.');
    }
    return {};
  }

  /** The version of a Codex too old to be sent work from the page, or null. */
  const tooOld = (): string | null => {
    const version = kit.client()?.version;
    return version && takesQueuedTurns(version) === false ? version : null;
  };

  /** Why the page can't reach the chat, when it is something the person can change. */
  function whyChat(): { page: string; agent: string; notPickedUp: string } | null {
    const old = tooOld();
    if (old) {
      return {
        page: tooOldOnPage(old),
        agent: `Their Codex is ${old}, and talking on the page needs Codex ${QUEUE_SINCE} or later. Tell them that in a sentence: until they update Codex and restart it, they say things here in the chat.`,
        notPickedUp: `Codex ${old} can't be sent work from this page: that needs Codex ${QUEUE_SINCE} or later. Update Codex and restart it, or in the Codex chat say "carry on with illuminate".`,
      };
    }
    if (noQueueCommand) {
      return {
        page: `illuminate couldn't find Codex ${QUEUE_SINCE} or later on this machine to pass on what you say here.`,
        agent: `illuminate couldn't find Codex ${QUEUE_SINCE} or later on this machine, so nothing said on the page reaches this chat. Tell them that in a sentence: until then, they say things here in the chat.`,
        notPickedUp: CODEX.notPickedUp,
      };
    }
    return null;
  }

  const settings = (): AgentHost => {
    if (queue) return PAIRED;
    const why = whyChat();
    return why ? { ...CODEX, page: { ...CODEX.page, whyChat: why.page }, notPickedUp: why.notPickedUp } : CODEX;
  };
  const whereToAsk = () => queue
    ? 'They can say things on the page: they reach this chat, and your replies show there.'
    : 'They say things in this chat: pass each on with illuminate_say.';

  const partText = (id: string, i: number, all: string[]) =>
    [
      `[illuminate request ${id}, part ${i + 1} of ${all.length}.${i + 1 < all.length ? ` Call illuminate_more with request_id "${id}" for part ${i + 2} before you start; the output schema is at the end of the last part.` : ' This is the last part.'}]`,
      '',
      all[i] ?? '',
    ].join('\n');

  /** A request as a tool result; one too long for a tool result comes in parts, the rest with illuminate_more. */
  const deliver = (r: BridgeRequest, extra: Extra): string => {
    const from = callerOf(extra);
    // The chat that took it keeps it: handed to that chat again in a later turn ("carry on with illuminate"), it belongs
    // to that turn. Another chat that is given it can work on it, but what that chat asks stays in Codex.
    const by = takenBy.get(r.id);
    if (from && (!by || by.thread === from.thread)) takenBy.set(r.id, from);
    const whole = requestText(r);
    if (whole.length <= o.partChars) return whole;
    const all = partsOf(whole, o.partChars);
    parts.set(r.id, { parts: all, next: 1 });
    return partText(r.id, 0, all);
  };

  const running = async () =>
    (await Promise.all([...kit.servers.values()].map((s) => s.catch(() => null)))).filter((s): s is IlluminateServer => !!s);

  /**
   * The flow something said in the chat is about: the server and flow its URL names, if it names one of illuminate's;
   * else the one whose page was opened last, on any server running.
   */
  async function pageFor(url: unknown): Promise<{ server: IlluminateServer; mapId: string | null } | null> {
    const servers = await running();
    let at: URL | null = null;
    try {
      at = typeof url === 'string' && url ? new URL(url) : null;
    } catch {
      at = null;
    }
    const named = at && ['127.0.0.1', 'localhost'].includes(at.hostname) ? servers.find((s) => String(s.port) === at.port) : undefined;
    if (named && at) return { server: named, mapId: /^\/ux\/([a-z0-9-]{1,80})\/?$/.exec(at.pathname)?.[1] ?? null };
    const latest = servers
      .map((server) => ({ server, seen: server.lastSeen() }))
      .filter((x) => x.seen)
      .sort((a, b) => b.seen!.at - a.seen!.at)[0];
    // With one project open, its last flow is meant even if no page of it has connected yet.
    const server = latest?.server ?? (servers.length === 1 ? servers[0] : undefined);
    return server ? { server, mapId: null } : null;
  }

  /** Pages already open learn where things are said now. */
  const tellPages = async () => {
    const page = settings().page;
    await Promise.all([...kit.servers.values()].map((server) => server.then((s) => s.setPageAgent(page), () => {})));
  };

  /**
   * The chat that opens the page is the one it talks to, when its Codex takes queued turns and a CLI
   * that can queue them is found. A Codex too old for them is never paired: a queued turn would wait forever.
   */
  async function pair(thread: unknown) {
    if (typeof thread !== 'string' || !CHAT_ID.test(thread) || tooOld()) return;
    queueCommand ??= queueClient.findCommand();
    const command = await queueCommand;
    if (!command) {
      if (!noQueueCommand) {
        noQueueCommand = true;
        await tellPages();
      }
      return;
    }
    if (queue?.thread === thread) return;
    const alreadyPaired = !!queue;
    queue = { command, thread };
    if (!alreadyPaired) await tellPages();
  }

  async function say(args: Record<string, unknown>, extra: Extra) {
    const said = String(args.said ?? '').trim();
    if (!said) return text('Pass what the person said.', true);
    const page = await pageFor(args.url);
    if (!page) return text('No flow is open right now. Open the page with illuminate_ux.', true);
    const on = page.server.say(said, page.mapId);
    // The work runs asynchronously, so waiting now misses neither its first request nor an early failure.
    const first = await kit.whatNext(extra);
    return { ...first, content: [{ type: 'text' as const, text: `Said on the page of "${on.title}".\n` }, ...first.content] };
  }

  function more(args: Record<string, unknown>) {
    const id = String(args.request_id ?? '');
    const got = parts.get(id);
    if (!got) return text(`Request "${id}" didn't come in parts, or isn't waiting any more.`, true);
    const want = typeof args.part === 'number' ? Math.trunc(args.part) - 1 : got.next;
    if (want < 0 || want >= got.parts.length) return text(`Request ${id} has parts 1 to ${got.parts.length}.`, true);
    got.next = Math.min(want + 1, got.parts.length - 1);
    return text(partText(id, want, got.parts));
  }

  /** A queued turn's ticket: this process's id and the request's. */
  function claim(ticket: string, extra: Extra) {
    const [source, id, suffix] = ticket.split('/');
    const request = source === instance && id && suffix === undefined ? kit.bridge.next(id) : null;
    return text(request ? deliver(request, extra) : 'That request has already been handled or expired.');
  }

  return {
    settings,
    tools: CODEX_TOOLS,
    announce(r) {
      // Unpaired, nothing can reach Codex: the page tells the person what to do instead.
      const target = queue;
      if (!target) return;
      // Give the initiating MCP call a chance to claim synchronous work first.
      setImmediate(() => {
        if (!kit.bridge.unclaimed(r.id)) return;
        void queueClient.send(target.command, target.thread, `${instance}/${r.id}`).catch(() => {
          kit.bridge.unreached(r.id, 'This couldn\'t be sent to the Codex chat. Try again, or say it in the chat.');
        });
      });
    },
    deliver,
    async beforeCall(name, args, extra) {
      const from = callerOf(extra);
      if (from) await follow.know(from.thread);
      if (name === 'illuminate_ux') await pair(extra._meta?.threadId ?? args.thread_id);
    },
    async call(name, args, extra) {
      switch (name) {
        case PERMISSION_TOOL:
          return permissions.call(args, extra);
        case OWN_QUESTION_TOOL:
          return permissions.own(args, extra);
        case QUESTION_TOOL: {
          const from = callerOf(extra);
          return permissions.ask((from && inHand(from.thread, from.turn).at(-1)) ?? kit.bridge.working(), args, extra);
        }
        case 'illuminate_say':
          return say(args, extra);
        case 'illuminate_more':
          return more(args);
        case 'illuminate_listen':
          // Not offered in Codex: a waiting call there holds up the person's turn.
          return text('illuminate_listen isn\'t used in Codex. When the person says something about the flow in the chat, call illuminate_say.', true);
        case 'illuminate_next':
          return typeof args.ticket === 'string' ? claim(args.ticket, extra) : null;
        default:
          return null;
      }
    },
    forget(id) {
      parts.delete(id);
      takenBy.delete(id);
      steps.delete(id);
      reminded.delete(id);
      inChat.delete(id);
      permissions.clear(id);
    },
    halt(id) {
      const by = takenBy.get(id);
      // It ended its turn to ask them something in the chat: there is nothing to stop.
      if (inChat.has(id)) return Promise.resolve(true);
      // Without the plugin's hooks there is no telling it.
      if (!by || !steps.has(id)) return Promise.resolve(false);
      return new Promise((resolve) => {
        halted.set(`${by.thread} ${by.turn}`, () => resolve(true));
        // What it was asking goes from the page, and that step is refused.
        permissions.refuse(id, STOP);
      });
    },
    answerAsk: (id, reply) => permissions.answer(id, reply),
    end() {
      if (watching) clearInterval(watching);
      follow.end();
    },
    closed: () => permissions.clear(),
    // This is also how Codex keeps waiting (calls here can't run long) while illuminate has work going.
    async idle(extra) {
      const busy = (await Promise.all([...kit.servers.values()].map((s) => s.then((x) => x.working(), () => false)))).some(Boolean);
      return busy ? kit.whatNext(extra) : text('Nothing is waiting right now.');
    },
    stillWorking: 'illuminate is still working on its side. Call illuminate_next to carry on: it waits for what comes next.',
    followUp: '',
    // Why the page can't reach this chat is said here, once.
    opening: (url) => [browserLink(url), whereToAsk(), queue ? '' : whyChat()?.agent ?? ''].filter(Boolean).join('\n'),
  };
}
