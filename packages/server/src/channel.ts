// Evoke as an MCP server a coding agent starts over stdio, so the person's own agent session does the reading and
// writing (on their own sign-in) instead of a separate Agent SDK session with its own key.
//
// The local Evoke server runs inside this process with a bridge `Agent` (bridge.ts), and work reaches the agent
// in tool results: `evoke_flow` and `evoke_submit` wait for the next request, so finding a flow and drawing its
// screens runs within one turn. Only the person's browser can start work, and the page needs Evoke's token.
//
// This file is the plumbing both agents share. How work started on the page reaches the agent between turns, which
// tools it has, and what it is told all differ between Claude Code and Codex, and live in `hosts/` (claude-code.ts,
// codex.ts): nothing here asks which agent is connected.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createBridge, type Bridge } from './bridge';
import { openBrowser } from './browser';
import { hostIdOf, type AgentHost, type HostId } from './host';
import { CLAUDE_CODE_INSTRUCTIONS, CLAUDE_CODE_TOOLS, createClaudeCode } from './hosts/claude-code';
import { CODEX_INSTRUCTIONS, CODEX_TOOLS, createCodex, type QueueClient } from './hosts/codex';
import { text, type ChannelKit, type Extra, type HostAdapter, type Shown, type Text, type ToolDef } from './hosts/common';
import type { RealScreensOptions } from './real-screens';
import { startServer, type EvokeServer, type ServerEvent } from './server';

export { requestText } from './hosts/common';
export { partsOf } from './hosts/codex';

export type ChannelOptions = {
  /** The project flows are about unless a tool call names another (Claude Code passes CLAUDE_PROJECT_DIR). */
  root: string;
  /** How a link is opened in the browser (tests pass a no-op). */
  open?: (url: string) => void;
  /** In Codex, how turns are queued in a paired chat (tests pass a stand-in; npm test never runs `codex`). */
  queue?: QueueClient;
  /** How long `evoke_flow` and `evoke_submit` wait for what comes next before handing the turn back (default 90 s; 40 s in Codex). */
  waitMs?: number;
  /** In Codex, the longest text one tool result carries before a request is split into parts (default 28,000 characters). */
  partChars?: number;
  /** Stand-ins for running the repo's app to picture its screens (tests). */
  screenTools?: RealScreensOptions['tools'];
  /** How often a waiting call sends progress (default 30 s). */
  heartbeatMs?: number;
  /** How long one `evoke_listen` call waits before returning so Claude can start another (default 25 min). */
  listenMs?: number;
  /** How many quiet listening calls in a row before Evoke stops listening (default 5, about two hours). */
  quietListens?: number;
  /** How long after the last Evoke tab closes the page's server stops (default 5 s, enough for a reload). */
  afterLastTabMs?: number;
  /** Where the agents' hooks look for a session's Evoke (tests; default ~/.cache/evoke/work). */
  workDir?: string;
  /** How long the page waits for the agent to hear Stop (default 20 s). */
  haltMs?: number;
  /** In Codex, how long without a step before the page says so (default 2 min). */
  quietMs?: number;
  /** In Codex, how long the page can answer a permission prompt before Codex asks itself (default 5 min). */
  askWaitMs?: number;
  /** In Codex, how long the page can be gone before Codex asks a permission prompt itself (default 3 s). */
  pageGoneMs?: number;
  /** In Codex, how long that page can be open but out of view before Codex asks itself (default 1 min). */
  pageHiddenMs?: number;
  /** Port for the local server (default 4317, or the next free one). */
  port?: number;
  /** Set when the plugin started it, whose setup lets Codex's calls take long. */
  via?: 'plugin';
};

/** The released version this is, set by the release build; undefined when running from a checkout. */
declare const __EVOKE_VERSION__: string | undefined;
const VERSION = typeof __EVOKE_VERSION__ === 'string' ? __EVOKE_VERSION__ : undefined;

// One text for every client: the instructions are sent before Evoke knows which agent connected, so each agent's
// part is headed (and the tool results, which do know, say the rest).
export const CHANNEL_INSTRUCTIONS = [
  'Evoke is where the person works on the design of their app: a page in their browser with the app\'s screens, in the order people go through them, and a conversation with you beside them.',
  '- When the person wants to see or work on how the app looks or flows (its screens, its UX, a redesign), to design something it doesn\'t have yet, or an app that doesn\'t exist yet, call evoke_flow with what they said. What they say on the page comes to you as requests, with what they pointed at; you can answer, draw versions of a screen or of the flow for them to look at (evoke_draw), or change the code, whatever fits. The page shows the result, so don\'t start the app to look at it.',
  '- Each request says what to do and the JSON to return. Do it, then call evoke_submit with the request_id and your output. If the result holds another request, do that one too. If you can\'t finish one, call evoke_fail.',
  '- Never read secret files (.env, keys).',
  '- What you hand in is shown on the page. In the chat or terminal, say at most a sentence or two.',
  ...CLAUDE_CODE_INSTRUCTIONS,
  ...CODEX_INSTRUCTIONS,
].join('\n');

const TOOLS_BY_HOST: Record<HostId, ToolDef[]> = { 'claude-code': CLAUDE_CODE_TOOLS, codex: CODEX_TOOLS };

/** The tools as this agent sees them. */
export function toolsFor(host: AgentHost): ToolDef[] {
  return TOOLS_BY_HOST[host.id];
}

/** The port a page server asks for first. */
const PORT = 4317;

export function createChannel(o: ChannelOptions) {
  const open = o.open ?? openBrowser;
  const heartbeatMs = o.heartbeatMs ?? 30_000;
  const servers = new Map<string, Promise<EvokeServer>>();
  /** Listeners for "something finished", so a waiting tool call can say so. `shown`: the page shows it all, so there is nothing to tell. */
  const finished = new Set<(message: string, shown?: boolean) => void>();
  /** Flows whose screens are being drawn, and the question of those just made, which are announced once that's done. */
  const picturing = new Set<string>();
  const awaitingScreens = new Map<string, string>();
  /** Flows whose first message follows once their screens are drawn. */
  const sayingMore = new Set<string>();

  const mcp = new Server(
    { name: 'evoke', version: VERSION ?? '0.0.0-dev' },
    { capabilities: { experimental: { 'claude/channel': {} }, tools: {} }, instructions: CHANNEL_INSTRUCTIONS },
  );

  // Each agent's behaviour, made once the shared machinery below exists. Which one is used is decided per call, since
  // the agent is only known once its client has connected.
  let hosts: Record<HostId, HostAdapter> | null = null;
  const host = (): HostAdapter => hosts![hostIdOf(mcp.getClientVersion())];
  const waitMs = () => o.waitMs ?? host().settings().waitMs;

  const bridge: Bridge = createBridge({
    host: () => host().settings(),
    announce: (r) => host().announce(r),
    halt: (id) => host().halt(id),
    settled: (id) => host().forget(id),
    haltMs: o.haltMs,
  });

  const rootOf = (repo: unknown): string => {
    const dir = path.resolve(o.root, typeof repo === 'string' && repo.trim() ? repo : '.');
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`No such folder: ${dir}`);
    return fs.realpathSync(dir);
  };

  const serverFor = (root: string): Promise<EvokeServer> => {
    let s = servers.get(root);
    if (!s) {
      s = startServer({
        root,
        port: o.port ?? PORT,
        agent: bridge.agent,
        screenTools: o.screenTools,
        // The person's own agent session does the work, and it can edit: a change asked for on the page is made there.
        agentEdits: true,
        page: host().settings().page,
        // Stop, or closing the last tab, stops the page's server. The MCP server itself stays connected, so the next
        // Evoke tool call starts a new page server.
        autoStop: { afterLastTabMs: o.afterLastTabMs ?? 5_000 },
        onStop: () => {
          servers.delete(root);
          if (!servers.size) host().closed();
        },
        onEvent: (e) => void onEvent(root, e),
        onPermission: (id, reply) => host().answerAsk(id, reply),
      });
      s.catch(() => servers.delete(root));
      servers.set(root, s);
    }
    return s;
  };

  async function onEvent(root: string, e: ServerEvent) {
    const h = host();
    const ready = async (mapId: string, question: string, screens = '') => {
      const s = await servers.get(root);
      return [`The flow for "${question}" is ready${s ? `: ${s.pageUrl(mapId)}` : '.'}`, screens, 'Tell the person in a sentence: they can open a screen, point at anything on it and talk to you about it there, and drag, add or take out screens in the flow.', h.followUp].filter(Boolean).join('\n');
    };
    // The screens are drawn after the flow is shown: what is said about it waits for them, so the agent keeps its turn
    // until then. Screens drawn later end with a line too.
    if (e.type === 'pictures') {
      if (e.pictures?.state === 'working') return void picturing.add(e.mapId);
      if (!picturing.delete(e.mapId)) return;
      // What they typed to start this comes next, as a request.
      if (sayingMore.delete(e.mapId)) return;
      const made = awaitingScreens.get(e.mapId);
      awaitingScreens.delete(e.mapId);
      const how = e.pictures?.state === 'failed' ? `Not every screen could be shown: ${e.pictures.text}` : 'Its screens are there.';
      const message = made !== undefined ? await ready(e.mapId, made, how) : [how, h.followUp].filter(Boolean).join('\n');
      for (const f of [...finished]) f(message);
      return;
    }
    if (e.type !== 'job' || e.status === 'started') return;
    if (e.job === 'ask') {
      // The page shows it, and what they asked for next may already be on its way.
      if (e.more) return;
      const said = e.status === 'failed' ? `That stopped before it was done: ${e.error ?? 'unknown error'}. The page says so.` : 'It is done, and the page shows it. Your reply is there, so don\'t repeat it here.';
      for (const f of [...finished]) f([said, h.followUp].filter(Boolean).join('\n'), e.status !== 'failed');
      return;
    }
    if (e.more) return void (e.picturing && sayingMore.add(e.mapId));
    if (e.picturing) return void awaitingScreens.set(e.mapId, e.question);
    const message = e.status === 'failed' ? [`Evoke couldn't finish "${e.question}": ${e.error ?? 'unknown error'}`, h.followUp].filter(Boolean).join('\n') : await ready(e.mapId, e.question);
    for (const f of [...finished]) f(message);
  }

  /**
   * Progress notifications while a call waits. Claude Code's docs say they count as activity, but a backgrounded call
   * was still dropped after 30 quiet minutes, so `evoke_listen` also returns on its own (hosts/claude-code.ts).
   * Only possible when the call came with a progress token. Returns the function that stops them.
   */
  let beats = 0; // progress may only go up, also when one call waits twice
  function keepAlive(extra: Extra): () => void {
    const token = extra._meta?.progressToken;
    if (token === undefined) return () => {};
    const beat = setInterval(() => {
      void extra
        .sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: ++beats, message: 'Waiting for the page' } })
        .catch(() => {});
    }, heartbeatMs);
    beat.unref?.();
    return () => clearInterval(beat);
  }

  /**
   * After handing something in: the next request, or what finished, or (after a while) that nothing is needed yet. `stay`:
   * once the page shows it, wait on for what the person says next, where the agent's calls can (`rest`). Every call an
   * agent makes reads the whole conversation again, so one that only starts listening costs as much as a short answer.
   */
  async function whatNext(extra: Extra, stay = false): Promise<Text> {
    const ac = new AbortController();
    const stop = keepAlive(extra);
    const onAbort = () => ac.abort();
    extra.signal.addEventListener('abort', onAbort, { once: true });
    let onFinish: ((m: string, shown?: boolean) => void) | null = null;
    const done = new Promise<{ message: string; shown: boolean }>((resolve) => {
      onFinish = (message, shown = false) => resolve({ message, shown });
      finished.add(onFinish);
    });
    const timer = new Promise<null>((resolve) => setTimeout(() => resolve(null), waitMs()).unref?.());
    const next = bridge.waitForNext(ac.signal);
    try {
      const winner = await Promise.race([
        next.then((r) => (r ? { request: r } : null)),
        done,
        timer,
      ]);
      ac.abort();
      // What they said meanwhile starts the moment the work before it is done, so both can come at once: the request is
      // this call's now, and would reach nobody if only the other were returned.
      const request = winner && 'request' in winner ? winner.request : await next;
      if (request) return text(host().deliver(request, extra));
      if (winner && 'message' in winner) {
        if (!(stay && winner.shown && host().rest)) return text(winner.message);
      } else return text(host().stillWorking);
    } finally {
      stop();
      extra.signal.removeEventListener('abort', onAbort);
      ac.abort();
      if (onFinish) finished.delete(onFinish);
    }
    return host().rest!(extra);
  }

  const kit: ChannelKit = {
    bridge,
    servers,
    whatNext,
    keepAlive,
    notify: (n) => mcp.notification(n),
    client: () => mcp.getClientVersion(),
  };
  hosts = {
    'claude-code': createClaudeCode(kit, { listenMs: o.listenMs ?? 25 * 60_000, quietListens: o.quietListens ?? 5, workDir: o.workDir }),
    codex: createCodex(kit, { partChars: o.partChars ?? 28_000, queue: o.queue, askWaitMs: o.askWaitMs, pageGoneMs: o.pageGoneMs, pageHiddenMs: o.pageHiddenMs, quietMs: o.quietMs, workDir: o.workDir, longCalls: o.via === 'plugin' }),
  };

  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: host().tools.map((t) => ({ ...t })) as never }));

  mcp.setRequestHandler(CallToolRequestSchema, async (req, extra): Promise<Text | Shown> => {
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const h = host();
    try {
      await h.beforeCall(req.params.name, args, extra);
      const own = await h.call(req.params.name, args, extra);
      if (own) return own;
      switch (req.params.name) {
        case 'evoke_flow': {
          const what = String(args.what ?? '').trim();
          const server = await serverFor(rootOf(args.repo));
          const flows = server.flows();
          const named = typeof args.flow === 'string' ? args.flow.trim() : '';
          if (named && !flows.some((f) => f.id === named)) return text(`There is no flow "${named}" here.${flows.length ? ` There are: ${flows.map((f) => `${f.id} ("${f.title}")`).join(', ')}.` : ''}`, true);
          if (named || !what) {
            // A flow they have; or all of them, and where to start a new one: what they type there comes as a request.
            const url = server.pageUrl(named || undefined);
            open(url);
            return text([
              h.opening(url),
              named ? 'It shows the flow as they left it.' : 'It shows the flows they have here and asks what they want to work on. Tell them in a sentence.',
              h.followUp,
              ...(!named && flows.length ? ['', 'Their flows (`flow` opens one):', ...flows.slice(0, 20).map((f) => `${f.id}  ${f.title}`)] : []),
            ].filter(Boolean).join('\n'));
          }
          const id = server.startFlow(what);
          // The job runs asynchronously, so listening now misses neither the first request nor an early failure.
          const next = whatNext(extra);
          const url = server.pageUrl(id);
          open(url);
          const first = await next;
          return {
            ...first,
            content: [
              { type: 'text', text: `${h.opening(url)}\n` },
              ...first.content,
            ],
          };
        }
        case 'evoke_next': {
          const r = bridge.next();
          return r ? text(h.deliver(r, extra)) : await h.idle(extra);
        }
        case 'evoke_submit': {
          const id = String(args.request_id ?? '');
          // What follows (a repair round, the check's result) only happens once this handler yields to the event loop,
          // so listening right after submitting misses nothing.
          const r = bridge.submit(id, args.output);
          if (r.ok) return await whatNext(extra, true);
          return text(`That output for ${id} can't be used yet. Fix these and call evoke_submit again:\n${r.problems.map((p) => `- ${p}`).join('\n')}`, true);
        }
        case 'evoke_fail': {
          const id = String(args.request_id ?? '');
          const ok = bridge.fail(id, String(args.reason ?? 'no reason given'));
          return text(ok ? 'Told the person on the page.' : 'No such request is waiting.');
        }
        case 'evoke_draw': {
          const at = bridge.inHand().find((e) => e.id === args.request_id);
          if (!at?.draw) return text(at ? 'This request has no canvas to draw on. Return what it asks for.' : 'No such request is being worked on. It may have been answered already, or stopped.', true);
          const { problems, shown } = await at.draw(args.versions);
          if (problems.length) return text([shown.length ? 'What could be shown is on the canvas. Put these right and draw them again, under the same name (what is there already stays):' : 'Not shown yet. Put these right and draw them again:', ...problems.map((p) => `- ${p}`), ...shown].join('\n'), true);
          return text(['It is on the canvas. Carry on with the request.', ...shown].join('\n'));
        }
        case 'evoke_look': {
          const at = bridge.inHand().find((e) => e.id === args.request_id);
          if (!at?.look) return text(at ? 'This request has no canvas with drawings to look at.' : 'No such request is being worked on. It may have been answered already, or stopped.', true);
          const got = await at.look({ version: args.version, screens: args.screens, ...(args.do ? { do: args.do } : {}) });
          if ('problem' in got) return text(got.problem, true);
          return { content: [
            ...got.pictures.flatMap((p) => [{ type: 'text' as const, text: p.name }, { type: 'image' as const, data: p.png, mimeType: 'image/png' }]),
            ...(got.notes.length ? [{ type: 'text' as const, text: got.notes.join('\n') }] : []),
            ...(got.values ? [{ type: 'text' as const, text: `The values they share, after that: ${JSON.stringify(got.values).slice(0, 4000)}` }] : []),
            ...(got.left.length ? [{ type: 'text' as const, text: `Not pictured, ${got.pictures.length} at a time is the most: ${got.left.join(', ')}.` }] : []),
          ] };
        }
        default:
          return text(`Unknown tool: ${req.params.name}`, true);
      }
    } catch (err) {
      return text(err instanceof Error ? err.message : String(err), true);
    }
  });

  return {
    mcp,
    bridge,
    async close() {
      for (const h of Object.values(hosts!)) h.end?.();
      for (const s of servers.values()) await s.then((x) => x.close()).catch(() => {});
      servers.clear();
      await mcp.close();
    },
  };
}

/** `evoke channel`: serve the channel over stdio until the agent closes it. stdout belongs to MCP, so logs go to stderr. */
export async function runChannel(o: Omit<ChannelOptions, 'root'> & { root?: string }) {
  console.log = console.error;
  console.info = console.error;
  const channel = createChannel({ ...o, root: o.root ?? process.env.CLAUDE_PROJECT_DIR ?? process.cwd() });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    void channel.close().finally(() => process.exit(0));
  };
  channel.mcp.onclose = stop;
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  await channel.mcp.connect(new StdioServerTransport());
}
