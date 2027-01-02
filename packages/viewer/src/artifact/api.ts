// What api.ts is where there is a server: here the artifact's database and its comments. What they say is kept in the
// database and sent to the Claude Code session that made the page as a comment; what comes of it is written to the
// database there, and shows here as it arrives.
import runtime from 'virtual:frame';
import { valuesOf, type Values } from '@evoke/core';
import { aboutText, saidWith, type Attached } from '../../../server/src/about';
import { edited, NO_CHANGE, placeIn, withChange, type FlowEdit } from '../../../server/src/flow';
import type { FlowPayload, JobInfo, ScreenParts } from '../api';
import type { MapMeta, ServerEvent } from '../types';
import { aboutOf, byHand, createSources, current, flowFrom, linesOf, setIn, stateOf, versionNamed, type Docs, type FlowDoc, type FrameDoc, type ReplyDoc, type TurnDoc, type YoursDoc } from './docs';

export type { FlowPayload, JobInfo, ScreenParts };

// ---------------------------------------------------------------- what claude.ai gives the page
type Snap = { id: string; exists: boolean; data(): Record<string, unknown> | undefined; metadata: { fromCache: boolean } };
type Wrong = { code?: string; message?: string };
type Ref = { set(d: object): Promise<void>; update(d: object): Promise<void>; delete(): Promise<void>; onSnapshot(next: (s: Snap) => void, error?: (e: Wrong) => void): () => void };
type Db = { doc(path: string): Ref; collection(path: string): { onSnapshot(next: (s: { docs: Snap[]; metadata: { fromCache: boolean } }) => void, error?: (e: Wrong) => void): () => void } };
type Sent = { threadId: string; commentId: string };
type Comments = { anchorFor(el: Element): Promise<unknown>; canSendToClaude(): Promise<string>; sendToClaude(t: { anchor: unknown; text: string } | { threadId: string; text: string }): Promise<Sent> };
type Claude = { use(name: 'db'): Promise<Db | null>; use(name: 'comments'): Promise<Comments | null> };
const claude = (window as unknown as { claude?: Claude }).claude;
const db = claude?.use('db').catch(() => null) ?? Promise.resolve(null);
const comments = claude?.use('comments').catch(() => null) ?? Promise.resolve(null);

const MAP = 'main';
const sources = createSources(runtime);
const docs = { flow: null as FlowDoc | null, frames: new Map<string, FrameDoc>(), turns: new Map<string, TurnDoc>(), replies: new Map<string, ReplyDoc>(), yours: new Map<string, YoursDoc>() } satisfies Docs;

// ---------------------------------------------------------------- hearing of changes
const listeners = new Set<(e: ServerEvent) => void>();
/** Whether there is anything to show: `far`: the data can't be reached yet; `none`: not in this view (signed out). */
export type Reach = 'loading' | 'far' | 'none' | 'empty' | 'there';
let reach: Reach = 'loading';
const watchers = new Set<() => void>();
export const reachNow = () => reach;
export const onReach = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
const setReach = (r: Reach) => { if (r !== reach) { reach = r; for (const w of watchers) w(); } };

const meta = (): MapMeta => ({ id: MAP, question: docs.flow?.title ?? '', title: docs.flow?.title, createdAt: '', updatedAt: '', commit: null, makerSession: null, explainerSession: null, cost: 0, ux: true });
/** What Claude is on, as the conversation shows it. */
function jobNow(): (JobInfo & { id: string }) | null {
  const c = current(docs);
  if (!c) return null;
  const quiet = c.reply ? null : c.turn.unsent ? 'It is saved here, but Claude Code isn’t listening to this page. Tell it in its chat to look at this page.' : 'Sent. It starts once it has read it.';
  return { id: c.id, kind: 'ask', question: c.turn.said, progress: [], startedAt: c.turn.at, quiet, now: c.reply?.now ? { words: c.reply.now, running: [] } : null };
}
const picturesNow = () => {
  const waiting = docs.flow?.drawing ? flowFrom(docs.flow).screens.map((s) => s.id).filter((id) => !docs.frames.has(id)) : [];
  return docs.flow?.drawing ? { state: 'working' as const, text: 'Claude is drawing this', waiting } : null;
};
let job: ReturnType<typeof jobNow> = null;
let due = 0;
function tellNow() {
  due = 0;
  if (reach !== 'none') setReach(docs.flow ? 'there' : reach === 'loading' || reach === 'far' ? reach : 'empty');
  const say = (e: ServerEvent) => { for (const l of listeners) l(e); };
  const was = job;
  job = jobNow();
  if (job && job.id !== was?.id) say({ type: 'job', mapId: MAP, job: 'ask', status: 'started', question: job.question, at: job.startedAt });
  if (!job && was) say({ type: 'job', mapId: MAP, job: 'ask', status: 'done', question: was.question });
  if (job) say({ type: 'jobUpdate', mapId: MAP, change: { now: job.now ?? null, quiet: job.quiet ?? null } });
  say({ type: 'pictures', mapId: MAP, pictures: picturesNow() as Extract<ServerEvent, { type: 'pictures' }>['pictures'] });
  say({ type: 'ux', mapId: MAP, ux: stateOf(docs, sources) });
}
/** Several documents that change together are shown together. */
const changed = () => { due ||= window.setTimeout(tellNow, 20); };

/** Written here and not there yet: what comes in meanwhile is older. */
const writing = new Map<string, { next: object | null; going: boolean }>();
/** One write at a time for each document, the last of several that wait. */
async function write(path: string, doc: object | null): Promise<void> {
  const at = writing.get(path) ?? { next: null, going: false };
  writing.set(path, at);
  at.next = doc ?? { deleted: true };
  if (at.going) return;
  at.going = true;
  const store = await db;
  try {
    while (at.next) {
      const now = at.next;
      at.next = null;
      if (!store) throw new Error('This page can’t save anything in this view.');
      await ('deleted' in now ? store.doc(path).delete() : store.doc(path).set(now));
    }
  } catch (e) {
    throw new Error(`It couldn’t be saved: ${(e as Wrong).message ?? 'try again'}`);
  } finally {
    writing.delete(path);
  }
}

async function start() {
  const late = setTimeout(() => { if (reach === 'loading') setReach('far'); }, 10_000);
  const store = await db;
  if (!store) { clearTimeout(late); return setReach('none'); }
  const lost = () => { clearTimeout(late); if (!docs.flow) setReach('far'); };
  store.doc('flow/main').onSnapshot((s) => {
    if (!s.exists && s.metadata.fromCache) return;
    clearTimeout(late);
    docs.flow = s.exists ? (s.data() as FlowDoc) : null;
    if (!docs.flow) setReach('empty');
    changed();
  }, lost);
  const collect = <T,>(name: 'frames' | 'turns' | 'replies' | 'yours', into: Map<string, T>) => store.collection(name).onSnapshot((s) => {
    const there = new Set(s.docs.map((x) => x.id));
    for (const id of [...into.keys()]) if (!there.has(id) && !writing.has(`${name}/${id}`)) into.delete(id);
    for (const x of s.docs) if (!writing.has(`${name}/${x.id}`)) into.set(x.id, x.data() as T);
    changed();
  }, lost);
  collect('frames', docs.frames);
  collect('replies', docs.replies);
  collect('turns', docs.turns);
  collect('yours', docs.yours);
}
void start();

// ---------------------------------------------------------------- saying something
let thread: string | null = null;
const bytes = (s: string) => new TextEncoder().encode(s).length;
/** What Claude Code gets: what was said and what about, readable as it is; all of it is in the turn. */
function wordsOf(id: string, t: TurnDoc): string {
  const about = aboutText(aboutOf(t));
  const whole = `${saidWith(t.said, aboutOf(t))}${about ? `\n\nAbout: ${about}` : ''}${t.changes?.length ? `\n\nWhat they changed there: ${t.changes.join('; ')}` : ''}`;
  const end = `\n\n(turns/${id})`;
  if (bytes(whole + end) <= 3800) return whole + end;
  let cut = whole;
  while (bytes(cut) > 3500) cut = cut.slice(0, Math.floor(cut.length * 0.9));
  return `${cut}… (the rest is in the turn)${end}`;
}
/** True once Claude Code has been told; false when nobody is there to be told. Throws when they didn't allow it. */
async function sendIt(text: string): Promise<boolean> {
  const c = await comments;
  if (!c) return false;
  const can = await c.canSendToClaude().catch(() => 'off');
  if (can !== 'available') return false;
  const fresh = async () => c.sendToClaude({ anchor: await c.anchorFor(document.querySelector('.ux-side') ?? document.body), text });
  try {
    const r = await (thread ? c.sendToClaude({ threadId: thread, text }).catch((e: Wrong) => { if (e.code === 'reply_limit' || e.code === 'not_found') return fresh(); throw e; }) : fresh());
    thread = r.threadId;
    return true;
  } catch (e) {
    const { code, message } = e as Wrong;
    if (code === 'consent_required') throw new Error('It wasn’t sent: this page needs your OK to write to Claude for you. Press Send again to be asked.');
    if (code === 'rate_limited') throw new Error('It wasn’t sent: that was a lot at once. Try again in a moment.');
    console.warn('sendToClaude', code, message);
    return false;
  }
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
async function message(b: Record<string, unknown>) {
  const said = text(b.said, 4000);
  if (!said) throw new Error('Say something first.');
  const flow = flowFrom(docs.flow);
  const on = text(b.flow, 40);
  const version = on ? versionNamed(docs, on) : undefined;
  const there = withChange(flow, version?.change ?? NO_CHANGE);
  const box = text(b.box, 80) || null;
  const point = b.on as TurnDoc['on'] | null | undefined;
  const spot = b.place as { after: string | null; before: string | null } | undefined;
  const place = spot && placeIn(there, spot);
  const ids = Array.isArray(b.picked) ? (b.picked as string[]) : [];
  const picked = there.screens.filter((s) => ids.includes(s.id)).map(({ id, name }) => ({ id, name }));
  const told = Array.isArray(b.told) ? (b.told as string[]).slice(-10) : [];
  const set = b.showing ? valuesOf(b.set) : null;
  const changes = version?.theirs ? linesOf(flow, version) : [];
  const now = Date.now();
  const id = `t${now.toString(36)}`;
  const t: TurnDoc = {
    said, at: now, box, name: (box && there.screens.find((s) => s.id === box)?.name) || '',
    ...(point ? { on: { tag: text(point.tag, 20) || 'text', text: text(point.text, 200) } } : {}), ...(b.showing ? { showing: text(b.showing, 40) } : {}), ...(version ? { flow: on } : {}),
    ...(place ? { place: { ...spot, text: place } } : {}), ...(picked.length ? { picked } : {}), ...(told.length ? { told } : {}), ...(set && Object.keys(set).length ? { set } : {}), ...(b.go === true && version ? { go: true as const } : {}), ...(changes.length ? { changes } : {}),
  };
  docs.turns.set(id, t);
  changed();
  // Kept first and sent at the same time: it is there before anyone reads what was sent.
  const saved = write(`turns/${id}`, t);
  try {
    const [sent] = await Promise.all([sendIt(wordsOf(id, t)), saved]);
    if (!sent) { const u = { ...t, unsent: true as const }; docs.turns.set(id, u); changed(); await write(`turns/${id}`, u); }
  } catch (e) {
    docs.turns.delete(id);
    changed();
    void saved.then(() => write(`turns/${id}`, null)).catch(() => {});
    throw e;
  }
}

function hand(on: string, how: Parameters<typeof byHand>[3]): string {
  const { id, doc } = byHand(docs, on, Date.now(), how);
  docs.yours.set(id, doc);
  changed();
  void write(`yours/${id}`, doc).catch((e: Error) => console.warn(e.message));
  return doc.name;
}
const idOf = (v: unknown) => (typeof v === 'string' && v ? v : null);
function flowEdit(b: Record<string, unknown>): string {
  const on = text(b.on, 40);
  if (b.do === 'place') {
    const at = { ...(b.at as object), [String(b.screen)]: { x: Math.round(Number(b.x)), y: Math.round(Number(b.y)) } };
    return hand(on, (v) => ({ board: { ...v.board, at: { ...(b.at as object), ...v.board.at, ...at } } }));
  }
  const e = { ...b, after: idOf(b.after), before: idOf(b.before) } as unknown as FlowEdit;
  return hand(on, (v) => {
    const next = edited(flowFrom(docs.flow), v.change, e);
    if (typeof next === 'string') throw new Error(next);
    return { change: next };
  });
}

type What = 'message' | 'take' | 'undo' | 'drop' | 'flow' | 'set' | 'describe' | 'discard' | 'focus';
type Done = { ok: true; name?: string | null };
const OK: Done = { ok: true };
async function ux(_: string, what: What, b: Record<string, unknown> = {}): Promise<Done> {
  switch (what) {
    case 'message': await message(b); return OK;
    case 'take': await message({ said: `Go with “${String(b.name)}”.`, flow: b.flow, showing: b.name }); return OK;
    case 'describe': await message({ said: `Call it “${String(b.name)}”: ${String(b.about ?? '')}\nDraw it again.`, flow: b.flow, box: b.screen }); return OK;
    case 'flow': return { ok: true, name: flowEdit(b) };
    case 'set': return { ok: true, name: hand(text(b.on, 40), setIn((valuesOf(b.values) ?? {}) as Values)) };
    case 'drop': { const id = String(b.edit); docs.turns.delete(id); changed(); await write(`turns/${id}`, null); return OK; }
    case 'discard': { const v = versionNamed(docs, String(b.flow)); if (v?.theirs) { docs.yours.delete(v.theirs); changed(); await write(`yours/${v.theirs}`, null); } return OK; }
    case 'undo': case 'focus': return OK;
  }
}

// ---------------------------------------------------------------- the rest of api.ts, as far as there is any of it here
export const token = '';
export const pageUrl = (_?: string) => '#';
export const screenUrl = (_: string) => '';
export const drawingUrl = (_: string) => 'about:blank';
export const drawingSource = (v: string): { src: string } | { srcDoc: string } => ({ srcDoc: sources.document(v) });
export const imageUrl = (_: string) => '';
export class ApiError extends Error {}
const none = async (): Promise<{ ok: true }> => OK;
export const api = {
  list: async () => ({ repo: '', maps: [] as MapMeta[], making: [] as { id: string; question: string }[] }),
  get: async (_: string): Promise<FlowPayload> => {
    job = jobNow();
    return { meta: meta(), map: { question: docs.flow?.title ?? '' } as FlowPayload['map'], report: null, job, failure: null, agent: { name: 'Claude', asks: 'page' }, pictures: picturesNow() as FlowPayload['pictures'], ux: stateOf(docs, sources) };
  },
  start: async (_q: string, _i: readonly Attached[]) => ({ id: MAP }),
  image: async (_: Blob): Promise<{ file: string }> => { throw new Error('Pictures can’t be attached on this page yet.'); },
  ux,
  parts: async (_: string): Promise<ScreenParts> => { throw new Error('There are no pictures here.'); },
  pictures: async (_id: string, _c: { real: boolean } | { dismiss: true }) => none(),
  permission: async (_id: string, _a: string, _y: boolean | null) => none(),
  reply: async (_id: string, _a: string, _r: Record<string, string>) => none(),
  /** Claude can't be interrupted from here; what it still writes for this is not waited for. */
  stopWork: async (_: string) => {
    const c = current(docs);
    if (c) { const t = { ...c.turn, stopped: true as const }; docs.turns.set(c.id, t); changed(); await write(`turns/${c.id}`, t); }
    return OK;
  },
  again: async (_: string) => none(),
  stop: none,
};
export function connect(onEvent: (e: ServerEvent) => void, onStatus: (on: boolean) => void, _s?: () => void, _m?: string): () => void {
  listeners.add(onEvent);
  onStatus(true);
  return () => { listeners.delete(onEvent); };
}
