// illuminate in Claude Code. Work reaches Claude in tool results, so no channel flag is needed:
// - `illuminate_ux` and `illuminate_submit` wait for the next request, so finding a flow and drawing its screens runs
//   within one turn;
// - between turns Claude keeps one call open: the `illuminate_submit` of its last answer waits on for what they say next
//   (`rest`), and `illuminate_listen` is for when there is none. Claude Code moves a call that runs past two minutes
//   to the background and gives the person their terminal back; when they say something on the page, the call returns with the
//   request and Claude Code wakes the session with it. Claude Code drops a call that has been quiet for 30 minutes,
//   even one sending progress notifications (seen in a live session: dropped after 1841 s), so a listening call
//   returns on its own before then and Claude starts another; after about two hours with no questions it stops.
// A session started with `--dangerously-load-development-channels server:illuminate` also gets a channel message when
// work arrives and nothing is listening (then Claude calls `illuminate_next`).
// - while it works, what the person says on the page (or that they pressed Stop) reaches it between steps, and the page
//   hears when it stops without handing in, by its own hooks (steps.ts).
// Channels: https://code.claude.com/docs/en/channels-reference · long-running MCP calls: https://code.claude.com/docs/en/mcp
import type { ServerNotification } from '@modelcontextprotocol/sdk/types.js';
import type { BridgeRequest } from '../bridge';
import type { AgentHost } from '../host';
import { createNow } from './now';
import { createSteps, type Step } from './steps';
import { gaveUp, reminder, saidText, stopText } from './during';
import { createPermissions, decide, isHookTool, NO_DECISION, PERMISSION_TOOL } from './permissions';
import { browserLink, local, requestText, text, withHostTools, type ChannelKit, type Extra, type HostAdapter, type ToolDef } from './common';

/** A hook on illuminate's own tools calls this, to say which session it is: an MCP server isn't told. Not listed. */
export const SESSION_TOOL = 'illuminate_hook_session';

export const CLAUDE_CODE: AgentHost = {
  id: 'claude-code',
  name: 'Claude Code',
  page: { name: 'Claude', asks: 'page' },
  claimed: 'Claude Code is working on this in your terminal',
  waiting: 'Waiting for Claude Code to pick this up',
  notPickedUp: 'Claude Code isn\'t listening to this page right now. In your Claude Code session, say "listen to illuminate", and it will pick this up.',
  neverPickedUp: 'Claude Code never picked this up, so nothing was done. Its session may have closed. In Claude Code, say "listen to illuminate", then try again.',
  nudgeMs: 30_000,
  waitMs: 90_000,
};

/** Claude Code's part of the channel's instructions (sent to every client, so each agent's part is headed). */
export const CLAUDE_CODE_INSTRUCTIONS = [
  'In Claude Code:',
  '- Once a flow is ready, or the page is open with nothing to do yet, call illuminate_listen and leave it running. It moves to the background, so the person keeps their terminal. When they say something on the page it returns with a request: do it and submit it. That illuminate_submit call then stays open in the same way and returns with the next thing they say, so don\'t call illuminate_listen after it unless its result says to. When one of these calls moves to the background, what you handed in is already shown: end your turn there, with nothing to add. If it returns saying nothing was said yet, call it again without telling the person. Only one is needed at a time.',
  '- If an illuminate channel message arrives instead, call illuminate_next to get the request.',
];

const LISTEN: ToolDef = {
  name: 'illuminate_listen',
  description: 'Wait for the next thing the person says on the page (or a new flow they start there). Keep one running whenever you have no illuminate work and no illuminate_submit is still open: it moves to the background, and returns with a request when they do. Do the request and submit it; that call then listens in this one\'s place.',
  annotations: local('Listen to the page', true),
  inputSchema: { type: 'object', properties: {} },
};

/** Said where handing in is described: the call stays open afterwards, which isn't a sign that something is wrong. */
const STAYS_OPEN = 'It stays open afterwards until the person says something else on the page, and returns with that. If it moves to the background meanwhile, what you handed in is shown: end your turn, and don\'t hand it in again.';

export const CLAUDE_CODE_TOOLS: ToolDef[] = withHostTools([LISTEN], (t) => (t.name === 'illuminate_submit' ? { ...t, description: `${t.description} ${STAYS_OPEN}` } : t));

/** illuminate's tools as Claude Code names them: from the plugin, or added with `claude mcp add illuminate`. */
const OWN_TOOL = /^mcp__(?:plugin_illuminate_)?illuminate__(.+)$/;
/**
 * Its tools only pass work between Claude and the page. Claude Code asks about each one, every
 * time, outside auto mode; the one for listening is asked when the person is already on the page, so their next message
 * would wait on a prompt they don't see. Once one has been let through, the rest go through too.
 */
const PASSES_WORK = new Set(CLAUDE_CODE_TOOLS.map((t) => t.name));

const CLOSED = 'The person closed illuminate, so there is nothing to listen to. Don\'t call illuminate_listen again unless they ask for the page or ask you to listen. Say nothing to the person about this.';
const LISTEN_AGAIN = 'Then call illuminate_listen so what they say on the page reaches you.';

const STOP = stopText('Call illuminate_listen, so they can say more on the page, and end your turn with a few words at most.');
/** Why Claude Code's turn ended, when it wasn't Claude's doing (StopFailure's `error`). */
const CUT_OFF: Record<string, string> = {
  rate_limit: 'it hit its usage limit',
  billing_error: 'there is a problem with billing',
  account_on_hold: 'the account is on hold',
  authentication_failed: 'it needs you to sign in again',
  oauth_org_not_allowed: 'it needs you to sign in again',
  cloud_credential_error: 'it needs you to sign in again',
  server_error: 'Claude\'s servers had a problem',
  max_output_tokens: 'its reply got too long',
};

export function createClaudeCode(kit: ChannelKit, o: { listenMs: number; quietListens: number; workDir?: string }): HostAdapter {
  const permissions = createPermissions({ bridge: kit.bridge });
  const steps = createSteps({ onStep, dir: o.workDir });
  const now = createNow();
  /** They pressed Stop on the page: until this turn is over, Claude is told, then kept from going on. */
  let halting: { told: (() => void) | null } | null = null;
  /** Requests Claude was already reminded to hand in. */
  const reminded = new Set<string>();
  /** Claude's turn is over and nothing is listening, so work from the page won't be picked up by itself. */
  let asleep = false;
  /** One of illuminate's own tools has run, so Claude Code (the person, their rules or their mode) let it. */
  let allowed = false;
  /** Listening calls in a row that ended with no question. Any other illuminate call starts the count again. */
  let quiet = 0;
  /** Listening calls to end when the person closes illuminate (Stop, or the last tab). */
  const closedListeners = new Set<() => void>();

  const deliver = (r: BridgeRequest, after = '') => {
    halting = null;
    return `${requestText(r)}${after ? `\n\n${after}` : ''}`;
  };

  const tellNow = (hookEventName: string, additionalContext: string) => ({ hookSpecificOutput: { hookEventName, additionalContext } });
  /** Claude took a step, or its turn ended. What comes back goes to Claude Code as the hook's answer. */
  function onStep(s: Step): object {
    const working = kit.bridge.inHand();
    const shown = now.step(s.session, s, working.map((e) => e.id).join(' '));
    if (shown) for (const e of working) e.now(shown);
    if (s.event === 'PostToolBatch') {
      permissions.stepped(s.session, s.agent);
      if (halting) {
        // A subagent just stops; Claude itself is told why, and may then only start listening again.
        if (s.agent || (!halting.told && !s.tools.every((t) => OWN_TOOL.test(t)))) {
          if (!s.agent) halting = null; // that ends the turn
          return { continue: false, stopReason: 'You pressed Stop on the illuminate page.' };
        }
        if (!halting.told) return {};
        halting.told();
        halting.told = null;
        return tellNow(s.event, STOP);
      }
      const said = s.agent ? [] : kit.bridge.working()?.said() ?? [];
      return said.length ? tellNow(s.event, saidText(said)) : {};
    }
    if (s.agent) return {};
    const open = kit.bridge.inHand();
    if (s.event === 'Stop') {
      if (halting?.told) {
        halting.told();
        halting.told = null;
        return { decision: 'block', reason: STOP };
      }
      halting = null;
      const fresh = open.filter((e) => !reminded.has(e.id));
      if (fresh.length) {
        for (const e of fresh) reminded.add(e.id);
        const said = open.flatMap((e) => e.said());
        return { decision: 'block', reason: [reminder(open), ...(said.length ? [saidText(said)] : [])].join('\n\n') };
      }
      asleep = !s.background.includes('MCP task');
      // Something it started is still running, and wakes it when it ends.
      if (s.background.some((t) => t !== 'MCP task')) for (const e of open) e.say('Claude Code is waiting for something it left running');
      else for (const e of open) e.stopped(gaveUp('Claude Code', s.last));
      return {};
    }
    if (s.event !== 'StopFailure' && s.event !== 'Interrupt') return {};
    halting?.told?.();
    halting = null;
    asleep = !s.background.includes('MCP task');
    const why = s.event === 'StopFailure' ? CUT_OFF[s.error] ?? 'something went wrong on its side'
      : s.source === 'user' ? 'it was interrupted in its window' : 'it was interrupted';
    for (const e of open) e.stopped(`Claude Code stopped before finishing: ${why}.`);
    return {};
  }

  async function listen(extra: Extra) {
    if (!kit.servers.size) return text(CLOSED);
    const stop = kit.keepAlive(extra);
    let closed = false;
    const ac = new AbortController();
    const onClosed = () => {
      closed = true;
      ac.abort();
    };
    const onAbort = () => ac.abort();
    extra.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ac.abort(), o.listenMs);
    closedListeners.add(onClosed);
    try {
      const r = await kit.bridge.waitForNext(ac.signal);
      if (r) {
        quiet = 0;
        return text(deliver(r, 'Your illuminate_submit call stays open for what they say next, so don\'t call illuminate_listen after it unless its result says to.'));
      }
      if (closed) return text(CLOSED);
      if (extra.signal.aborted) return text('Stopped listening. What is said on the page waits until you call illuminate_listen again.');
      quiet++;
      if (quiet >= o.quietListens) {
        // Claude is told not to listen again on its own; if the person asks it to, that call starts afresh.
        quiet = 0;
        return text('Nobody has said anything on the page for about two hours, so illuminate stopped listening. Don\'t call illuminate_listen again unless the person asks you to listen, or asks for the page. Say nothing to the person about this.');
      }
      return text('Nothing was said on the page yet. Call illuminate_listen again to keep listening, and say nothing to the person about it.');
    } finally {
      closedListeners.delete(onClosed);
      clearTimeout(timer);
      extra.signal.removeEventListener('abort', onAbort);
      stop();
    }
  }

  return {
    settings: () => (asleep ? { ...CLAUDE_CODE, nudgeMs: 1_500 } : CLAUDE_CODE),
    tools: CLAUDE_CODE_TOOLS,
    // Pushed as a channel message, for a session started with the development channels flag (others drop it).
    announce(r) {
      void kit
        .notify({
          method: 'notifications/claude/channel',
          params: { content: `illuminate has work for you: ${r.label}. Call illuminate_next to get it.`, meta: { request_id: r.id } },
        } as unknown as ServerNotification)
        .catch(() => {});
    },
    deliver: (r) => deliver(r),
    async beforeCall(name) {
      if (!isHookTool(name) && name !== SESSION_TOOL) asleep = false;
      if (name !== 'illuminate_listen' && !isHookTool(name) && name !== SESSION_TOOL) quiet = 0;
      if (PASSES_WORK.has(name)) allowed = true;
    },
    async call(name, args, extra) {
      if (name === SESSION_TOOL || name === PERMISSION_TOOL) await steps.know(args.session);
      if (name === SESSION_TOOL) return NO_DECISION;
      if (name === PERMISSION_TOOL && allowed && PASSES_WORK.has(OWN_TOOL.exec(String(args.tool ?? ''))?.[1] ?? '')) return decide(true);
      if (isHookTool(name)) return permissions.call(name, args, extra);
      return name === 'illuminate_listen' ? listen(extra) : null;
    },
    forget(id) {
      reminded.delete(id);
      permissions.clear();
    },
    halt() {
      if (!steps.following()) return Promise.resolve(false);
      return new Promise((resolve) => {
        halting = { told: () => resolve(true) };
        // What it was asking is off the page, refused, so that step ends and Claude hears the rest.
        permissions.clear(decide(false));
      });
    },
    answerAsk: (id, reply) => permissions.answer(id, reply),
    end: () => steps.end(),
    closed() {
      permissions.clear();
      for (const l of [...closedListeners]) l();
    },
    idle: async () => text('Nothing is waiting right now.'),
    rest: listen,
    stillWorking: 'illuminate is still working on its side. Call illuminate_listen: it returns when there is something for you.',
    followUp: LISTEN_AGAIN,
    opening: (url) => [browserLink(url), 'Give the person the link.'].join('\n'),
  };
}
