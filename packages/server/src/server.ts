// The local Evoke server: stores flows, has the agent find their screens and work on them (ux.ts), serves the
// viewer, and streams progress over a WebSocket. Binds to 127.0.0.1 only. Every API call needs the random token from the
// page URL, and requests whose Host or Origin isn't this server are refused (so other sites in the browser can't drive it).
// With `autoStop` it stops itself once no Evoke tab is open and the agent isn't working, so it doesn't linger.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_IMAGE_BYTES, QUESTION_MAX, capturePaths, check, readCapture, repoFont, repoImage, type CheckReport, type CodeMap } from '@evoke/core';
import { DEFAULT_IGNORE, listRepoFiles } from '@evoke/facts';
import { AgentStopped, sdkAgent, type Agent, type AskReply, type Asking, type Now, type Progress } from './agent';
import { YOU_STOPPED } from './bridge';
import { createDrawings, LIVE } from './drawings';
import { LIVE_RULES } from './frame-page';
import { closeLooks, pictureDrawings, tryDrawings, warmLooks } from './look';
import { headCommit, writtenBetween } from './git';
import { createLive } from './live';
import { emptyFlow, makeFlow, type FlowMade, type Status } from './maker';
import { createPictures, type Pictures } from './pictures';
import type { RealScreensOptions } from './real-screens';
import { attachedTo, keepImage, type Attached } from './images';
import { dropCapture } from './screens';
import { createStore, type MapMeta, type StoredMap } from './store';
import { treeNow, type Stood } from './takeback';
import { createUx, SAID_MAX, UxError, type UxState } from './ux';

export type JobKind = 'make' | 'ask';
/**
 * Who does the model work, as the page shows it: `name` in "… is working", and where things are said to it. `page`: on
 * the page itself. `chat`: in the agent's chat, which then hands them to Evoke.
 */
export type PageAgent = {
  name: string;
  asks: 'page' | 'chat';
  /** Why it is the chat, when the person can change it (their Codex is too old to be asked from the page). */
  whyChat?: string;
};
/** While the agent works: the files written since it started (found from the working tree, since agents don't report their edits). */
export type Building = { files: string[] };
export type JobState = { kind: JobKind; question: string; progress: string[]; /** When it started (epoch ms), for the page's timer. */ startedAt: number; building?: Building; /** What the agent needs the person's permission for right now. */ asking?: Asking[]; /** What they said while it works, oldest first, and whether the agent has been told yet. */ said?: Said[]; /** They pressed Stop, and the agent is finishing the step it is on. */ stopping?: true; /** The agent has taken no step for a while, in words. */ quiet?: string | null; /** What it is on right now (hosts/now.ts). */ now?: Now | null };
/** Something the person said while the agent works. `passed`: the agent was told; until then it waits for its current step to end. */
export type Said = { text: string; passed: boolean };
/** Work that ended before it was done, and what to say about it. */
export type Failure = { question: string; error: string };

export type ServerEvent =
  | { type: 'agent'; agent: PageAgent }
  /** `error` on `failed`, as in `Failure`; it can be tried again. `more`: more work for the agent follows straight away. */
  | { type: 'job'; mapId: string; job: JobKind; status: 'started' | 'done' | 'failed'; question: string; error?: string; /** The flow is shown, and its screens are being drawn. */ picturing?: boolean; more?: boolean; /** When it started (epoch ms), on `started`. */ at?: number }
  | { type: 'progress'; mapId: string; job: JobKind; kind: string; text: string }
  | { type: 'building'; mapId: string; building: Building }
  /** Something about the running job changed. */
  | { type: 'jobUpdate'; mapId: string; change: Pick<JobState, 'said' | 'stopping' | 'quiet' | 'now'> }
  /** What the agent needs the person's permission for, all of it (empty once it's answered, here or in the terminal). */
  | { type: 'asking'; mapId: string; asking: Asking[] }
  | { type: 'map'; mapId: string; meta: MapMeta; map: CodeMap; report: CheckReport }
  /** How drawing or picturing a flow's screens is going (null: nothing to say). */
  | { type: 'pictures'; mapId: string; pictures: Pictures | null }
  /** A flow's screens, versions, conversation or drawings changed (ux.ts): all of it. */
  | { type: 'ux'; mapId: string; ux: UxState };

export type ServerOptions = {
  /** The project's folder. */
  root: string;
  /** 0 picks a free port. */
  port?: number;
  agent?: Agent;
  model?: string;
  token?: string;
  viewerDir?: string;
  /** The agent edits files itself (the channel: Claude Code, Codex); otherwise it writes a change down and Evoke makes it. */
  agentEdits?: boolean;
  /** How often to look for files written while the agent works (default 3 s). Tests use less. */
  recheckEvery?: number;
  /**
   * Stop on its own when nobody is looking: no Evoke tab open and no job running, for `afterLastTabMs` (default 30 s,
   * long enough for a reload) once a tab has connected, or `beforeFirstTabMs` (default 10 min) if none ever has.
   * Off unless set; the CLI turns it on.
   */
  autoStop?: { afterLastTabMs?: number; beforeFirstTabMs?: number };
  /** Called after the server stopped itself: `idle` (autoStop) or `requested` (the page's Stop button). */
  onStop?: (reason: 'idle' | 'requested') => void;
  /** Every event sent to the open tabs, also handed here (the channel uses it to know when work is done). */
  onEvent?: (event: ServerEvent) => void;
  /** The person answered something the agent asked (null: they'd rather answer in the agent's own window); false if it's no longer asked. */
  onPermission?: (id: string, reply: AskReply) => boolean;
  /** Stand-ins for running the repo's app to picture its screens (tests, the preview). */
  screenTools?: RealScreensOptions['tools'];
  /** How often a flow's live screens look for new code, and how long the app gets to notice it (tests use less). */
  live?: { every?: number; notice?: number };
  /** Who does the model work, for the page (default: Claude, on the page). */
  page?: PageAgent;
};
export type EvokeServer = {
  url: string;
  port: number;
  token: string;
  pageUrl(mapId?: string): string;
  setPageAgent(agent: PageAgent): void;
  /** Starts a flow for what they want to work on; returns its id. */
  startFlow(what: string): string;
  /** Something they said in the agent's chat, as if said on a flow's page: the flow named, else the one open last. */
  say(said: string, mapId?: string | null): { mapId: string; title: string };
  /** The project's flows, the last one worked on first. */
  flows(): { id: string; title: string }[];
  /** When a flow's page was last opened, and which. */
  lastSeen(): { mapId: string; at: number } | null;
  /** Whether the agent is working on a flow right now. */
  working(): boolean;
  /** Whether a tab is open on the flow that asks this (an `Asking` id), and in view. */
  showing(ask: string): 'in view' | 'open' | null;
  close(): Promise<void>;
};

/** The built viewer: next to this file in the published package (`viewer/`), or the viewer workspace's `dist/` here. */
const DEFAULT_VIEWER = [new URL('../viewer/', import.meta.url), new URL('../../viewer/dist/', import.meta.url)]
  .map((u) => fileURLToPath(u))
  .find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ?? fileURLToPath(new URL('../../viewer/dist/', import.meta.url));
/** What a drawing with a script talks to the page through: built with the viewer (viewer/src/frame.ts). */
const readRuntime = (viewerDir: string): string | null => { try { return fs.readFileSync(path.join(viewerDir, 'frame.js'), 'utf8'); } catch { return null; } };
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json',
};
const MAX_BODY = 1_000_000;
/** How long a tab counts as in view after it says so; the page says it every 5 s (viewer/src/api.ts). */
const IN_VIEW_FOR_MS = 12_000;

/** WebSocket close code that tells open tabs Evoke stopped on purpose, so they say so instead of reconnecting. */
export const STOPPED_CLOSE_CODE = 4000;

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export async function startServer(o: ServerOptions): Promise<EvokeServer> {
  const root = fs.realpathSync(o.root);
  const agent = o.agent ?? sdkAgent;
  const token = o.token ?? crypto.randomBytes(18).toString('base64url');
  const viewerDir = o.viewerDir ?? DEFAULT_VIEWER;
  const store = createStore(root);
  const jobs = new Map<string, JobState>();
  /** Stops each running job. */
  const stops = new Map<string, AbortController>();
  /** Work that ended before it was done, by flow: what the page says about it, and how to try again. Memory only. */
  const failures = new Map<string, Failure & { again: () => void }>();
  const failureOf = (mapId: string): Failure | null => {
    const f = failures.get(mapId);
    return f ? { question: f.question, error: f.error } : null;
  };
  const clients = new Set<WebSocket>();
  /** The flow each open tab is on, and when it last said it was in view (a tab put to sleep stops saying so). */
  const onPage = new Map<WebSocket, { map: string; inViewAt: number }>();
  let port = 0;
  const initialPage: PageAgent = o.page ?? { name: 'Claude', asks: 'page' };
  let page = initialPage;
  const busy = `${page.name} is still working on this flow. Try again when it finishes.`;
  /** The flow whose page was opened last. */
  let seen: { mapId: string; at: number } | null = null;

  // ---------------------------------------------------------------- stopping
  let closing: Promise<void> | null = null;
  let visited = false;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  /** (Re)start the countdown to stopping, if nothing is keeping the server busy. */
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (!o.autoStop || closing || clients.size || jobs.size || pictures.busy() || ux.busy()) return;
    const ms = visited ? (o.autoStop.afterLastTabMs ?? 30_000) : (o.autoStop.beforeFirstTabMs ?? 600_000);
    idleTimer = setTimeout(() => {
      if (!clients.size && !jobs.size && !pictures.busy() && !ux.busy()) void stopSelf('idle');
    }, ms);
  };
  /** A job begins: whatever ended early here before is behind us. Returns the signal that stops it. */
  const beginJob = (mapId: string, job: JobState): AbortSignal => {
    const stop = new AbortController();
    jobs.set(mapId, job);
    stops.set(mapId, stop);
    failures.delete(mapId);
    broadcast({ type: 'job', mapId, job: job.kind, status: 'started', question: job.question, at: job.startedAt });
    return stop.signal;
  };
  /** Changes what the page shows about a running job. */
  const updateJob = (mapId: string, change: Pick<JobState, 'said' | 'stopping' | 'quiet' | 'now'>) => {
    const job = jobs.get(mapId);
    if (!job) return;
    Object.assign(job, change);
    broadcast({ type: 'jobUpdate', mapId, change });
  };
  /** What the person has said during a job that the agent hasn't heard; handing it over counts as telling it. */
  const takeSaid = (mapId: string) => (): string[] => {
    const said = jobs.get(mapId)?.said ?? [];
    const fresh = said.filter((x) => !x.passed).map((x) => x.text);
    if (fresh.length) updateJob(mapId, { said: said.map((x) => ({ ...x, passed: true })) });
    return fresh;
  };
  const heard = (mapId: string): string[] => (jobs.get(mapId)?.said ?? []).filter((x) => x.passed).map((x) => x.text);
  const endJob = (mapId: string) => {
    jobs.delete(mapId);
    stops.delete(mapId);
    armIdle();
  };

  const broadcast = (event: ServerEvent) => {
    o.onEvent?.(event);
    const data = JSON.stringify(event);
    for (const ws of clients) if (ws.readyState === ws.OPEN) ws.send(data);
  };
  const progress = (mapId: string, job: JobKind) => (p: Progress | Status) => {
    if (p.kind === 'asking') {
      const running = jobs.get(mapId);
      if (!running) return;
      running.asking = p.asking;
      return broadcast({ type: 'asking', mapId, asking: p.asking });
    }
    if (p.kind === 'quiet') return updateJob(mapId, { quiet: p.quiet });
    if (p.kind === 'now') return updateJob(mapId, { now: p.now });
    jobs.get(mapId)?.progress.push(p.text);
    broadcast({ type: 'progress', mapId, job, kind: p.kind, text: p.text });
  };
  /** Shows a flow on its page as it is now, checked against the code. */
  const publishMap = (stored: StoredMap) => {
    broadcast({ type: 'map', mapId: stored.meta.id, meta: stored.meta, map: stored.map, report: check(stored.map, root) });
  };
  const publishUx = (stored: StoredMap) => {
    publishMap(stored);
    ux.tell(stored.meta.id);
  };
  const live = createLive({
    root, agent, model: o.model, agentName: () => page.name, store, publish: publishUx, tools: o.screenTools, ...o.live,
    tell: (mapId) => ux.tell(mapId),
    changing: () => ux.working() || [...jobs.values()].some((j) => j.kind === 'ask'),
    dropped(capture) {
      // Another flow, or a change kept to compare with or undo, may still show it.
      const shown = fs.readdirSync(store.dir).some((f) => f.endsWith('.json') && fs.readFileSync(path.join(store.dir, f), 'utf8').includes(capture));
      if (!shown && !ux.uses(capture)) dropCapture(root, capture);
    },
  });
  const drawings = createDrawings({ root, agent, model: o.model, agentName: () => page.name, store, tell: (mapId) => ux.tell(mapId), every: o.live?.every, runtime: () => readRuntime(viewerDir) });
  const drawingAt = (v: string) => `http://127.0.0.1:${port}/api/drawings/${v}${v.startsWith(LIVE) ? '' : `?t=${encodeURIComponent(token)}`}`;
  const ux = createUx({
    root, agent, model: o.model, edits: !!o.agentEdits, store, live, drawings, publish: publishMap,
    tell: (mapId, state) => broadcast({ type: 'ux', mapId, ux: state }),
    taken: (mapId) => jobs.has(mapId),
    begin(mapId, question, then) {
      const signal = beginJob(mapId, { kind: 'ask', question, progress: [], startedAt: Date.now() });
      const ticking = setInterval(() => {
        // A folder can go while it is being looked through; the next look finds what is there then.
        try { if (then) noteWritten(mapId, then); } catch { /* not this time */ }
      }, o.recheckEvery ?? 3000);
      ticking.unref?.();
      uxTicks.set(mapId, ticking);
      const say = progress(mapId, 'ask');
      return { signal, onProgress: say, said: takeSaid(mapId), heard: () => heard(mapId).length, status: (text) => say({ kind: 'status', text }) };
    },
    pass(mapId, said) {
      const job = jobs.get(mapId);
      if (job?.kind !== 'ask' || job.stopping) return false;
      updateJob(mapId, { said: [...(job.said ?? []), { text: said, passed: false }] });
      return true;
    },
    end(mapId, question, r) {
      clearInterval(uxTicks.get(mapId));
      uxTicks.delete(mapId);
      endJob(mapId);
      broadcast({ type: 'job', mapId, job: 'ask', status: r.error ? 'failed' : 'done', question, ...(r.error ? { error: r.error } : {}), ...(r.more ? { more: true } : {}) });
    },
    picture(mapId, session, again) {
      const stored = store.get(mapId);
      const what = stored && (pictures.wanted(stored) ?? (again.length ? 'drawn' : null));
      if (!what) return false;
      void pictures.run(mapId, session, what === 'real', again);
      return true;
    },
    errorText: (err, signal) => endedBy(err, signal),
    see: (which, how) => pictureDrawings(which, drawingAt, how),
    warm: warmLooks,
    tries: (which, values) => tryDrawings(which, drawingAt, values),
    flows: () => flows(),
    start: (what, images) => startFlow(what, { images }),
  });
  const uxTicks = new Map<string, ReturnType<typeof setInterval>>();
  const pictures = createPictures({
    root, agent, model: o.model, agentName: () => page.name, store, publish: publishUx, tools: o.screenTools, live, drawings,
    tell(mapId, p) {
      broadcast({ type: 'pictures', mapId, pictures: p });
      ux.tell(mapId);
      armIdle();
    },
  });
  const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
  /** Why a job ended early. However an agent words being stopped, it is the person who did it. */
  const endedBy = (err: unknown, signal: AbortSignal) => (signal.aborted && !(err instanceof AgentStopped) ? YOU_STOPPED : errorText(err));

  /** Every flow there is, the last one worked on first, by what it is called. */
  const flows = () => [
    ...[...jobs].filter(([id, j]) => j.kind === 'make' && !store.get(id)).map(([id, j]) => ({ id, title: j.question })),
    ...store.list().map((m) => ({ id: m.id, title: m.title ?? m.question })),
  ];
  /** There is something to read here that an app could be made of, not only words and pictures. */
  const hasCode = () => listRepoFiles(root, DEFAULT_IGNORE).some((f) => !/^(\.|LICENSE)|\.(mdx?|txt|pdf|png|jpe?g|gif|svg|webp)$/i.test(f));
  function startFlow(what: string, { images = [], again }: { images?: readonly Attached[]; /** The id of one that failed. */ again?: string } = {}): string {
    const typed = what.trim();
    if (!typed) throw new HttpError(400, 'Say what you want to work on.');
    if (typed.length > SAID_MAX) throw new HttpError(400, `That is ${typed.length} characters long. Say it in ${SAID_MAX} or fewer.`);
    // It can be a whole idea: the flow keeps the start of it as its question, the agent gets all of it.
    const q = typed.length > QUESTION_MAX ? `${typed.slice(0, QUESTION_MAX - 1)}…` : typed;
    const id = again ?? store.newId(q, new Set([...jobs.keys(), ...failures.keys()]));
    const signal = beginJob(id, { kind: 'make', question: q, progress: [], startedAt: Date.now() });
    void (async () => {
      try {
        const r: Omit<FlowMade, 'report' | 'rounds'> = hasCode()
          ? await makeFlow({ root, question: q, typed, images, agent, model: o.model, agentName: page.name, onProgress: progress(id, 'make'), signal })
          : { map: emptyFlow(q), sessionId: null, cost: 0 };
        const now = new Date().toISOString();
        const stored: StoredMap = {
          meta: { id, question: q, createdAt: now, updatedAt: now, commit: headCommit(root), makerSession: r.sessionId, explainerSession: null, cost: r.cost, ux: true, ...(r.title ? { title: r.title } : {}) },
          map: r.map,
        };
        store.save(stored);
        drawings.begin(id, store.list().filter((m) => m.id !== id).map((m) => m.id));
        endJob(id);
        publishUx(stored);
        // Started before the flow is said to be done, so an agent waiting for what comes next gets this and not "done".
        const picturing = pictures.of(stored)?.state === 'offered';
        // What they typed is the first thing said there when it asks for more than to see it, or when there is nothing
        // of it in the app to see.
        const says = !!r.asks || q !== typed || !r.map.nodes.length || images.length > 0;
        const say = () => {
          if (!says || closing) return;
          try { ux.message(id, { said: typed, images }); } catch { /* the page is there; they can say it again */ }
        };
        if (picturing) void pictures.run(id, r.sessionId).then(say);
        broadcast({ type: 'job', mapId: id, job: 'make', status: 'done', question: q, ...(picturing ? { picturing } : {}), ...(says ? { more: true } : {}) });
        if (!picturing) say();
        if (!picturing) broadcast({ type: 'pictures', mapId: id, pictures: pictures.of(stored) });
      } catch (err) {
        endJob(id);
        const error = endedBy(err, signal);
        failures.set(id, { question: q, error, again: () => void startFlow(typed, { images, again: id }) });
        broadcast({ type: 'job', mapId: id, job: 'make', status: 'failed', question: q, error });
      }
    })();
    return id;
  }

  /** The person pressed Stop: the agent is told after the step it is on, and what it already changed stays. */
  function stopJob(mapId: string) {
    const stop = stops.get(mapId);
    if (!stop) throw new HttpError(409, 'Nothing is being worked on here any more.');
    if (stop.signal.aborted) return;
    updateJob(mapId, { stopping: true });
    stop.abort();
  }

  /** Does again what ended early, or what the agent went quiet on (that is stopped first, without waiting for it). */
  async function tryAgain(mapId: string) {
    if (jobs.get(mapId)?.quiet) {
      stopJob(mapId);
      for (let i = 0; i < 100 && jobs.has(mapId); i++) await new Promise((r) => setTimeout(r, 50));
    }
    if (jobs.has(mapId)) throw new HttpError(409, busy);
    const f = failures.get(mapId);
    if (!f) throw new HttpError(409, 'There is nothing to try again here.');
    f.again();
  }

  /** Tells pages which files have been written since the agent started, when that changed. */
  function noteWritten(mapId: string, then: Stood) {
    const job = jobs.get(mapId);
    const now = then.tree && treeNow(root, then);
    const files = now ? writtenBetween(then.tree!, now) : [];
    if (!job || !files.length || JSON.stringify(job.building?.files) === JSON.stringify(files)) return;
    job.building = { files };
    broadcast({ type: 'building', mapId, building: job.building });
  }

  function say(said: string, named?: string | null) {
    const mapId = named ?? seen?.mapId ?? flows()[0]?.id;
    const stored = mapId ? store.get(mapId) : null;
    if (!stored) throw new HttpError(404, named ? `There is no flow "${named}" in this project.` : 'There is no flow open yet.');
    ux.message(stored.meta.id, { said });
    return { mapId: stored.meta.id, title: stored.meta.title ?? stored.meta.question };
  }

  // ---------------------------------------------------------------- HTTP

  const hosts = () => new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const hostOk = (req: http.IncomingMessage) => hosts().has(req.headers.host ?? '');
  const originOk = (req: http.IncomingMessage) => !req.headers.origin || [...hosts()].some((h) => req.headers.origin === `http://${h}`);
  const tokenOk = (given: unknown) => typeof given === 'string' && given.length === token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(token));

  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const readBytes = (req: http.IncomingMessage, most: number, tooLarge: string) =>
    new Promise<Buffer>((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > most) reject(new HttpError(413, tooLarge));
        else chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', reject);
    });
  const readBody = async (req: http.IncomingMessage): Promise<Record<string, unknown>> => {
    const text = (await readBytes(req, MAX_BODY, 'Request too large.')).toString('utf8');
    try {
      return text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      throw new HttpError(400, 'Request body must be JSON.');
    }
  };
  async function api(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
    const m = req.method ?? 'GET';
    if (parts[0] === 'stop' && parts.length === 1 && m === 'POST') {
      if (jobs.size || ux.busy()) throw new HttpError(409, `${page.name} is still working on a flow. Stop Evoke once it finishes, so the flow gets saved.`);
      res.on('finish', () => void stopSelf('requested'));
      return json(res, 200, { ok: true });
    }
    if (parts[0] === 'screens' && parts.length === 2 && m === 'GET') {
      const id = (parts[1] ?? '').replace(/\.(png|json)$/, '');
      const got = readCapture(root, id);
      if (!got.ok) throw new HttpError(404, 'No such picture.');
      if (parts[1]!.endsWith('.json')) return json(res, 200, { id, width: got.capture.width, height: got.capture.height, title: got.capture.title, elements: got.capture.elements });
      return sendFile(res, capturePaths(root, id).image, 'image/png');
    }
    // A drawing of one of the app's screens (drawings.ts), as a document for a frame. It was written by the agent, so it
    // is served with rules under which nothing in it can run, or reach anything but this repo's pictures and fonts.
    if (parts[0] === 'drawings' && parts.length === 2 && m === 'GET') {
      const doc = drawings.page(parts[1] ?? '', token);
      if (!doc) throw new HttpError(404, 'No such drawing.');
      const live = parts[1]!.startsWith(LIVE);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': live ? LIVE_RULES : "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'self'; form-action 'none'; base-uri 'none'; sandbox allow-same-origin" });
      return void res.end(doc);
    }
    if (parts[0] === 'repo-asset' && parts.length === 1 && m === 'GET') {
      const file = url.searchParams.get('file') ?? '';
      const image = repoImage(root, file);
      const asset = image.ok ? image : repoFont(root, file);
      if (!asset.ok) throw new HttpError(404, 'No such picture or font.');
      // To a drawing with a script, which has no origin, a font of this repo is another's.
      if (url.searchParams.has('k')) res.setHeader('access-control-allow-origin', '*');
      return sendFile(res, asset.path, asset.type);
    }
    // A picture they are about to say something with: the message then names it.
    if (parts[0] === 'images' && parts.length === 1 && m === 'POST') {
      const file = keepImage(root, await readBytes(req, MAX_IMAGE_BYTES, `That picture is too large: ${MAX_IMAGE_BYTES / 1e6} MB at most.`));
      if (!file) throw new HttpError(415, 'That can\'t be attached: only PNG, JPG, GIF, WebP and SVG pictures can.');
      return json(res, 201, { file });
    }
    if (parts[0] !== 'maps') throw new HttpError(404, 'Not found.');
    const mapId = parts[1];
    if (!mapId) {
      if (m === 'GET') {
        const making = [...jobs].filter(([, j]) => j.kind === 'make').map(([id, j]) => ({ id, question: j.question }));
        return json(res, 200, { repo: path.basename(root), maps: store.list(), making, agent: page });
      }
      if (m === 'POST') {
        const body = await readBody(req);
        const images = attachedTo(root, body.images);
        if (!images) throw new HttpError(409, 'A picture you attached isn\'t in the project any more. Attach it again.');
        return json(res, 202, { id: startFlow(String(body.question ?? ''), { images }) });
      }
    }
    if (mapId && !/^[a-z0-9-]{1,80}$/.test(mapId)) throw new HttpError(404, 'No such flow.');
    if (mapId && parts.length === 2 && m === 'GET') {
      const stored = store.get(mapId);
      const job = jobs.get(mapId) ?? null;
      if (!stored) {
        if (job || failures.has(mapId)) return json(res, 200, { meta: null, map: null, report: null, job, failure: failureOf(mapId), agent: page });
        throw new HttpError(404, 'No such flow.');
      }
      return json(res, 200, { ...stored, report: check(stored.map, root), pictures: pictures.of(stored), ux: ux.state(stored), job, failure: job ? null : failureOf(mapId), agent: page });
    }
    // While the agent works: stop it, or (once it ended early) do it again.
    if (mapId && parts[2] === 'stop' && parts.length === 3 && m === 'POST') {
      stopJob(mapId);
      return json(res, 202, { ok: true });
    }
    if (mapId && parts[2] === 'again' && parts.length === 3 && m === 'POST') {
      await tryAgain(mapId);
      return json(res, 202, { ok: true });
    }
    // Answer what the agent asked: allow or refuse it, or the answers to its questions. Whatever the terminal said first stands.
    if (mapId && parts[2] === 'permission' && parts.length === 3 && m === 'POST') {
      const body = await readBody(req);
      const asked = jobs.get(mapId)?.asking?.find((a) => a.id === body.ask && !a.inTerminal);
      // `null` leaves it to the agent's own prompt, where the agent holds that back for the page.
      const toAgent = body.allow === null && (!asked || !!asked.handTo);
      let reply: AskReply;
      if (asked?.questions && !toAgent) {
        const given = body.answers && typeof body.answers === 'object' ? body.answers as Record<string, unknown> : {};
        const answers = asked.questions.map((x) => [x.question, typeof given[x.question] === 'string' ? (given[x.question] as string).trim().slice(0, 4000) : ''] as const);
        if (answers.some(([, v]) => !v)) throw new HttpError(400, 'Answer each question first.');
        reply = { answers: Object.fromEntries(answers) };
      } else {
        if (typeof body.allow !== 'boolean' && !toAgent) throw new HttpError(400, 'Say whether to allow it.');
        reply = body.allow as boolean | null;
      }
      if (!asked || !o.onPermission?.(asked.id, reply)) throw new HttpError(409, 'That was already answered.');
      return json(res, 200, { ok: true });
    }
    // Draw this flow's screens from the code, or have the app run and picture its own (which they are asked about once for the project).
    if (mapId && parts[2] === 'pictures' && parts.length === 3 && m === 'POST') {
      const stored = store.get(mapId);
      if (!stored) throw new HttpError(404, 'No such flow.');
      const body = await readBody(req);
      if (body.dismiss === true) {
        pictures.put(mapId);
        return json(res, 200, { ok: true });
      }
      if (typeof body.real !== 'boolean') throw new HttpError(400, 'Choose real screens or drawings.');
      const at = pictures.of(stored)?.state;
      if (at === 'working') throw new HttpError(409, 'The screens are already on their way.');
      if (!body.real) pictures.drawAgain(stored);
      else if (at) pictures.runApp(stored);
      else throw new HttpError(409, 'The app\'s own screens can\'t be shown here.');
      return json(res, 202, { ok: true });
    }
    // On a flow's page (ux.ts): say something about it, change the flow by hand, undo what was built.
    if (mapId && parts[2] === 'ux' && parts.length === 4 && m === 'POST') {
      const body = await readBody(req);
      const text = (v: unknown) => (typeof v === 'string' ? v : '');
      const what: Record<string, () => void | { name: string | null }> = {
        message: () => ux.message(mapId, body),
        take: () => ux.take(mapId, text(body.edit), text(body.name), text(body.flow)),
        undo: () => ux.undo(mapId, text(body.edit)),
        drop: () => ux.drop(mapId, text(body.edit)),
        flow: () => ({ name: ux.flow(mapId, body) }),
        set: () => ({ name: ux.set(mapId, body) }),
        describe: () => ux.describe(mapId, body),
        discard: () => ux.discard(mapId, text(body.flow)),
        focus: () => live.focus(mapId, text(body.box) || null),
      };
      const run = what[parts[3] ?? ''];
      if (!run) throw new HttpError(404, 'Not found.');
      return json(res, 202, { ok: true, ...(run() ?? {}) });
    }
    throw new HttpError(404, 'Not found.');
  }

  /** A picture from the repo. Never run as a page: no sniffing, and no scripts even if an SVG is opened directly. */
  function sendFile(res: http.ServerResponse, file: string, type: string) {
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
    fs.createReadStream(file).pipe(res);
  }

  function serveStatic(res: http.ServerResponse, pathname: string) {
    const index = path.join(viewerDir, 'index.html');
    if (!fs.existsSync(index)) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end('<!doctype html><meta charset="utf-8"><title>Evoke</title><p style="font:16px system-ui;margin:40px">The viewer isn\'t built yet. Run <code>npm run build</code> in the Evoke repo, then reload.</p>');
    }
    const rel = decodeURIComponent(pathname).replace(/^\/+/, '');
    const file = path.resolve(viewerDir, rel);
    const inside = file.startsWith(path.resolve(viewerDir) + path.sep);
    const target = inside && rel.startsWith('assets/') && fs.existsSync(file) && fs.statSync(file).isFile() ? file : index;
    res.writeHead(200, {
      'content-type': TYPES[path.extname(target)] ?? 'application/octet-stream',
      'cache-control': target === index ? 'no-store' : 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      ...(target === index ? { 'content-security-policy': "default-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; frame-ancestors 'none'" } : {}),
    });
    fs.createReadStream(target).pipe(res);
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (!hostOk(req)) throw new HttpError(403, 'Wrong host.');
        if (url.pathname.startsWith('/api/')) {
          // Pictures and drawings are loaded by the browser itself, which can't send a header, so these read-only routes also take the token in the URL.
          const picture = req.method === 'GET' && /^\/api\/(screens|repo-asset|drawings)(\/|$)/.test(url.pathname) && tokenOk(url.searchParams.get('t'));
          // A drawing with a script goes by a name that is its key, and has one of its own for each of its files: what runs in it never holds the token.
          const sealed = req.method === 'GET' && (url.pathname.startsWith(`/api/drawings/${LIVE}`) || (url.pathname === '/api/repo-asset' && drawings.opens(url.searchParams.get('file') ?? '', url.searchParams.get('k') ?? '')));
          if (!picture && !sealed && !tokenOk(req.headers['x-evoke-token'])) throw new HttpError(401, 'Missing or wrong token. Open Evoke from the link it printed.');
          if (req.method !== 'GET' && !originOk(req)) throw new HttpError(403, 'Wrong origin.');
          return await api(req, res, url);
        }
        if (req.method !== 'GET') throw new HttpError(405, 'Method not allowed.');
        return serveStatic(res, url.pathname);
      } catch (err) {
        if (err instanceof HttpError) return json(res, err.status, { error: err.message, ...err.extra });
        if (err instanceof UxError) return json(res, err.status, { error: err.message });
        return json(res, 500, { error: errorText(err) });
      }
    })();
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/ws' || !hostOk(req) || !originOk(req) || !tokenOk(url.searchParams.get('t'))) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    // A flow's page names its flow when it connects, so the agent's chat knows which one is open.
    const named = url.searchParams.get('m');
    const onMap = named && /^[a-z0-9-]{1,80}$/.test(named) ? named : null;
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (closing) return ws.close(STOPPED_CLOSE_CODE, 'Evoke stopped');
      clients.add(ws);
      if (onMap) {
        seen = { mapId: onMap, at: Date.now() };
        // Its screens are kept up to date while it is open.
        live.open(onMap);
        drawings.open(onMap);
        const at = { map: onMap, inViewAt: 0 };
        onPage.set(ws, at);
        ws.on('message', (data) => {
          const said = String(data);
          if (said === 'in view') at.inViewAt = Date.now();
          else if (said === 'out of view') at.inViewAt = 0;
        });
      }
      if (page !== initialPage) ws.send(JSON.stringify({ type: 'agent', agent: page }));
      visited = true;
      armIdle();
      ws.on('close', () => {
        clients.delete(ws);
        onPage.delete(ws);
        if (onMap) {
          live.leave(onMap);
          drawings.leave(onMap);
        }
        armIdle();
      });
    });
  });

  // Try the next few ports when the preferred one is taken, then any free port.
  await new Promise<void>((resolve, reject) => {
    let tries = 0;
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && o.port) {
        tries++;
        server.listen(tries <= 10 ? o.port + tries : 0, '127.0.0.1');
      } else {
        server.off('error', onError);
        reject(err);
      }
    };
    server.on('error', onError);
    server.listen(o.port ?? 0, '127.0.0.1', () => {
      server.off('error', onError);
      resolve();
    });
  });
  port = (server.address() as { port: number }).port;
  const url = `http://127.0.0.1:${port}`;

  /** Tell open tabs Evoke stopped (they show that instead of reconnecting), then shut down. Safe to call twice. */
  const close = () =>
    (closing ??= (async () => {
      if (idleTimer) clearTimeout(idleTimer);
      // The app being pictured stops with Evoke.
      pictures.stop();
      live.stop();
      drawings.stop();
      for (const t of uxTicks.values()) clearInterval(t);
      const goodbyes = [...clients].map((ws) => new Promise<void>((r) => {
        ws.once('close', () => r());
        ws.close(STOPPED_CLOSE_CODE, 'Evoke stopped');
      }));
      await Promise.race([Promise.all(goodbyes), new Promise((r) => setTimeout(r, 500))]);
      for (const ws of clients) ws.terminate();
      closeLooks();
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    })());
  async function stopSelf(reason: 'idle' | 'requested') {
    if (closing) return;
    await close();
    o.onStop?.(reason);
  }
  armIdle();

  return {
    url,
    port,
    token,
    pageUrl: (mapId?: string) => `${url}/${mapId ? `ux/${mapId}` : ''}?t=${token}`,
    setPageAgent(agent) {
      page = agent;
      broadcast({ type: 'agent', agent });
    },
    startFlow: (what) => startFlow(what),
    say,
    flows,
    lastSeen: () => seen,
    showing(ask) {
      const pages = [...onPage.values()].filter((p) => jobs.get(p.map)?.asking?.some((a) => a.id === ask));
      return pages.some((p) => Date.now() - p.inViewAt < IN_VIEW_FOR_MS) ? 'in view' : pages.length ? 'open' : null;
    },
    working: () => jobs.size > 0 || ux.busy(),
    close,
  };
}
