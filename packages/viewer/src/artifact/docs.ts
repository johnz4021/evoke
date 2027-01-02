// The page as an artifact on claude.ai: what is kept in its database, and the page's state worked out from that. There is
// no server between the page and the agent, so what the server's ux.ts does with a saved flow is done here, with the same
// functions (flow.ts, board.ts, frame-page.ts). Claude writes `flow`, `frames` and `replies`; the page writes `turns` and
// `yours`. Neither writes the other's, so nothing is ever overwritten.
import { mergeValues, sameValue, type FrameName, type Values } from '@evoke/core';
import { FRAMES } from '../../../core/src/frames';
import type { About } from '../../../server/src/about';
import { boardLines, type At, type Board } from '../../../server/src/board';
import { changeLines, changeOf, isNothing, NO_CHANGE, shownIn, withChange, type Flow, type FlowChange, type NewScreen } from '../../../server/src/flow';
import { drawingPage, sizeOf, type Own } from '../../../server/src/frame-page';
import type { FlowView, UxState, UxTurn } from '../types';

type Look = { frame?: FrameName; css?: string };
type ScreenDoc = { id: string; name: string; about?: string; way?: string | null };
type ArrowDoc = { from: string; to: string; label?: string; way?: string | null };
type FlowIn = Look & { screens?: ScreenDoc[]; arrows?: ArrowDoc[]; values?: Values; at?: At };
/** `flow/main`: the flow as it is. `drawing`: Claude is still at it. */
export type FlowDoc = FlowIn & { title?: string; drawing?: boolean };
/** `frames/<id>`: what is in one, that of the screen with the same id, or one a reply names. */
export type FrameDoc = Own & { html?: string; css?: string; light?: boolean; files?: string[] };
/** `turns/<id>`: what they said, and what it was about. */
export type TurnDoc = Pick<UxTurn, 'said' | 'at' | 'box' | 'name' | 'on' | 'showing' | 'flow' | 'place' | 'picked' | 'told' | 'set' | 'go'> & {
  /** What they changed by hand in the version they were looking at. */
  changes?: string[];
  /** Claude couldn't be reached when it was said. */
  unsent?: true;
  stopped?: true;
};
/** `replies/<id of the turn>`: what came of it. A version names its frame (in `frames`); a flow its frames by screen, where they aren't called the same. */
export type ReplyDoc = {
  status?: 'working' | 'done' | 'failed'; now?: string; reply?: string; ms?: number;
  versions?: { name: string; screen?: string | null; frame: string }[];
  flows?: (FlowIn & { name: string; frames?: Record<string, string> })[];
  /** The versions (of a screen or the flow) that are how it is now. */
  built?: string[];
  files?: string[];
};
/** `yours/<id>`: a version of the flow they made by hand. */
export type YoursDoc = { name: string; at: number; change: FlowChange; board?: Board; was?: Board; /** The reply its new screens' frames came with. */ from?: string };
export type Docs = { flow: FlowDoc | null; frames: ReadonlyMap<string, FrameDoc>; turns: ReadonlyMap<string, TurnDoc>; replies: ReadonlyMap<string, ReplyDoc>; yours: ReadonlyMap<string, YoursDoc> };

const list = <T,>(x: readonly T[] | undefined | null): readonly T[] => (Array.isArray(x) ? x : []);
const frameOf = (f: unknown): FrameName => (typeof f === 'string' && f in FRAMES ? (f as FrameName) : 'plain');

/** As the page takes a flow, whatever was left out of it. */
export function flowFrom(f: FlowIn | null | undefined): Flow {
  const screens = list(f?.screens).filter((s) => s?.id).map((s) => ({ id: s.id, name: s.name || s.id, about: s.about ?? '', kind: 'screen', branch: s.way || null }));
  const ids = new Set(screens.map((s) => s.id));
  return { screens, arrows: list(f?.arrows).filter((a) => ids.has(a?.from) && ids.has(a?.to) && a.from !== a.to).map((a, i) => ({ id: `a${i}-${a.from}-${a.to}`, from: a.from, to: a.to, label: a.label ?? '', branch: a.way || null })) };
}
export const boardFrom = (f: FlowIn | null | undefined): Board | undefined => (f?.values || f?.at ? { ...(f.values ? { values: f.values } : {}), ...(f.at ? { at: f.at } : {}) } : undefined);

/** A short name for a text, another one for another text. Nothing depends on nobody guessing it. */
function print(s: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}${s.length.toString(36)}`;
}

/** What a script in a frame may reach: nothing. The page's own rules allow libraries from elsewhere; a drawing gets none. */
const REACHES_NOTHING = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'">`;

/** Composes frames into documents, each by a name that changes with what is in it. */
export function createSources(runtime: string) {
  const pages = new Map<string, string>();
  const named = new WeakMap<FrameDoc, Map<string, string>>();
  return {
    document: (v: string): string => pages.get(v) ?? '',
    name(look: Look, f: FrameDoc | undefined): string | null {
      if (!f || typeof f.html !== 'string') return null;
      const at = { frame: frameOf(look.frame) };
      const key = `${at.frame}\n${look.css ?? ''}`;
      const had = named.get(f)?.get(key);
      if (had) return had;
      const own: Own = { ...(f.script ? { script: f.script } : {}), ...(f.frame ? { frame: frameOf(f.frame) } : {}), ...(f.size?.width ? { size: f.size } : {}) };
      const size = sizeOf(at, own);
      const html = drawingPage({ ...size, least: size.height, css: [look.css, f.css].filter(Boolean).join('\n'), html: f.html, light: !!f.light, ...(f.script ? { script: f.script } : {}) }, () => '', runtime)
        .replace('<meta charset="utf-8">', `<meta charset="utf-8">${f.script ? REACHES_NOTHING : ''}`);
      const v = `${f.script ? 'live-' : ''}${print(html)}`;
      pages.set(v, html);
      named.set(f, (named.get(f) ?? new Map<string, string>()).set(key, v));
      return v;
    },
  };
}
export type Sources = ReturnType<typeof createSources>;

/** A version of the flow, wherever it comes from: what it changes, what its frames share, and its new screens' frames. */
type Version = { name: string; change: FlowChange; board?: Board; was?: Board; look?: Look; frames: Record<string, string> };
const ownLook = (f: Look): Look | undefined => (f.frame || f.css ? { frame: f.frame, css: f.css } : undefined);
function versionFrom(flow: Flow, f: NonNullable<ReplyDoc['flows']>[number]): Version {
  const to = flowFrom(f);
  const known: NewScreen[] = to.screens.map((s) => ({ id: s.id, name: s.name, about: s.about, branch: s.branch }));
  const board = boardFrom(f);
  return { name: f.name, change: changeOf(flow, to, known), frames: f.frames ?? {}, ...(board ? { board } : {}), ...(ownLook(f) ? { look: ownLook(f) } : {}) };
}
/** Every version there is, theirs last: the one of that name is the newest. */
function versionsOf(d: Docs, flow: Flow): Map<string, Version & { theirs?: string }> {
  const out = new Map<string, Version & { theirs?: string }>();
  for (const [id] of ordered(d)) for (const f of list(d.replies.get(id)?.flows)) out.set(f.name, versionFrom(flow, f));
  for (const [id, y] of d.yours) out.set(y.name, { name: y.name, change: y.change, ...(y.board ? { board: y.board } : {}), ...(y.was ? { was: y.was } : {}), ...(y.from && out.get(y.from)?.look ? { look: out.get(y.from)!.look } : {}), frames: (y.from && out.get(y.from)?.frames) || {}, theirs: id });
  return out;
}
export const versionNamed = (d: Docs, name: string) => versionsOf(d, flowFrom(d.flow)).get(name);

const nameIn = (f: Flow) => (id: string) => f.screens.find((s) => s.id === id)?.name ?? id;
export function linesOf(flow: Flow, v: Pick<Version, 'change' | 'board' | 'was'>): string[] {
  return [...changeLines(flow, v.change), ...(v.was || v.board ? boardLines(v.was ?? v.board, v.board, nameIn(withChange(flow, v.change))) : [])];
}
const ordered = (d: Docs) => [...d.turns].sort(([, a], [, b]) => a.at - b.at);
const over = (r: ReplyDoc | undefined, t: TurnDoc) => !!t.stopped || r?.status === 'done' || r?.status === 'failed';
/** What Claude is on, or is to pick up next: the first thing said that nothing came of yet. */
export function current(d: Docs): { id: string; turn: TurnDoc; reply: ReplyDoc | undefined } | null {
  const at = ordered(d).find(([id, t]) => !over(d.replies.get(id), t));
  return at ? { id: at[0], turn: at[1], reply: d.replies.get(at[0]) } : null;
}

export function stateOf(d: Docs, sources: Sources): UxState {
  const flow = flowFrom(d.flow);
  const look: Look = d.flow ?? {};
  const base = { frame: frameOf(look.frame) };
  const all = versionsOf(d, flow);
  const turns = ordered(d);
  const own = (f: FrameDoc | undefined) => (f && (f.frame || f.size?.width) ? sizeOf(base, { ...(f.frame ? { frame: frameOf(f.frame) } : {}), ...(f.size?.width ? { size: f.size } : {}) }) : null);
  const view = (v: Version): FlowView => {
    const shown = shownIn(flow, v.change);
    const fresh = shown.screens.filter((s) => s.mark === 'new').map((s) => ({ id: s.id, doc: d.frames.get(v.frames[s.id] ?? s.id) }));
    const size = v.look ? sizeOf({ frame: frameOf(v.look.frame) }, {}) : null;
    return {
      name: v.name, flow: shown, lines: linesOf(flow, v), undrawn: {}, ...(v.board ? { board: v.board } : {}), ...(size ? { size } : {}),
      sketches: Object.fromEntries(fresh.flatMap((s) => { const n = sources.name(v.look ?? look, s.doc); return n ? [[s.id, n]] : []; })),
      sizes: Object.fromEntries(fresh.flatMap((s) => { const o = own(s.doc); return o ? [[s.id, o]] : []; })),
    };
  };
  const built = new Set([...d.replies.values()].flatMap((r) => list(r.built)));
  const on = current(d)?.id;
  const edits: UxTurn[] = turns.map(([id, t]) => {
    const r = d.replies.get(id);
    return {
      ...t, id, kind: 'message', undoable: false, name: t.name ?? '', box: t.box ?? null,
      status: t.stopped ? 'failed' : over(r, t) ? r!.status as 'done' | 'failed' : id === on ? 'working' : 'waiting',
      ...(t.stopped ? { reply: r?.reply ?? 'You stopped this. What was already changed stays.' } : r?.reply ? { reply: r.reply } : {}), ...(r?.files?.length ? { files: r.files } : {}),
      versions: list(r?.versions).map((v) => { const f = d.frames.get(v.frame); const size = own(f); return { name: v.name, screen: v.screen ?? null, v: sources.name(look, f), ...(size ? { size } : {}), built: built.has(v.name) }; }),
      flows: list(r?.flows).map((f) => ({ ...view(versionFrom(flow, f)), built: built.has(f.name) })),
    };
  });
  return {
    flow, ...(boardFrom(d.flow) ? { board: boardFrom(d.flow) } : {}),
    yours: [...all.values()].filter((v) => v.theirs && !built.has(v.name) && !(isNothing(flow, v.change) && sameValue(v.board ?? {}, v.was ?? {}))).map(view),
    offered: [...edits].reverse().find((e) => e.flows.length)?.id ?? null,
    edits, live: { state: 'off', refreshing: [], broken: {} },
    drawings: { ...sizeOf(base, {}), screens: Object.fromEntries(flow.screens.flatMap((s) => { const f = d.frames.get(s.id); const v = sources.name(look, f); const size = own(f); return v ? [[s.id, { v, stale: false, notFound: [], files: [...list(f?.files)], ...(size ? { size } : {}) }]] : []; })) },
  };
}

/** What a message is about, as it is told to the agent. */
export const aboutOf = (t: TurnDoc): About => ({ ...(t.box ? { screen: t.name } : {}), ...(t.on ? { on: t.on } : {}), ...(t.showing ? { version: t.showing } : {}), ...(t.flow ? { flow: t.flow } : {}), ...(t.place ? { place: t.place.text } : {}), ...(t.picked ? { picked: t.picked } : {}), ...(t.told ? { told: t.told } : {}), ...(t.set ? { set: t.set } : {}) });

/** One of theirs with something changed in it: theirs itself, or a new one made of what was on show. */
export function byHand(d: Docs, on: string, now: number, how: (v: { change: FlowChange; board: Board }) => { change?: FlowChange; board?: Board }): { id: string; doc: YoursDoc } {
  const flow = flowFrom(d.flow);
  const all = versionsOf(d, flow);
  const from = on ? all.get(on) : undefined;
  if (on && !from) throw new Error('That version isn’t here any more.');
  let name = 'Yours';
  for (let n = 2; all.has(name); n++) name = `Yours ${n}`;
  const had = from?.theirs ? d.yours.get(from.theirs)! : null;
  const start = { change: from?.change ?? NO_CHANGE, board: (from ? from.board : boardFrom(d.flow)) ?? {} };
  const next = how(start);
  const source = had?.from ?? (from && !from.theirs ? from.name : undefined);
  return { id: from?.theirs ?? `y-${now.toString(36)}`, doc: { name: had?.name ?? name, at: had?.at ?? now, change: next.change ?? start.change, board: next.board ?? start.board, was: had ? had.was ?? {} : start.board, ...(source ? { from: source } : {}) } };
}
export const setIn = (values: Values) => (v: { board: Board }) => ({ board: { ...v.board, values: mergeValues(v.board.values ?? {}, values) } });
