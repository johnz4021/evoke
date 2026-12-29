// illuminate as an MCP server a coding agent starts over stdio, so the person's own agent session does the reading and
// writing (on their own sign-in) instead of a separate Agent SDK session with its own key.
//
// The local illuminate server runs inside this process with a bridge `Agent` (bridge.ts), and work reaches the agent
// in tool results: `illuminate_map` and `illuminate_submit` wait for the next request, so making a map (draft, check,
// repair) runs within one turn. Only the person's browser can start work, and the page needs illuminate's token.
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
import type { Answer } from './explainer';
import { hostIdOf, type AgentHost, type HostId } from './host';
import { CLAUDE_CODE_INSTRUCTIONS, CLAUDE_CODE_TOOLS, createClaudeCode } from './hosts/claude-code';
import { CODEX_INSTRUCTIONS, CODEX_TOOLS, createCodex, type QueueClient } from './hosts/codex';
import { text, type ChannelKit, type Extra, type HostAdapter, type Text, type ToolDef } from './hosts/common';
import type { RealScreensOptions } from './real-screens';
import { capture, listScreens, type Shooter } from './screens';
import { startServer, type IlluminateServer, type ServerEvent } from './server';
import { createStore } from './store';
import { VERSION, checkForUpdate, updateMessage, type InstalledVia, type Newer } from './updates';

export { requestText } from './hosts/common';
export { partsOf } from './hosts/codex';

export type ChannelOptions = {
  /** The repo maps are about unless a tool call names another (Claude Code passes CLAUDE_PROJECT_DIR). */
  root: string;
  /** How a link is opened in the browser (tests pass a no-op). */
  open?: (url: string) => void;
  /** In Codex, how turns are queued in a paired chat (tests pass a stand-in; npm test never runs `codex`). */
  queue?: QueueClient;
  /** How long `illuminate_map` and `illuminate_submit` wait for what comes next before handing the turn back (default 90 s; 40 s in Codex). */
  waitMs?: number;
  /** In Codex, the longest text one tool result carries before a request is split into parts (default 28,000 characters). */
  partChars?: number;
  /** How a page is screenshotted (tests pass a stand-in for the browser). */
  shoot?: Shooter;
  /** Stand-ins for running the repo's app to picture its screens (tests). */
  screenTools?: RealScreensOptions['tools'];
  /** How often a waiting call sends progress (default 30 s). */
  heartbeatMs?: number;
  /** How long one `illuminate_listen` call waits before returning so Claude can start another (default 25 min). */
  listenMs?: number;
  /** How many quiet listening calls in a row before illuminate stops listening (default 5, about two hours). */
  quietListens?: number;
  /** How long after the last illuminate tab closes the page's server stops (default 5 s, enough for a reload). */
  afterLastTabMs?: number;
  /** Where the agents' hooks look for a session's illuminate (tests; default ~/.cache/illuminate/work). */
  workDir?: string;
  /** How long the map waits for the agent to hear Stop (default 20 s). */
  haltMs?: number;
  /** In Codex, how long without a step before the map says so (default 2 min). */
  quietMs?: number;
  /** In Codex, how long the map can answer a permission prompt before Codex asks itself (default 5 min). */
  askWaitMs?: number;
  /** In Codex, how long the map's page can be gone before Codex asks a permission prompt itself (default 3 s). */
  pageGoneMs?: number;
  /** In Codex, how long that page can be open but out of view before Codex asks itself (default 1 min). */
  pageHiddenMs?: number;
  /** Port for the local server (default 4317, or the next free one). */
  port?: number;
  /** How illuminate was installed (the plugin passes `--via plugin`), which decides how an update is suggested. */
  via?: InstalledVia;
  /** Whether a newer version is out (default: ask npm, at most once a day; tests pass a stand-in). */
  checkUpdate?: () => Promise<Newer | null>;
};

// One text for every client: the instructions are sent before illuminate knows which agent connected, so each agent's
// part is headed (and the tool results, which do know, say the rest).
export const CHANNEL_INSTRUCTIONS = [
  'illuminate draws checked, interactive maps of how this codebase works, in the person\'s browser. You do the reading and writing; illuminate checks every claim against the code before it shows anything.',
  '- When the person asks how something works across files ("what happens when…", "how does X reach Y", "what did this change do"), what someone sees or goes through in the app (a user journey), or how a change would look before it\'s made ("how would we add…", "plan…"), or asks for a map, diagram or walkthrough, call illuminate_map with their question in their own words.',
  '- A map can hold proposals: boxes and arrows that aren\'t in the code yet, or that would change or go, drawn on top of the code as it is. The request explains how. illuminate works out from the code which proposals are done, and an open map keeps up as the code changes, so the person sees what you build.',
  '- A map can show a change that was made: "what did you just change?", "what did the last commit do?". The request explains how. You draw the code as it is now and name the commit to compare with; illuminate works out from the two versions what is new, different or gone. Use it when the person wants to see what a task changed.',
  '- When the person wants to work on how the app looks or flows (its screens, its UX, a redesign), to design something it doesn\'t have yet or an app that doesn\'t exist yet, or asks for the design page, call illuminate_ux with what they said. It opens a page with the app\'s screens in the order people go through them, and a conversation with you beside them. What they say there comes to you as requests, with what they pointed at; you can answer, draw versions of a screen for them to look at (illuminate_draw), or change the code, whatever fits. The page shows the result, so don\'t start the app to look at it.',
  '- illuminate gives you work as requests in tool results. Each request says what to do and the JSON to return. Explore the code with Read, Grep and Glob, then call illuminate_submit with the request_id and your output. If the result holds another request, do that one too. If you can\'t finish one, call illuminate_fail.',
  '- A picture of the screen can ground a map for people who don\'t read code. Use your judgement: when a flow starts from something the person sees (a button, a form, a page) a screen on that box helps; for backend-only questions leave screens out. illuminate_screens lists what this repo can show; illuminate_capture screenshots a page already running on this machine, or an HTML file in the repo, and shows you the result. Look at it before using it: if it shows a login page, an error or the wrong state, don\'t use it. Never start the app yourself to get a screenshot. When nothing is running, a map can still show a wireframe of the page drawn from the code; the request explains how.',
  '- Never read secret files (.env, keys).',
  '- Answers are shown on the map. In the chat or terminal, say at most a sentence or two.',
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
  const servers = new Map<string, Promise<IlluminateServer>>();
  /** Listeners for "something finished", so a waiting tool call can say so. `shown`: the page shows it all, so there is nothing to tell. */
  const finished = new Set<(message: string, shown?: boolean) => void>();
  const lastReport = new Map<string, { confirmed: number; claims: number; hidden: string[] }>();
  /** The latest answer on each map, for what the agent is told once it's checked. */
  const lastAnswer = new Map<string, Answer>();
  /** Maps whose screens are being put on them, and the question of those just made, which are announced once that's done. */
  const picturing = new Set<string>();
  const awaitingScreens = new Map<string, string>();
  /** Design pages whose first message follows once their screens are drawn. */
  const sayingMore = new Set<string>();

  const mcp = new Server(
    { name: 'illuminate', version: VERSION ?? '0.0.0-dev' },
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

  const serverFor = (root: string): Promise<IlluminateServer> => {
    let s = servers.get(root);
    if (!s) {
      s = startServer({
        root,
        port: o.port ?? PORT,
        agent: bridge.agent,
        screenTools: o.screenTools,
        // The person's own agent session does the work, and it can edit: a change asked for on the map is made there.
        agentEdits: true,
        page: host().settings().page,
        // Stop, or closing the last tab, stops the page's server. The MCP server itself stays connected, so the next
        // illuminate tool call starts a new page server.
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
    if (e.type === 'map') lastReport.set(e.mapId, {
      confirmed: e.report.summary.confirmed,
      claims: e.report.summary.claims,
      hidden: Object.entries(e.report.screens ?? {}).filter(([, c]) => c.status !== 'confirmed').map(([id, c]) => `${id} (${c.reasons.join('; ')})`),
    });
    if (e.type === 'answer' || e.type === 'answerUpdate') lastAnswer.set(e.mapId, e.answer);
    const h = host();
    const ready = async (mapId: string, question: string, screens = '') => {
      const s = await servers.get(root);
      if (s && createStore(root).get(mapId)?.meta.ux) {
        return [`The design page for "${question}" is ready: ${s.pageUrl(mapId)}`, screens, 'Tell the person in a sentence: they can open a screen, point at anything on it and talk to you about it there, and drag, add or take out screens in the flow.', h.followUp].filter(Boolean).join('\n');
      }
      const r = lastReport.get(mapId);
      return [
        `The map for "${question}" is ready${r ? `: ${r.confirmed} of ${r.claims} claims confirmed against the code` : ''}.`,
        screens,
        r?.hidden.length ? `Screens left out because they didn't check out: ${r.hidden.join(', ')}.` : '',
        ...h.mapReady(s ? s.pageUrl(mapId) : null),
        h.followUp,
      ].filter(Boolean).join('\n');
    };
    // The app's own screens go on after the map is shown, and need the agent for sample data: what is said about a map
    // waits for them, so the agent keeps its turn until then. Pictures asked for later on the page end with a line too.
    if (e.type === 'pictures') {
      if (e.pictures?.state === 'working') return void picturing.add(e.mapId);
      if (!picturing.delete(e.mapId)) return;
      // What they typed to start this comes next, as a request.
      if (sayingMore.delete(e.mapId)) return;
      const made = awaitingScreens.get(e.mapId);
      awaitingScreens.delete(e.mapId);
      const how = e.pictures?.state === 'failed' ? `Not every screen could be shown: ${e.pictures.text}` : 'The screens are on its boxes.';
      const message = made !== undefined ? await ready(e.mapId, made, how) : [how, h.followUp].filter(Boolean).join('\n');
      for (const f of [...finished]) f(message);
      return;
    }
    if (e.type !== 'job' || e.status === 'started') return;
    if (e.ux?.more && e.job === 'make') return void (e.picturing && sayingMore.add(e.mapId));
    if (e.ux && e.job === 'ask') {
      // Asked on a design page: the page shows it, and what they asked for next may already be on its way.
      if (e.ux.more) return;
      const said = e.status === 'failed' ? `That stopped before it was done: ${e.error ?? 'unknown error'}. The page says so.` : 'It is done, and the page shows it. Your reply is there, so don\'t repeat it here.';
      for (const f of [...finished]) f([said, h.followUp].filter(Boolean).join('\n'), e.status !== 'failed');
      return;
    }
    if (e.picturing) return void awaitingScreens.set(e.mapId, e.question);
    let message: string;
    if (e.status === 'failed') message = [`illuminate couldn't finish "${e.question}": ${e.error ?? 'unknown error'}`, h.followUp].filter(Boolean).join('\n');
    else if (e.job === 'make') message = await ready(e.mapId, e.question);
    else message = h.answered(e, root, lastAnswer.get(e.mapId));
    for (const f of [...finished]) f(message, e.job === 'ask' && e.status !== 'failed');
  }

  /**
   * Progress notifications while a call waits. Claude Code's docs say they count as activity, but a backgrounded call
   * was still dropped after 30 quiet minutes, so `illuminate_listen` also returns on its own (hosts/claude-code.ts).
   * Only possible when the call came with a progress token. Returns the function that stops them.
   */
  let beats = 0; // progress may only go up, also when one call waits twice
  function keepAlive(extra: Extra): () => void {
    const token = extra._meta?.progressToken;
    if (token === undefined) return () => {};
    const beat = setInterval(() => {
      void extra
        .sendNotification({ method: 'notifications/progress', params: { progressToken: token, progress: ++beats, message: 'Waiting for the map' } })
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

  // A newer version is mentioned once, with the first map of the session, if the check answers within a moment.
  let updateChecked = false;
  const updateNote = async (): Promise<string | null> => {
    if (updateChecked) return null;
    updateChecked = true;
    const check = o.checkUpdate ?? (() => checkForUpdate({ tag: host().settings().releaseTag }));
    const newer = await Promise.race([check(), new Promise<null>((r) => setTimeout(() => r(null), 1500).unref?.())]);
    const via = o.via ?? 'mcp';
    return newer ? updateMessage(newer, via, host().updateAdvice(via)) : null;
  };

  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: host().tools.map((t) => ({ ...t })) as never }));

  mcp.setRequestHandler(CallToolRequestSchema, async (req, extra): Promise<Text> => {
    const args = (req.params.arguments ?? {}) as Record<string, unknown>;
    const h = host();
    try {
      await h.beforeCall(req.params.name, args, extra);
      const own = await h.call(req.params.name, args, extra);
      if (own) return own;
      switch (req.params.name) {
        case 'illuminate_ux':
        case 'illuminate_map': {
          const design = req.params.name === 'illuminate_ux';
          const question = String((design ? args.what : args.question) ?? '').trim();
          if (!question && !design) return text('Pass the person\'s question.', true);
          const server = await serverFor(rootOf(args.repo));
          if (!question) {
            // Their flows, and where to start a new one: what they type there comes as a request.
            const url = server.pageUrl();
            open(url);
            const update = await updateNote();
            return text([h.opening(url), 'It shows the flows they have here and asks what they want to work on. Tell them in a sentence.', h.followUp, update ?? ''].filter(Boolean).join('\n'));
          }
          const id = server.startMap(question, { ux: design });
          // The job runs asynchronously, so listening now misses neither the first request nor an early failure.
          const next = whatNext(extra);
          const url = server.pageUrl(id);
          open(url);
          const [first, update] = await Promise.all([next, updateNote()]);
          return {
            ...first,
            content: [
              { type: 'text', text: `${h.opening(url)}\n` },
              ...first.content,
              ...(update ? [{ type: 'text' as const, text: update }] : []),
            ],
          };
        }
        case 'illuminate_next': {
          const r = bridge.next();
          return r ? text(h.deliver(r, extra)) : await h.idle(extra);
        }
        case 'illuminate_submit': {
          const id = String(args.request_id ?? '');
          // What follows (a repair round, the check's result) only happens once this handler yields to the event loop,
          // so listening right after submitting misses nothing.
          const r = bridge.submit(id, args.output);
          if (r.ok) return await whatNext(extra, true);
          return text(`That output for ${id} can't be used yet. Fix these and call illuminate_submit again:\n${r.problems.map((p) => `- ${p}`).join('\n')}`, true);
        }
        case 'illuminate_fail': {
          const id = String(args.request_id ?? '');
          const ok = bridge.fail(id, String(args.reason ?? 'no reason given'));
          return text(ok ? 'Told the person on the map.' : 'No such request is waiting.');
        }
        case 'illuminate_draw': {
          const at = bridge.inHand().find((e) => e.id === args.request_id);
          if (!at?.draw) return text(at ? 'This request has no canvas to draw on. Return what it asks for.' : 'No such request is being worked on. It may have been answered already, or stopped.', true);
          const { problems, shown } = at.draw(args.versions);
          if (problems.length) return text(`Not shown yet. Put these right and draw them again:\n${problems.map((p) => `- ${p}`).join('\n')}`, true);
          return text(['It is on the canvas. Carry on with the request.', ...shown].join('\n'));
        }
        case 'illuminate_screens': {
          const root = rootOf(args.repo);
          const port = (await servers.get(root))?.port;
          return text(await listScreens(root, { skipPorts: port ? [port] : [] }));
        }
        case 'illuminate_capture': {
          const root = rootOf(args.repo);
          const target = typeof args.url === 'string' && args.url ? { url: args.url } : typeof args.file === 'string' && args.file ? { file: args.file } : null;
          if (!target) return text('Pass `url` (a page on this machine) or `file` (an .html file in the repo).', true);
          const stop = keepAlive(extra);
          try {
            const r = await capture(root, target, o.shoot);
            if (!r.ok) return text(r.reason, true);
            const c = r.result.capture;
            const labels = [...new Set(c.elements.map((e) => `${e.tag} "${e.text}"`))].slice(0, 40);
            return {
              content: [
                {
                  type: 'text',
                  text: [
                    `Captured as ${c.id}${c.title ? ` ("${c.title}")` : ''}. Look at the image below before using it.`,
                    `To show it on a box: "screen": { "kind": "capture", "capture": "${c.id}", "highlight": "<label of the thing this box is about>" }. A highlight must be one of the labels below and also appear in the code the box cites; leave it out if nothing fits.`,
                    '',
                    labels.length ? `Labelled things visible:\n${labels.map((l) => `  - ${l}`).join('\n')}` : 'Nothing labelled is visible on it.',
                    '',
                    `Text on the page: ${h.pageText(r.result.text) || '(none)'}`,
                  ].join('\n'),
                },
                { type: 'image', data: r.result.png.toString('base64'), mimeType: 'image/png' },
              ],
            };
          } finally {
            stop();
          }
        }
        case 'illuminate_open': {
          const root = rootOf(args.repo);
          const server = await serverFor(root);
          const mapId = typeof args.map_id === 'string' && args.map_id ? args.map_id : undefined;
          const url = server.pageUrl(mapId);
          open(url);
          const maps = createStore(root).list().slice(0, h.mapsListed);
          return text([...h.opened(url).filter(Boolean), '', maps.length ? 'Saved maps:' : 'No maps saved in this repo yet.', ...maps.map((m) => `${m.id}  ${m.question}`)].join('\n'));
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

/** `illume channel`: serve the channel over stdio until the agent closes it. stdout belongs to MCP, so logs go to stderr. */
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
