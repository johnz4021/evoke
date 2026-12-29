// The local illuminate server: stores maps, runs the map maker and the explainer, applies approved fixes, serves the viewer,
// and streams progress over a WebSocket. Binds to 127.0.0.1 only. Every API call needs the random token from the page
// URL, and requests whose Host or Origin isn't this server are refused (so other sites in the browser can't drive it).
// With `autoStop` it stops itself once no illuminate tab is open and Claude isn't working, so it doesn't linger.
// Each map page tells it what is selected there (kept in memory only), so a question asked in an agent's own chat
// (Codex, see host.ts) can be about what the person is pointing at.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { QUESTION_MAX, capturePaths, changedBoxes, check, checkNotes, resolveCommit, isSecretPath, codeForNotes, codeOf, fingerprints, openable, openableAreas, readCapture, repoFont, repoImage, variantsOf, type CheckReport, type CodeMap, type Inside, type OpenableOptions, type VariantCandidates } from '@illuminate/core';
import { AgentStopped, sdkAgent, type Agent, type AskReply, type Asking, type Now, type Progress } from './agent';
import { YOU_STOPPED } from './bridge';
import { answer, type Answer, type Selection } from './explainer';
import { applyFix, connectAfterFix, undoFix, type AppliedFix, type FixProposal } from './fixes';
import { headCommit, treeState, writtenBetween, type TreeState } from './git';
import { treeNow } from './takeback';
import { stillCurrent } from './fresh';
import { askAboutStep } from './step';
import { familyOf, showsWritten, updateToBuilt } from './built';
import { emptyFlow, makeMap, type MakeResult, type Status } from './maker';
import { DEFAULT_IGNORE, listRepoFiles } from '@illuminate/facts';
import { createPictures, keepScreens, type Pictures } from './pictures';
import { createDrawings } from './drawings';
import { createLive } from './live';
import { createUx, SAID_MAX, UxError, type UxState } from './ux';
import { UX_SECTION } from './ux-prompts';
import { dropCapture } from './screens';
import type { RealScreensOptions } from './real-screens';
import { MAP_KINDS, type MapKind } from './kinds';
import { areaInsideQuestion, areaInsideSection, changePrompt, insideQuestion, insideSection } from './prompts';
import { CHANGE_REPORT_SCHEMA, RawChangeReport } from './schemas';
import { createStore, type MapMeta, type SavedFix, type StoredMap } from './store';

export type JobKind = 'make' | 'ask';
/**
 * Who does the model work, as the page shows it: `name` in "… is working", and where questions are asked. `page`: in
 * the map's own question box. `chat`: in the agent's chat, which then asks illuminate.
 */
export type PageAgent = {
  name: string;
  asks: 'page' | 'chat';
  /** The agent also takes questions in its own chat (Codex), so the page tells illuminate what is selected on it. */
  sharesSelection?: boolean;
  /** Why questions go to the chat, when the person can change it (their Codex is too old to be asked from the page). */
  whyChat?: string;
};
/** What a map page last reported: what is selected on it, and the walkthrough stop on screen. */
export type PageSelection = { selection: Selection; step: string | null; at: number };
/** `inside`: a map being made of the inside of a box or an area on another map (Go inside). */
/**
 * While the agent works on a question: the files it has written since the question was asked (found from the working
 * tree, since agents don't report their edits), and whether the map is now being updated to what was built.
 */
export type Building = {
  files: string[];
  /** The boxes whose own code it has changed so far (not every box citing a file it wrote). */
  boxes?: string[];
  /** The reply acknowledging a change they asked for is shown, and the agent is making it now. */
  acknowledged?: boolean;
  updating?: boolean;
};
export type JobState = { kind: JobKind; question: string; progress: string[]; /** When it started (epoch ms), for the page's timer. */ startedAt: number; inside?: { mapId: string; box?: string; area?: string }; building?: Building; /** What the agent needs the person's permission for right now. */ asking?: Asking[]; /** What they said while it works, oldest first, and whether the agent has been told yet. */ said?: Said[]; /** They pressed Stop, and the agent is finishing the step it is on. */ stopping?: true; /** The agent has taken no step for a while, in words. */ quiet?: string | null; /** What it is on right now (hosts/now.ts). */ now?: Now | null };
/** Something the person said while the agent works. `passed`: the agent was told; until then it waits for its current step to end. */
export type Said = { text: string; passed: boolean };
/** Work that ended before it was done, and what to say about it. `answerId`: it was the change asked for in that answer. */
export type Failure = { question: string; error: string; answerId?: string };
/** Of the boxes (or areas) of a map: which open (`openable` in core), whose inside is drawn (its map), and which are being drawn now. */
export type InsideSet = { open: Record<string, Inside>; made: Record<string, string>; making: Record<string, string> };
/** The boxes of a map that open into a map of their inside, and its areas (`areas`, missing from servers before areas opened). */
export type Insides = InsideSet & {
  areas?: InsideSet;
  /**
   * Boxes whose code looks like it picks between several like things, with what the code calls them (`variantsOf`): the
   * box's bubble offers Show variations. A guess, not a claim: Claude decides when asked. Missing from servers before kinds existed.
   */
  variants?: Record<string, VariantCandidates>;
  /**
   * Maps made from this one, not as its insides: doorways at the map's right edge. `near` names the boxes on this map
   * each starts from or carries on from (from the suggestion it was made from), lit when its doorway is pointed at.
   */
  grown?: { id: string; question: string; title?: string; near?: string[] }[];
};
/** Whether an answer changed the map itself (drew on it, put a screen on a box, marked a proposal). */
/** A question on a map, as it was when asked: what later tells what was built. */
type Asked = {
  mapId: string;
  question: string;
  fromChat?: boolean;
  /** The files as they were. */
  tree: TreeState | null;
  /** The commit the code was at (null outside git): what a map of the change it makes compares with. */
  commit: string | null;
  /** This map had proposals still to build: a build here is about it, whatever files it wrote. */
  pendingHere: number;
  /** Maps linked to this one (`familyOf`): those showing code it changes catch up after it. */
  family: string[];
  /** A fingerprint of each box's code (`fingerprints`), so while it builds the map marks only the boxes it changed. */
  prints: Record<string, string>;
};
/** The change asked for in an answer ended before it was done. */
class HalfBuilt extends Error {
  constructor(readonly answerId: string, readonly again: () => void, readonly cause: unknown) {
    super('The change was stopped.');
  }
}
/** What is selected, by the names on the map. */
function selectedNames(map: CodeMap, s: Selection): string[] {
  const box = (id: string) => map.nodes.find((n) => n.id === id)?.name;
  return [
    ...(s.areas ?? []).map((id) => map.areas.find((a) => a.id === id)?.label),
    ...(s.nodes ?? []).map(box),
    ...(s.edges ?? []).map((id) => { const e = map.edges.find((x) => x.id === id); return e && `${box(e.from)} → ${box(e.to)}`; }),
    ...(s.absences ?? []).map((id) => map.absences.find((a) => a.id === id)?.claim),
  ].filter((n): n is string => !!n);
}
const drewOnMap = (a: Answer): boolean => !!(a.added.length || a.screens?.length || a.proposed?.length);

export type ServerEvent =
  | { type: 'agent'; agent: PageAgent }
  /** `error` and `answerId` on `failed`, as in `Failure`; it can be tried again. `answerId` on `started`: carrying on with the change that answer is about. */
  | { type: 'job'; mapId: string; job: JobKind; status: 'started' | 'done' | 'failed'; question: string; error?: string; answerId?: string; fromChat?: boolean; /** The map is shown, and pictures of its screens are on their way. */ picturing?: boolean; /** A design page's work (ux.ts): `more` for the agent follows straight away. */ ux?: { more: boolean }; /** When it started (epoch ms), on `started`. */ at?: number }
  | { type: 'progress'; mapId: string; job: JobKind; kind: string; text: string }
  | { type: 'building'; mapId: string; building: Building }
  /** Something about the running job changed. */
  | { type: 'jobUpdate'; mapId: string; change: Pick<JobState, 'said' | 'stopping' | 'quiet' | 'now'> }
  /** What the agent needs the person's permission for, all of it (empty once it's answered, here or in the terminal). */
  | { type: 'asking'; mapId: string; asking: Asking[] }
  | { type: 'map'; mapId: string; meta: MapMeta; map: CodeMap; report: CheckReport; insides?: Insides }
  /** How the pictures of a journey's screens are going (null: nothing to say). */
  | { type: 'pictures'; mapId: string; pictures: Pictures | null }
  /** A design page's flow, plan, changes or live screens changed (ux.ts): all of it. */
  | { type: 'ux'; mapId: string; ux: UxState }
  /** Which of a map's boxes have an inside drawn, or being drawn, changed. */
  | { type: 'insides'; mapId: string; insides: Insides }
  | { type: 'answer'; mapId: string; answer: Answer }
  /** An answer already sent changed: its offer of a new map was taken up or turned down. */
  | { type: 'answerUpdate'; mapId: string; answer: Answer }
  | { type: 'fix'; mapId: string; fixId: string; status: 'applied' | 'rejected' | 'undone' | 'failed'; problems?: string[]; edgeId?: string | null; closed?: string[] };

export type ServerOptions = {
  /** The repo to map. */
  root: string;
  /** 0 picks a free port. */
  port?: number;
  agent?: Agent;
  model?: string;
  token?: string;
  viewerDir?: string;
  /** How much a box must have inside it to open (`openable` in core); its defaults otherwise. Tests use a small app. */
  openable?: OpenableOptions;
  /** The agent can edit (the channel: Claude Code, Codex): a change asked for on the map is made, not proposed as a fix. */
  agentEdits?: boolean;
  /** How often a map is re-checked while Claude works on a question about it (default 3 s). Tests use less. */
  recheckEvery?: number;
  /**
   * Stop on its own when nobody is looking: no illuminate tab open and no job running, for `afterLastTabMs` (default 30 s,
   * long enough for a reload) once a tab has connected, or `beforeFirstTabMs` (default 10 min) if none ever has.
   * Off unless set; the CLI turns it on.
   */
  autoStop?: { afterLastTabMs?: number; beforeFirstTabMs?: number };
  /** Called after the server stopped itself: `idle` (autoStop) or `requested` (the page's Stop button). */
  onStop?: (reason: 'idle' | 'requested') => void;
  /** Every event sent to the open tabs, also handed here (the Claude Code channel uses it to know when work is done). */
  onEvent?: (event: ServerEvent) => void;
  /** The person answered something the agent asked (null: they'd rather answer in the agent's own window); false if it's no longer asked. */
  onPermission?: (id: string, reply: AskReply) => boolean;
  /** Stand-ins for running the repo's app to picture its screens (tests, the preview). */
  screenTools?: RealScreensOptions['tools'];
  /** How often a design page's live screens look for new code, and how long the app gets to notice it (tests use less). */
  live?: { every?: number; notice?: number };
  /** Who does the model work, for the page (default: Claude, asked on the page). */
  page?: PageAgent;
};
export type IlluminateServer = {
  url: string;
  port: number;
  token: string;
  pageUrl(mapId?: string): string;
  setPageAgent(agent: PageAgent): void;
  /** `ux`: for working on the app's design; it opens as its flow of real screens (ux.ts). */
  startMap(question: string, o?: { ux?: boolean }): string;
  /**
   * A question asked in the agent's chat about a map open in the browser: the map named, else the one whose page was
   * used last. It is asked about what is selected on that page, as if typed into the map's question box.
   */
  askFromChat(question: string, mapId?: string | null): { mapId: string; question: string; selected: string[] };
  /** The map whose page last connected or reported its selection, and when. */
  lastSeen(): { mapId: string; at: number } | null;
  /** Whether a map is being made or a question answered right now. */
  working(): boolean;
  /** Whether a tab is open on the map that asks this (an `Asking` id), and in view. */
  showing(ask: string): 'in view' | 'open' | null;
  close(): Promise<void>;
};

/** The built viewer: next to this file in the published package (`viewer/`), or the viewer workspace's `dist/` here. */
const DEFAULT_VIEWER = [new URL('../viewer/', import.meta.url), new URL('../../viewer/dist/', import.meta.url)]
  .map((u) => fileURLToPath(u))
  .find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ?? fileURLToPath(new URL('../../viewer/dist/', import.meta.url));
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.ico': 'image/x-icon', '.map': 'application/json',
};
const MAX_BODY = 1_000_000;
/** How long a tab counts as in view after it says so; the page says it every 5 s (viewer/src/api.ts). */
const IN_VIEW_FOR_MS = 12_000;

/** WebSocket close code that tells open tabs illuminate stopped on purpose, so they say so instead of reconnecting. */
export const STOPPED_CLOSE_CODE = 4000;

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

export async function startServer(o: ServerOptions): Promise<IlluminateServer> {
  const root = fs.realpathSync(o.root);
  const agent = o.agent ?? sdkAgent;
  const token = o.token ?? crypto.randomBytes(18).toString('base64url');
  const viewerDir = o.viewerDir ?? DEFAULT_VIEWER;
  const store = createStore(root);
  const jobs = new Map<string, JobState>();
  /** Stops each running job. */
  const stops = new Map<string, AbortController>();
  /** Work that ended before it was done, by map: what the page says about it, and how to try again. Memory only. */
  const failures = new Map<string, Failure & { again: () => void }>();
  const failureOf = (mapId: string): Failure | null => {
    const f = failures.get(mapId);
    return f ? { question: f.question, error: f.error, ...(f.answerId ? { answerId: f.answerId } : {}) } : null;
  };
  // Answers and where each fix stands are saved with the map. Only what Undo needs (the files as they were) stays in
  // memory, so after a restart an applied fix shows as applied, without Undo.
  const applied = new Map<string, { mapId: string; applied: AppliedFix; mapBefore: CodeMap }>();
  /** The proposal behind a fix that is still waiting for approval, or null. */
  const pending = (stored: StoredMap, fixId: string): FixProposal | null =>
    stored.fixes?.[fixId]?.status === 'proposed' ? (stored.answers ?? []).find((a) => a.fix?.id === fixId)?.fix ?? null : null;
  const withFix = (stored: StoredMap, fixId: string, state: SavedFix): Record<string, SavedFix> => ({ ...stored.fixes, [fixId]: state });
  /** Where each fix on a map stands (fixes not listed were rejected), so a reloaded page shows Approve or Undo. */
  type FixStatus = { status: 'proposed' | 'applied'; edgeId?: string | null; closed?: string[]; undoable?: boolean };
  const fixStates = (stored: StoredMap): Record<string, FixStatus> => {
    const out: Record<string, FixStatus> = {};
    for (const [id, f] of Object.entries(stored.fixes ?? {})) {
      if (f.status === 'proposed') out[id] = { status: 'proposed' };
      if (f.status === 'applied') out[id] = { status: 'applied', edgeId: f.edgeId ?? null, closed: f.closed ?? [], undoable: applied.get(id)?.mapId === stored.meta.id };
    }
    return out;
  };
  const clients = new Set<WebSocket>();
  /** The map each open tab is on, and when it last said it was in view (a tab put to sleep stops saying so). */
  const onPage = new Map<WebSocket, { map: string; inViewAt: number }>();
  let port = 0;
  const initialPage: PageAgent = o.page ?? { name: 'Claude', asks: 'page' };
  let page = initialPage;
  const busy = `${page.name} is still working on this map. Try again when it finishes.`;
  const selections = new Map<string, PageSelection>();
  let seen: { mapId: string; at: number } | null = null;
  const sawPage = (mapId: string) => {
    seen = { mapId, at: Date.now() };
  };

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
  const beginJob = (mapId: string, job: JobState, answerId?: string): AbortSignal => {
    const stop = new AbortController();
    jobs.set(mapId, job);
    stops.set(mapId, stop);
    failures.delete(mapId);
    broadcast({ type: 'job', mapId, job: job.kind, status: 'started', question: job.question, at: job.startedAt, ...(answerId ? { answerId } : {}) });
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
  /**
   * Which boxes and areas of a saved map open, and which insides are drawn or being drawn (a box or area no longer on
   * the map has none).
   */
  const insidesOf = (stored: StoredMap): Insides => {
    const id = stored.meta.id;
    const boxes = new Set(stored.map.nodes.map((n) => n.id));
    const areas = new Set(stored.map.areas.map((a) => a.id));
    const made: Record<string, string> = {};
    const areaMade: Record<string, string> = {};
    const grown: NonNullable<Insides['grown']> = [];
    for (const meta of store.list()) {
      if (meta.parent?.mapId !== id) continue;
      const near = (meta.parent.near ?? []).map((n) => n.id).filter((n) => boxes.has(n));
      if (!meta.parent.box && !meta.parent.area) grown.push({ id: meta.id, question: meta.question, ...(meta.parent.title ? { title: meta.parent.title } : {}), ...(near.length ? { near } : {}) });
      const box = meta.parent.box?.id;
      const area = meta.parent.area?.id;
      if (box && boxes.has(box) && !made[box]) made[box] = meta.id;
      if (area && areas.has(area) && !areaMade[area]) areaMade[area] = meta.id;
    }
    const making: Record<string, string> = {};
    const areaMaking: Record<string, string> = {};
    for (const [jobId, j] of jobs) {
      if (j.inside?.mapId !== id) continue;
      if (j.inside.box && boxes.has(j.inside.box)) making[j.inside.box] = jobId;
      if (j.inside.area && areas.has(j.inside.area)) areaMaking[j.inside.area] = jobId;
    }
    return { open: openable(stored.map, root, o.openable), made, making, areas: { open: openableAreas(stored.map, root, o.openable), made: areaMade, making: areaMaking }, variants: variantsOf(stored.map, root, o.openable), grown };
  };
  const tellInsides = (mapId: string) => {
    const stored = store.get(mapId);
    if (stored) broadcast({ type: 'insides', mapId, insides: insidesOf(stored) });
  };
  // The report last sent to pages for each map, so a re-check that finds nothing new sends nothing.
  const sent = new Map<string, string>();
  const publishMap = (stored: StoredMap) => {
    const report = check(stored.map, root);
    sent.set(stored.meta.id, JSON.stringify([stored.map, report]));
    broadcast({ type: 'map', mapId: stored.meta.id, meta: stored.meta, map: stored.map, report, insides: insidesOf(stored) });
    return report;
  };
  const publishUx = (stored: StoredMap) => {
    const report = publishMap(stored);
    ux.tell(stored.meta.id);
    return report;
  };
  const live = createLive({
    root, agent, model: o.model, agentName: () => page.name, store, publish: publishUx, tools: o.screenTools, ...o.live,
    tell: (mapId) => ux.tell(mapId),
    changing: () => ux.working() || [...jobs.values()].some((j) => j.kind === 'ask'),
    dropped(capture) {
      // Another map, or a change kept to compare with or undo, may still show it.
      const shown = fs.readdirSync(store.dir).some((f) => f.endsWith('.json') && fs.readFileSync(path.join(store.dir, f), 'utf8').includes(capture));
      if (!shown && !ux.uses(capture)) dropCapture(root, capture);
    },
  });
  const drawings = createDrawings({ root, agent, model: o.model, agentName: () => page.name, store, tell: (mapId) => ux.tell(mapId), every: o.live?.every });
  const ux = createUx({
    root, agent, model: o.model, edits: !!o.agentEdits, store, live, drawings, publish: publishMap,
    tell: (mapId, state) => broadcast({ type: 'ux', mapId, ux: state }),
    taken: (mapId) => jobs.has(mapId),
    begin(mapId, question, then) {
      const signal = beginJob(mapId, { kind: 'ask', question, progress: [], startedAt: Date.now() });
      const map = store.get(mapId)?.map;
      const asked = { tree: then?.tree ?? null, now: then ? () => treeNow(root, then) : undefined, prints: then && map ? fingerprints(map, root) : {} };
      const ticking = setInterval(() => noteWritten(mapId, asked), recheckEvery);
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
      broadcast({ type: 'job', mapId, job: 'ask', status: r.error ? 'failed' : 'done', question, ...(r.error ? { error: r.error } : {}), ux: { more: r.more } });
    },
    picture(mapId, session, again) {
      const stored = store.get(mapId);
      const what = stored && (pictures.wanted(stored) ?? (again.length ? 'drawn' : null));
      if (!what) return false;
      void pictures.run(mapId, session, what === 'real', again);
      return true;
    },
    errorText: (err, signal) => endedBy(err, signal),
    flows: () => flows(),
    start: (what) => startMap(what, null, undefined, null, undefined, true),
  });
  const uxTicks = new Map<string, ReturnType<typeof setInterval>>();
  const pictures = createPictures({
    root, agent, model: o.model, agentName: () => page.name, store, publish: (m) => (m.meta.ux ? publishUx(m) : publishMap(m)), tools: o.screenTools, live, drawings,
    tell(mapId, p) {
      broadcast({ type: 'pictures', mapId, pictures: p });
      ux.tell(mapId);
      armIdle();
    },
  });
  /**
   * Checks a map against the code as it is now and tells pages only if that changed the result: the code may have
   * changed since (the agent working on a question, the person editing, a commit). Code only, no model.
   */
  const recheck = (mapId: string): CheckReport | null => {
    const stored = store.get(mapId);
    if (!stored) return null;
    const report = check(stored.map, root);
    const now = JSON.stringify([stored.map, report]);
    if (sent.get(mapId) === now) return report;
    sent.set(mapId, now);
    broadcast({ type: 'map', mapId, meta: stored.meta, map: stored.map, report, insides: insidesOf(stored) });
    return report;
  };
  // While Claude works on a question it may change the code, so the map is re-checked every few seconds until it's done.
  const recheckEvery = o.recheckEvery ?? 3000;
  const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
  /** Why a job ended early. However an agent words being stopped, it is the person who did it. */
  const endedBy = (err: unknown, signal: AbortSignal) => (signal.aborted && !(err instanceof AgentStopped) ? YOU_STOPPED : errorText(err));

  /** Design pages being made: they aren't saved yet, but their page is another one. */
  const designs = new Set<string>();
  /** Every design page there is, the last one worked on first, by what it is called. */
  const flows = () => [
    ...[...jobs].filter(([id, j]) => j.kind === 'make' && designs.has(id) && !store.get(id)).map(([id, j]) => ({ id, title: j.question })),
    ...store.list().filter((m) => m.ux).map((m) => ({ id: m.id, title: m.title ?? m.question })),
  ];
  /** There is something to read here that an app could be made of, not only words and pictures. */
  const hasCode = () => listRepoFiles(root, DEFAULT_IGNORE).some((f) => !/^(\.|LICENSE)|\.(mdx?|txt|pdf|png|jpe?g|gif|svg|webp)$/i.test(f));
  function startMap(question: string, parent: MapMeta['parent'] = null, inside?: readonly string[], kind: MapKind | null = null, again?: string, design = false): string {
    const typed = question.trim();
    if (!typed) throw new HttpError(400, 'Ask a question to map.');
    // On a design page it can be a whole idea: the map keeps the start of it, the agent gets all of it.
    const q = design && typed.length > QUESTION_MAX ? `${typed.slice(0, QUESTION_MAX - 1)}…` : typed;
    if (typed.length > SAID_MAX) throw new HttpError(400, `That is ${typed.length} characters long. Say it in ${SAID_MAX} or fewer.`);
    // A map holds a question of up to QUESTION_MAX characters; a longer one would only fail once the map is drawn.
    if (q.length > QUESTION_MAX) throw new HttpError(400, `That question is ${q.length} characters long. Ask it in ${QUESTION_MAX} or fewer.`);
    const id = again ?? store.newId(q, new Set([...jobs.keys(), ...failures.keys()]));
    if (design) designs.add(id);
    const inOf = parent?.box ? { mapId: parent.mapId, box: parent.box.id } : parent?.area ? { mapId: parent.mapId, area: parent.area.id } : null;
    const signal = beginJob(id, { kind: 'make', question: q, progress: [], startedAt: Date.now(), ...(inOf ? { inside: inOf } : {}) });
    // The map it is the inside of hears that its box or area is being drawn, and again once it's drawn or failed (and
    // any map it grew out of, so its boxes or its edge link to it).
    const outer = inOf ? inOf.mapId : parent?.mapId ?? null;
    if (outer) tellInsides(outer);
    void (async () => {
      try {
        const r: Omit<MakeResult, 'report' | 'rounds'> = design && !hasCode() ? { map: emptyFlow(q), sessionId: null, cost: 0 } : await makeMap({ root, design, question: q, agent, model: o.model, agentName: page.name, onProgress: progress(id, 'make'), ...(design ? { inside: q === typed ? UX_SECTION : [...UX_SECTION, '', '## All of what they typed', typed] } : inside?.length ? { inside } : {}), kind: design ? 'journey' : kind, signal, realScreens: design || pictures.expected() });
        const now = new Date().toISOString();
        const stored: StoredMap = {
          meta: { id, question: q, createdAt: now, updatedAt: now, commit: headCommit(root), makerSession: r.sessionId, explainerSession: null, cost: r.cost, parent, ...(design ? { ux: true as const, ...(r.title ? { title: r.title } : {}) } : {}) },
          map: r.map,
        };
        store.save(stored);
        if (design) drawings.begin(id, store.list().filter((m) => m.ux && m.id !== id).map((m) => m.id));
        endJob(id);
        if (design) publishUx(stored);
        else publishMap(stored);
        // Started before the map is said to be done, so an agent waiting for what comes next gets this and not "done".
        const picturing = pictures.allowed(stored);
        // On a design page what they typed is the first thing said there when it asks for more than to see it, or when
        // there is nothing of it in the app to see.
        const says = design && (r.asks || q !== typed || !r.map.nodes.length);
        const say = () => {
          if (!says || closing) return;
          try { ux.message(id, { said: typed }); } catch { /* the page is there; they can say it again */ }
        };
        if (picturing) void pictures.run(id, r.sessionId, !design).then(say);
        broadcast({ type: 'job', mapId: id, job: 'make', status: 'done', question: q, ...(picturing ? { picturing } : {}), ...(design ? { ux: { more: !!says } } : {}) });
        if (!picturing) say();
        if (!picturing) broadcast({ type: 'pictures', mapId: id, pictures: pictures.of(stored) });
        if (outer) tellInsides(outer);
      } catch (err) {
        endJob(id);
        const error = endedBy(err, signal);
        failures.set(id, { question: q, error, again: () => void startMap(typed, parent, inside, kind, id, design) });
        broadcast({ type: 'job', mapId: id, job: 'make', status: 'failed', question: q, error });
        if (outer) tellInsides(outer);
      }
    })();
    return id;
  }

  function startAsk(mapId: string, question: string, selection: Selection, opts: { wordsOnly?: boolean; fromChat?: boolean; expand?: 'kinds' } = {}) {
    const stored = store.get(mapId);
    if (!stored) throw new HttpError(404, 'No such map.');
    if (jobs.has(mapId)) throw new HttpError(409, busy);
    const q = question.trim();
    if (!q) throw new HttpError(400, 'Ask a question.');
    // Where things stand now, and the commit the code is at, so if this question changes code this map (or a map linked
    // to it) shows, the map can be updated to a map of that change (built.ts).
    const tree = treeState(root, isSecretPath);
    const asked: Asked = {
      mapId, question: q, fromChat: opts.fromChat, tree,
      pendingHere: check(stored.map, root).summary.proposals.pending,
      family: familyOf(mapId, store.list()),
      commit: tree ? resolveCommit(root, 'HEAD') : null,
      prints: tree && o.agentEdits ? fingerprints(stored.map, root) : {},
    };
    runAsked(asked, () => startAsk(mapId, q, selection, opts), async (signal) => {
      // The conversation so far (the last few turns), so a follow-up can lean on what was just said.
      const earlier = (stored.answers ?? [])
        .map((a) => ({ question: [a.question, ...(a.said ?? [])].join(' / '), concept: a.concept || (a.offer ? `(A different part of the app: offered a map for "${a.offer.question}".)` : '') }))
        .filter((a) => a.concept)
        .slice(-6);
      const otherMaps = store.list().filter((m) => m.id !== mapId).slice(0, 30).map((m) => ({ id: m.id, question: m.question }));
      const r = await answer({
        root, map: stored.map, selection, question: q, agent, session: stored.meta.explainerSession, model: o.model, signal, said: takeSaid(mapId),
        earlier, otherMaps, wordsOnly: opts.wordsOnly, edits: !!o.agentEdits, ...(opts.expand ? { expand: opts.expand } : {}), onProgress: progress(mapId, 'ask'), ...(o.openable ? { openable: o.openable } : {}),
      });
      const said = heard(mapId);
      if (said.length) r.answer.said = said;
      // A saved map Claude says covers it is offered only while it is still current (fresh.ts); otherwise the
      // suggestion is a new map, which it already describes.
      const covers = r.answer.offer?.existing;
      if (covers) {
        const saved = store.get(covers.id);
        if (!saved || !stillCurrent(root, saved)) r.answer.offer = { ...r.answer.offer!, existing: null };
      }
      const latest = store.get(mapId) ?? stored;
      const next: StoredMap = {
        ...latest,
        meta: { ...latest.meta, explainerSession: r.sessionId, cost: latest.meta.cost + r.answer.cost, updatedAt: new Date().toISOString() },
        map: drewOnMap(r.answer) ? keepScreens(stored.map, latest.map, r.map) : latest.map,
        answers: [...(latest.answers ?? []), r.answer],
        fixes: r.answer.fix ? withFix(latest, r.answer.fix.id, { status: 'proposed' }) : latest.fixes,
      };
      store.save(next);
      if (drewOnMap(r.answer)) publishMap(next);
      else recheck(mapId);
      broadcast({ type: 'answer', mapId, answer: r.answer });
      // They asked for a change: the reply is the acknowledgement. Now the agent makes it and reports what it changed,
      // while the job stays open, so the page keeps re-checking and showing what is being written.
      const session = r.answer.changesCode ? await makeChange(asked, r.answer, r.answeredIn, signal) : r.answeredIn;
      return { answerId: r.answer.id, session };
    });
  }

  /**
   * A question on a map being worked on, from its start (or from where its change left off, `again`) to its end: the
   * map keeps up with the code meanwhile, and afterwards with what was built. `again` starts it over if it ends early.
   */
  function runAsked(a: Asked, again: () => void, work: (signal: AbortSignal) => Promise<{ answerId: string; session: string | null }>, carryingOn?: string) {
    const { mapId } = a;
    const signal = beginJob(mapId, { kind: 'ask', question: a.question, progress: [], startedAt: Date.now() }, carryingOn);
    const ticking = setInterval(() => { recheck(mapId); noteWritten(mapId, a); }, recheckEvery);
    ticking.unref?.();
    void (async () => {
      try {
        const { answerId, session } = await work(signal);
        clearInterval(ticking);
        const written = noteWritten(mapId, a);
        recheck(mapId);
        // Code was written that this map shows (or it built this map's plan): the agent updates the map to the change,
        // if it matters here. Then the map is free, and each linked map showing code it changed catches up in turn.
        let s = session;
        const here = store.get(mapId);
        if (a.commit && written.length && here && (a.pendingHere || showsWritten(here.map, written))) s = await updateBuilt(mapId, { answerId }, written, a.commit, s, signal);
        // Said too late for this work (or to an agent that can't be told in the middle of it): it is the next question.
        const left = (jobs.get(mapId)?.said ?? []).filter((x) => !x.passed).map((x) => x.text);
        endJob(mapId);
        broadcast({ type: 'job', mapId, job: 'ask', status: 'done', question: a.question, fromChat: a.fromChat });
        if (left.length && !signal.aborted) startAsk(mapId, left.join('\n'), {});
        if (a.commit && written.length && !signal.aborted) void catchUp({ mapId, question: store.get(mapId)?.map.question ?? a.question }, a.family, written, a.commit, s);
      } catch (err) {
        clearInterval(ticking);
        const half = err instanceof HalfBuilt ? err : null;
        const error = endedBy(half ? half.cause : err, signal);
        endJob(mapId);
        failures.set(mapId, { question: a.question, error, ...(half ? { answerId: half.answerId } : {}), again: half ? half.again : again });
        recheck(mapId);
        broadcast({ type: 'job', mapId, job: 'ask', status: 'failed', question: a.question, error, ...(half ? { answerId: half.answerId } : {}) });
      }
    })();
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

  /** The person said something while the agent works on this map: it hears it after the step it is on. */
  function tell(mapId: string, said: string, selection: Selection) {
    const job = jobs.get(mapId);
    const map = store.get(mapId)?.map;
    if (!map || job?.kind !== 'ask' || job.stopping) return startAsk(mapId, said, selection);
    const q = said.trim();
    if (!q) throw new HttpError(400, 'Say something first.');
    if (q.length > 4000) throw new HttpError(400, 'That is too long. Say it in 4,000 characters or fewer.');
    const about = selectedNames(map, selection);
    updateJob(mapId, { said: [...(job.said ?? []), { text: about.length ? `About ${about.map((n) => `"${n}"`).join(', ')}: ${q}` : q, passed: false }] });
  }

  /** Tells pages what the agent is doing to the code, when that changed. */
  function setBuilding(mapId: string, change: Partial<Building>) {
    const job = jobs.get(mapId);
    if (!job) return;
    const building: Building = { files: [], ...job.building, ...change };
    if (JSON.stringify(job.building) === JSON.stringify(building)) return;
    job.building = building;
    broadcast({ type: 'building', mapId, building });
  }
  /**
   * The files written since the question was asked (`tree`, null outside git), and of the boxes citing them, those whose
   * own code differs from when it was asked (`prints`); pages hear once there are some.
   */
  function noteWritten(mapId: string, a: Pick<Asked, 'tree' | 'prints'> & { now?: () => TreeState | null }): string[] {
    const now = a.tree && (a.now ? a.now() : treeState(root, isSecretPath));
    const files = now ? writtenBetween(a.tree!, now) : [];
    if (!files.length) return files;
    const map = store.get(mapId)?.map;
    const written = new Set(files);
    const citing = new Set((map?.nodes ?? []).filter((n) => (n.symbol && written.has(n.symbol.slice(0, n.symbol.indexOf('#')))) || n.evidence.some((e) => written.has(e.file))).map((n) => n.id));
    setBuilding(mapId, { files, boxes: map && citing.size ? changedBoxes(map, root, a.prints, citing) : [] });
    return files;
  }

  /**
   * After the acknowledgement of a change they asked for: the agent makes it, then reports what it changed, which is
   * added to the same turn of the conversation (`changed` on the answer). Returns the session that made it.
   */
  async function makeChange(asked: Asked, ack: Answer, session: string | null, signal: AbortSignal, carryingOn = false): Promise<string | null> {
    const { mapId, question } = asked;
    setBuilding(mapId, { acknowledged: true });
    progress(mapId, 'ask')({ kind: 'status', text: carryingOn ? 'Carrying on with the change' : 'Making the change' });
    const started = Date.now();
    let changed: NonNullable<Answer['changed']>;
    let made = session;
    let stopped: unknown = null;
    try {
      const res = await agent({ prompt: changePrompt(question, ack.concept, { said: ack.said, carryingOn }), label: `Making the change asked for on the map: "${question}"`, schema: CHANGE_REPORT_SCHEMA, cwd: root, resume: session, model: o.model, edits: true, onProgress: progress(mapId, 'ask'), said: takeSaid(mapId), signal });
      const raw = RawChangeReport.safeParse(res.output);
      if (!raw.success) throw new Error(`the report on the change couldn't be read: ${raw.error.issues.slice(0, 3).map((i) => i.message).join('; ')}`);
      const notes = raw.data.notes?.length ? checkNotes(root, raw.data.notes).notes : [];
      changed = { concept: raw.data.concept, ...(notes.length ? { notes } : {}), ms: Date.now() - started };
      made = res.sessionId;
    } catch (err) {
      if (err instanceof AgentStopped || signal.aborted) stopped = err;
      const kept = stopped && noteWritten(mapId, asked).length ? ' What was already changed is still in your code.' : '';
      changed = { concept: stopped ? `${endedBy(err, signal)}${kept}` : `The change wasn't finished: ${errorText(err)}`, ms: Date.now() - started, failed: true };
    }
    const latest = store.get(mapId);
    const said = [...(ack.said ?? []), ...heard(mapId).filter((t) => !ack.said?.includes(t))];
    const updated: Answer = { ...ack, ...(said.length ? { said } : {}), changed };
    if (latest) store.save({ ...latest, answers: (latest.answers ?? []).map((a) => (a.id === ack.id ? updated : a)) });
    broadcast({ type: 'answerUpdate', mapId, answer: updated });
    // Trying again carries on with the change, not with the question: it was already answered.
    if (stopped) {
      const carryOn = (): void => runAsked(asked, carryOn, async (s) => ({ answerId: ack.id, session: await makeChange(asked, updated, session, s, true) }), ack.id);
      throw new HalfBuilt(ack.id, carryOn, stopped);
    }
    return made;
  }

  /**
   * After a build, in the job on that map: `mark` is the answer here it was built in, or for a linked map, the map whose
   * question built it. Returns the session to continue with.
   */
  async function updateBuilt(mapId: string, mark: { answerId: string } | { from: { mapId: string; question: string } }, written: string[], since: string, session: string | null, signal: AbortSignal): Promise<string | null> {
    const stored = store.get(mapId);
    if (!stored) return session;
    const say = progress(mapId, 'ask');
    setBuilding(mapId, { updating: true });
    say({ kind: 'status', text: 'from' in mark ? `Checking if the change made on "${mark.from.question}" affects this map` : 'Checking if the change affects this map' });
    try {
      const u = await updateToBuilt({ root, map: stored.map, written, since, agent, session, model: o.model, onProgress: say, signal, ...('from' in mark ? { askedOn: mark.from.question } : {}) });
      if (!u) {
        say({ kind: 'status', text: 'The map couldn\'t be updated, so it stays as it was' });
        return session;
      }
      if ('nothingBuilt' in u) {
        const latest = store.get(mapId);
        if (latest && u.cost) store.save({ ...latest, meta: { ...latest.meta, cost: latest.meta.cost + u.cost } });
        say({ kind: 'status', text: 'The change doesn\'t affect this map, so it stays as it was' });
        return u.sessionId ?? session;
      }
      const latest = store.get(mapId) ?? stored;
      // What built it is marked, so the page shows Before / After, what the conversation did last: the answer here, or
      // on a related map, that the build came after this map's answers so far.
      const now = new Date().toISOString();
      const answerId = 'answerId' in mark ? mark.answerId : null;
      const answers = (latest.answers ?? []).map((a) => (a.id === answerId ? { ...a, built: true as const } : a));
      const builtFrom = 'from' in mark ? { builtFrom: { ...mark.from, afterAnswers: answers.length, at: now } } : {};
      const next: StoredMap = { ...latest, map: keepScreens(stored.map, latest.map, u.map), answers, meta: { ...latest.meta, ...builtFrom, cost: latest.meta.cost + u.cost, updatedAt: now } };
      store.save(next);
      const marked = answers.find((a) => a.id === answerId);
      if (marked) broadcast({ type: 'answerUpdate', mapId, answer: marked });
      publishMap(next);
      say({ kind: 'status', text: `Updated: ${u.report.summary.confirmed} of ${u.report.summary.claims} claims confirmed` });
      return u.sessionId ?? session;
    } catch (err) {
      say({ kind: 'status', text: `The map couldn't be updated (${errorText(err)}), so it stays as it was` });
      return session;
    }
  }

  /**
   * After a build on one map, each map linked to it that shows code the build wrote catches up, one at a time, each as a
   * job of its own on that map (its page shows it, with Stop), so the map asked on is free meanwhile. The agent is one
   * session: a question asked meanwhile waits its turn, and says so (bridge.ts).
   */
  async function catchUp(from: { mapId: string; question: string }, family: readonly string[], written: string[], since: string, session: string | null) {
    let s = session;
    for (const id of family) {
      const other = store.get(id);
      if (!other || jobs.has(id) || !showsWritten(other.map, written)) continue;
      const question = `Catching up with the change made on "${from.question}"`;
      const signal = beginJob(id, { kind: 'ask', question, progress: [], startedAt: Date.now() });
      setBuilding(id, { updating: true });
      s = await updateBuilt(id, { from }, written, since, s, signal);
      const left = (jobs.get(id)?.said ?? []).map((x) => x.text);
      endJob(id);
      broadcast({ type: 'job', mapId: id, job: 'ask', status: 'done', question });
      if (left.length && !signal.aborted) startAsk(id, left.join('\n'), {});
    }
  }

  function askFromChat(question: string, named?: string | null) {
    const mapId = named ?? seen?.mapId ?? null;
    const stored = mapId ? store.get(mapId) : null;
    if (!mapId || !stored) throw new HttpError(404, named ? `There is no map "${named}" in this repo.` : 'No illuminate map has been open in the browser yet.');
    const got = selections.get(mapId);
    const selection = got?.selection ?? {};
    const map = stored.map;
    const name = (id: string): string => {
      const node = map.nodes.find((n) => n.id === id);
      if (node) return node.name;
      const edge = map.edges.find((e) => e.id === id);
      if (edge) return `${name(edge.from)} → ${name(edge.to)}`;
      return map.absences.find((a) => a.id === id)?.claim ?? id;
    };
    const picked = [...(selection.nodes ?? []), ...(selection.edges ?? []), ...(selection.absences ?? [])];
    // Like the page's own box: a walkthrough stop on screen, with nothing picked, is what the question is about.
    const q = got?.step && !picked.length && question.trim() ? askAboutStep(got.step, question.trim()) : question;
    startAsk(mapId, q, selection, { fromChat: true });
    return { mapId, question: q.trim(), selected: picked.map(name) };
  }

  /**
   * Their answer to "this looks like a different part of the app": `map` starts a new map for the question (linked back
   * to this one), `words` answers it from the code without drawing anything here.
   */
  function takeOffer(mapId: string, answerId: string, choice: 'map' | 'words' | null): { id?: string; ok: true } {
    if (!choice) throw new HttpError(400, 'Choose a new map or an answer in words.');
    const stored = store.get(mapId);
    const a = stored?.answers?.find((x) => x.id === answerId);
    if (!stored || !a?.offer || a.offer.status !== 'pending') throw new HttpError(404, 'No such question waiting for a choice.');
    if (choice === 'words' && jobs.has(mapId)) throw new HttpError(409, busy);
    const near = (a.offer.near ?? []).flatMap((id) => {
      const n = stored.map.nodes.find((x) => x.id === id);
      return n ? [{ id, name: n.name }] : [];
    });
    const newId = choice === 'map' ? startMap(a.offer.question, { mapId, question: stored.map.question, ...(near.length ? { near, ...(a.offer.title ? { title: a.offer.title } : {}) } : {}) }, undefined, a.kind ?? null) : null;
    const updated: Answer = { ...a, offer: { ...a.offer, status: choice === 'map' ? 'mapped' : 'answered', mapId: newId } };
    store.save({ ...stored, answers: (stored.answers ?? []).map((x) => (x.id === answerId ? updated : x)) });
    broadcast({ type: 'answerUpdate', mapId, answer: updated });
    if (choice === 'words') startAsk(mapId, a.question, {}, { wordsOnly: true });
    return newId ? { id: newId, ok: true } : { ok: true };
  }

  function approveFix(mapId: string, fixId: string) {
    const stored = store.get(mapId);
    const proposal = stored && pending(stored, fixId);
    if (!stored || !proposal) throw new HttpError(404, 'No such fix waiting for approval.');
    if (jobs.has(mapId)) throw new HttpError(409, busy);
    const r = applyFix(root, proposal);
    if (!r.ok) {
      broadcast({ type: 'fix', mapId, fixId, status: 'failed', problems: r.problems });
      throw new HttpError(409, 'The fix could not be applied.', { problems: r.problems });
    }
    const c = connectAfterFix(root, stored.map, proposal);
    applied.set(fixId, { mapId, applied: r.applied, mapBefore: stored.map });
    const next: StoredMap = {
      ...stored,
      meta: { ...stored.meta, updatedAt: new Date().toISOString() },
      map: c.map,
      fixes: withFix(stored, fixId, { status: 'applied', edgeId: c.edgeId, closed: c.closed }),
    };
    store.save(next);
    const report = publishMap(next);
    broadcast({ type: 'fix', mapId, fixId, status: 'applied', edgeId: c.edgeId, closed: c.closed });
    return { edgeId: c.edgeId, closed: c.closed, files: r.applied.written.map((w) => w.file), summary: report.summary };
  }

  function undo(mapId: string, fixId: string) {
    const a = applied.get(fixId);
    if (!a || a.mapId !== mapId) throw new HttpError(404, 'No applied fix to undo.');
    const r = undoFix(root, a.applied);
    if (!r.ok) throw new HttpError(409, 'The fix could not be undone.', { problems: r.problems });
    applied.delete(fixId);
    const stored = store.get(mapId);
    if (stored) {
      const next: StoredMap = {
        ...stored,
        meta: { ...stored.meta, updatedAt: new Date().toISOString() },
        map: keepScreens(a.mapBefore, stored.map, a.mapBefore),
        fixes: withFix(stored, fixId, { status: 'proposed' }),
      };
      store.save(next);
      publishMap(next);
    }
    broadcast({ type: 'fix', mapId, fixId, status: 'undone' });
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
  const readBody = (req: http.IncomingMessage) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BODY) reject(new HttpError(413, 'Request too large.'));
        else chunks.push(c);
      });
      req.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
        } catch {
          reject(new HttpError(400, 'Request body must be JSON.'));
        }
      });
      req.on('error', reject);
    });
  const asSelection = (v: unknown): Selection => {
    const s = (v ?? {}) as Record<string, unknown>;
    const ids = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string').slice(0, 30) : []);
    return { nodes: ids(s.nodes), edges: ids(s.edges), absences: ids(s.absences), areas: ids(s.areas) };
  };
  /** A kind of map named in a request body, or null. */
  const asKind = (v: unknown): MapKind | null => (MAP_KINDS as readonly unknown[]).includes(v) ? (v as MapKind) : null;

  async function api(req: http.IncomingMessage, res: http.ServerResponse, url: URL) {
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
    const m = req.method ?? 'GET';
    if (parts[0] === 'stop' && parts.length === 1 && m === 'POST') {
      if (jobs.size || ux.busy()) throw new HttpError(409, `${page.name} is still working on a map. Stop illuminate once it finishes, so the map gets saved.`);
      res.on('finish', () => void stopSelf('requested'));
      return json(res, 200, { ok: true });
    }
    if (parts[0] === 'screens' && parts.length === 2 && m === 'GET') {
      const id = (parts[1] ?? '').replace(/\.(png|json)$/, '');
      const got = readCapture(root, id);
      if (!got.ok) throw new HttpError(404, 'No such capture.');
      if (parts[1]!.endsWith('.json')) return json(res, 200, { id, width: got.capture.width, height: got.capture.height, title: got.capture.title, elements: got.capture.elements });
      return sendFile(res, capturePaths(root, id).image, 'image/png');
    }
    if (parts[0] === 'repo-image' && parts.length === 1 && m === 'GET') {
      const img = repoImage(root, url.searchParams.get('file') ?? '');
      if (!img.ok) throw new HttpError(404, 'No such image.');
      return sendFile(res, img.path, img.type);
    }
    // A drawing of one of the app's screens (drawings.ts), as a document for a frame. It was written by the agent, so it
    // is served with rules under which nothing in it can run, or reach anything but this repo's pictures and fonts.
    if (parts[0] === 'drawings' && parts.length === 2 && m === 'GET') {
      const doc = drawings.page(parts[1] ?? '', token);
      if (!doc) throw new HttpError(404, 'No such drawing.');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'self'; form-action 'none'; base-uri 'none'; sandbox allow-same-origin" });
      return void res.end(doc);
    }
    if (parts[0] === 'repo-asset' && parts.length === 1 && m === 'GET') {
      const file = url.searchParams.get('file') ?? '';
      const image = repoImage(root, file);
      const asset = image.ok ? image : repoFont(root, file);
      if (!asset.ok) throw new HttpError(404, 'No such picture or font.');
      return sendFile(res, asset.path, asset.type);
    }
    if (parts[0] !== 'maps') throw new HttpError(404, 'Not found.');
    const mapId = parts[1];
    if (!mapId) {
      if (m === 'GET') {
        const active = [...jobs].filter(([, j]) => j.kind === 'make').map(([id, j]) => ({ id, question: j.question, ...(designs.has(id) ? { ux: true } : {}) }));
        return json(res, 200, { repo: path.basename(root), maps: store.list(), making: active, agent: page });
      }
      if (m === 'POST') {
        const body = await readBody(req);
        const from = typeof body.parent === 'string' && /^[a-z0-9-]{1,80}$/.test(body.parent) ? store.get(body.parent) : null;
        if (body.ux === true) return json(res, 202, { id: startMap(String(body.question ?? ''), null, undefined, null, undefined, true) });
        return json(res, 202, { id: startMap(String(body.question ?? ''), from ? { mapId: from.meta.id, question: from.map.question } : null) });
      }
    }
    if (mapId && !/^[a-z0-9-]{1,80}$/.test(mapId)) throw new HttpError(404, 'No such map.');
    if (mapId && parts.length === 2 && m === 'GET') {
      const stored = store.get(mapId);
      const job = jobs.get(mapId) ?? null;
      if (!stored) {
        // The page also learns who asks here while the map is still being made, or it shows the wrong question box.
        if (job || failures.has(mapId)) return json(res, 200, { meta: null, map: null, report: null, job, failure: failureOf(mapId), answers: [], agent: page });
        throw new HttpError(404, 'No such map.');
      }
      const report = check(stored.map, root);
      sent.set(mapId, JSON.stringify([stored.map, report]));
      return json(res, 200, { ...stored, report, insides: insidesOf(stored), pictures: pictures.of(stored), ...(stored.meta.ux ? { ux: ux.state(stored) } : {}), job, failure: job ? null : failureOf(mapId), answers: stored.answers ?? [], fixes: fixStates(stored), agent: page });
    }
    // Go inside a box or an area: the map of its inside, made now unless it's drawn or being drawn already (then it is
    // that one, whatever was asked). Only what the code finds has enough inside it opens (`openable` in core). The
    // question is theirs when they typed one, else written from the box; the kind of map is theirs to choose.
    if (mapId && parts[2] === 'inside' && parts.length === 3 && m === 'POST') {
      const stored = store.get(mapId);
      if (!stored) throw new HttpError(404, 'No such map.');
      const body = await readBody(req);
      const asked = typeof body.question === 'string' ? body.question.trim() : '';
      const kind = asKind(body.kind);
      const insides = insidesOf(stored);
      if (typeof body.area === 'string' && body.area) {
        const area = stored.map.areas.find((a) => a.id === body.area);
        if (!area) throw new HttpError(400, 'There is no such area on this map.');
        const set = insides.areas!;
        if (set.made[area.id]) return json(res, 200, { id: set.made[area.id] });
        if (set.making[area.id]) return json(res, 202, { id: set.making[area.id] });
        const open = set.open[area.id];
        if (!open) throw new HttpError(400, `There isn't enough in "${area.label}" to draw a map of it.`);
        const parent = { mapId, question: stored.map.question, area: { id: area.id, name: area.label } };
        return json(res, 202, { id: startMap(asked || areaInsideQuestion(stored.map, area.id), parent, areaInsideSection(stored.map, area.id, open.functions), kind) });
      }
      const box = String(body.box ?? '');
      const node = stored.map.nodes.find((n) => n.id === box);
      if (!node) throw new HttpError(400, 'There is no such box on this map.');
      if (insides.made[box]) return json(res, 200, { id: insides.made[box] });
      if (insides.making[box]) return json(res, 202, { id: insides.making[box] });
      const open = insides.open[box];
      if (!open) throw new HttpError(400, `There isn't enough inside "${node.name}" to draw a map of it.`);
      const parent = { mapId, question: stored.map.question, box: { id: box, name: node.name } };
      return json(res, 202, { id: startMap(asked || insideQuestion(stored.map, box), parent, insideSection(stored.map, box, open.functions), kind) });
    }
    // The code behind a box or arrow, or behind the notes on an answer: read and checked now, never stored.
    if (mapId && parts[2] === 'code' && parts.length === 3 && m === 'GET') {
      const stored = store.get(mapId);
      const view = stored && codeOf(stored.map, root, url.searchParams.get('item') ?? '', url.searchParams.get('when') === 'before' ? 'before' : 'now');
      if (!view) throw new HttpError(404, 'No code to show for that.');
      return json(res, 200, { ...view, root: root });
    }
    if (mapId && parts[2] === 'answers' && parts[3] && parts[4] === 'code' && m === 'GET') {
      // `of=changed`: the lines the report on a change points at, rather than the answer's own.
      const a = store.get(mapId)?.answers?.find((x) => x.id === parts[3]);
      const notes = url.searchParams.get('of') === 'changed' ? a?.changed?.notes : a?.notes;
      if (!notes?.length) throw new HttpError(404, 'No code to show for that.');
      return json(res, 200, { ...codeForNotes(root, notes), root: root });
    }
    if (mapId && parts[2] === 'answers' && parts[3] && parts[4] === 'offer' && m === 'POST') {
      const body = await readBody(req);
      return json(res, 200, takeOffer(mapId, parts[3], body.choice === 'map' ? 'map' : body.choice === 'words' ? 'words' : null));
    }
    // What is selected on a map's page, so a question asked in the agent's chat is about it. Memory only.
    if (mapId && parts[2] === 'selection' && parts.length === 3 && m === 'PUT') {
      if (!store.get(mapId)) throw new HttpError(404, 'No such map.');
      const body = await readBody(req);
      const step = typeof body.step === 'string' && body.step.trim() ? body.step.trim().slice(0, 200) : null;
      selections.set(mapId, { selection: asSelection(body.selection), step, at: Date.now() });
      sawPage(mapId);
      return json(res, 200, { ok: true });
    }
    if (mapId && parts[2] === 'ask' && m === 'POST') {
      const body = await readBody(req);
      startAsk(mapId, String(body.question ?? ''), asSelection(body.selection), body.expand === 'kinds' ? { expand: 'kinds' } : {});
      return json(res, 202, { ok: true });
    }
    // While the agent works: say something more about it, stop it, or (once it ended early) do it again.
    if (mapId && parts[2] === 'say' && parts.length === 3 && m === 'POST') {
      const body = await readBody(req);
      tell(mapId, String(body.text ?? ''), asSelection(body.selection));
      return json(res, 202, { ok: true });
    }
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
      // `null` leaves it to the agent's own prompt, where the agent holds that back for the map.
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
      // Real screens on this map's boxes, or wireframes: their answer is kept for the project, and work starts on this map.
    if (mapId && parts[2] === 'pictures' && parts.length === 3 && m === 'POST') {
      const stored = store.get(mapId);
      if (!stored) throw new HttpError(404, 'No such map.');
      const body = await readBody(req);
      if (body.dismiss === true) {
        pictures.put(mapId);
        return json(res, 200, { ok: true });
      }
      if (typeof body.real !== 'boolean') throw new HttpError(400, 'Choose real screens or sketches.');
      if (stored.meta.ux && !body.real) {
        if (pictures.of(stored)?.state === 'working') throw new HttpError(409, 'The screens are already being drawn.');
        pictures.drawAgain(stored);
        return json(res, 202, { ok: true });
      }
      const at = pictures.of(stored)?.state;
      if (at !== 'offered' && at !== 'available' && !(at === 'failed' && stored.meta.ux)) throw new HttpError(409, at === 'working' ? 'The screens are already on their way.' : 'There are no screens to picture on this map.');
      pictures.choose(stored, body.real);
      return json(res, 202, { ok: true });
    }
    // A design page (ux.ts): say something about it, change the flow by hand, undo what was built.
    if (mapId && parts[2] === 'ux' && parts.length === 4 && m === 'POST') {
      const body = await readBody(req);
      const text = (v: unknown) => (typeof v === 'string' ? v : '');
      const what: Record<string, () => void> = {
        message: () => ux.message(mapId, body),
        take: () => ux.take(mapId, text(body.edit), text(body.name), text(body.flow)),
        undo: () => ux.undo(mapId, text(body.edit)),
        drop: () => ux.drop(mapId, text(body.edit)),
        flow: () => ux.flow(mapId, body),
        describe: () => ux.describe(mapId, body),
        discard: () => ux.discard(mapId, text(body.flow)),
        focus: () => live.focus(mapId, text(body.box) || null),
      };
      const run = what[parts[3] ?? ''];
      if (!run) throw new HttpError(404, 'Not found.');
      run();
      return json(res, 202, { ok: true });
    }
    if (mapId && parts[2] === 'recheck' && m === 'POST') {
      // The page that asked gets the result whatever was sent before (another tab may have seen it first); the other
      // pages hear only if it changed.
      const report = recheck(mapId);
      const stored = store.get(mapId);
      if (!stored || !report) throw new HttpError(404, 'No such map.');
      return json(res, 200, { meta: stored.meta, map: stored.map, report, insides: insidesOf(stored) });
    }
    if (mapId && parts[2] === 'fixes' && parts[3] && m === 'POST') {
      const fixId = parts[3];
      if (parts[4] === 'approve') return json(res, 200, approveFix(mapId, fixId));
      if (parts[4] === 'undo') { undo(mapId, fixId); return json(res, 200, { ok: true }); }
      if (parts[4] === 'reject') {
        const stored = store.get(mapId);
        if (!stored || !pending(stored, fixId)) throw new HttpError(404, 'No such fix waiting for approval.');
        store.save({ ...stored, fixes: withFix(stored, fixId, { status: 'rejected' }) });
        broadcast({ type: 'fix', mapId, fixId, status: 'rejected' });
        return json(res, 200, { ok: true });
      }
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
      return res.end('<!doctype html><meta charset="utf-8"><title>illuminate</title><p style="font:16px system-ui;margin:40px">The viewer isn\'t built yet. Run <code>npm run build</code> in the illuminate repo, then reload.</p>');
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
          const picture = req.method === 'GET' && /^\/api\/(screens|repo-image|repo-asset|drawings)(\/|$)/.test(url.pathname) && tokenOk(url.searchParams.get('t'));
          if (!picture && !tokenOk(req.headers['x-illuminate-token'])) throw new HttpError(401, 'Missing or wrong token. Open illuminate from the link it printed.');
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
    // A map's page names its map when it connects, so the agent's chat knows which map is open.
    const onMap = url.searchParams.get('m');
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (closing) return ws.close(STOPPED_CLOSE_CODE, 'illuminate stopped');
      if (onMap && /^[a-z0-9-]{1,80}$/.test(onMap) && store.get(onMap)) sawPage(onMap);
      clients.add(ws);
      // A design page's screens are kept up to date while it is open.
      const design = onMap && /^[a-z0-9-]{1,80}$/.test(onMap) && url.searchParams.get('ux') === '1' ? onMap : null;
      if (design) {
        live.open(design);
        drawings.open(design);
      }
      if (onMap) {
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
        if (design) {
          live.leave(design);
          drawings.leave(design);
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

  /** Tell open tabs illuminate stopped (they show that instead of reconnecting), then shut down. Safe to call twice. */
  const close = () =>
    (closing ??= (async () => {
      if (idleTimer) clearTimeout(idleTimer);
      // The app being pictured stops with illuminate.
      pictures.stop();
      live.stop();
      drawings.stop();
      const goodbyes = [...clients].map((ws) => new Promise<void>((r) => {
        ws.once('close', () => r());
        ws.close(STOPPED_CLOSE_CODE, 'illuminate stopped');
      }));
      await Promise.race([Promise.all(goodbyes), new Promise((r) => setTimeout(r, 500))]);
      for (const ws of clients) ws.terminate();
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
    pageUrl: (mapId?: string) => `${url}/${mapId ? `${designs.has(mapId) || store.get(mapId)?.meta.ux ? 'ux' : 'm'}/${mapId}` : ''}?t=${token}`,
    setPageAgent(agent) {
      page = agent;
      broadcast({ type: 'agent', agent });
    },
    startMap: (question: string, how = {}) => {
      if (how.ux) return startMap(question, null, undefined, null, undefined, true);
      // From the agent's chat: a map for a suggestion still waiting under an answer (Codex asks the person in the chat,
      // then starts it) is that suggestion taken up, so it is linked back like one taken on the page.
      const q = question.trim().toLowerCase();
      for (const meta of store.list()) {
        const a = [...(store.get(meta.id)?.answers ?? [])].reverse().find((x) => x.offer?.status === 'pending' && x.offer.question.trim().toLowerCase() === q);
        if (a) return takeOffer(meta.id, a.id, 'map').id!;
      }
      return startMap(question);
    },
    askFromChat,
    lastSeen: () => seen,
    showing(ask) {
      const pages = [...onPage.values()].filter((p) => jobs.get(p.map)?.asking?.some((a) => a.id === ask));
      return pages.some((p) => Date.now() - p.inViewAt < IN_VIEW_FOR_MS) ? 'in view' : pages.length ? 'open' : null;
    },
    working: () => jobs.size > 0 || ux.busy(),
    close,
  };
}
