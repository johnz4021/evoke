// A flow's page: the app's screens in the order people go through them, drawn from its code
// (drawings.ts), beside a conversation with the agent. Two things come from the person:
// - what the person says there (`message`), about a screen, something they clicked on it, a place between two screens,
//   several screens they picked, or the whole flow. It is one
//   request, and what to do about it is the agent's own judgement, as it would be in a terminal: answer, draw versions
//   of a screen or of the flow to look at, change the code, or any of these together. Nothing here sorts messages or
//   decides for it; this file only sees what came back: which files were written (then there is an Undo, and the flow
//   and the drawings are brought up to the code) and what was drawn;
// - what they change in the flow themselves (`flow`: move a screen, take one out, join two), which makes a
//   version of the flow like the agent's own ("Yours"), looked at and settled on the same way.
// Drawings say so when the code changed elsewhere. Where the person chose to see the running app, its pictures follow the
// code by themselves (live.ts). The flow follows it too: after a change, citations that only got new words are moved by
// code (reanchor.ts), and the agent redraws the flow only when that isn't enough, when it says the flow changed, or a
// version of it was built. The flow itself always shows the app as it is now; what could be is a version of it.
import * as crypto from 'node:crypto';
import type { z } from 'zod';
import { check, createRepoReader, FRAMES, mergeValues, parseMap, readCapture, sameValue, valuesOf, type CodeMap, type FrameKind, type Values } from '@evoke/core';
import { drawPlannedPrompt } from './drawing-prompts';
import { inLook, sizeOf, tallnessUnknown, type AppLook, type Drawings, type DrawingSet, type DrawingsState, type Size, type Sketch } from './drawings';
import { boardLines, overlaps, tidyBoard, type Board } from './board';
import { AgentStopped, type Agent, type Drew } from './agent';
import type { Looked, ToSee, Tried } from './look';
import { applyFix, proposeFix } from './fixes';
import { changeLines, changeOf, edited, flowOf, isNothing, NO_CHANGE, placeIn, shownIn, withChange, type Flow, type FlowChange, type FlowEdit, type NewScreen, type Place } from './flow';
import type { Live, LiveState } from './live';
import { attachedTo, type Attached } from './images';
import { applyPatch } from './maker';
import { patchRepairPrompt } from './prompts';
import { reanchor } from './reanchor';
import { DESIGN_FIX_SCHEMA, DESIGN_REPORT_SCHEMA, DRAWINGS_SCHEMA, FLOW_PATCH_SCHEMA, RawDesignFix, RawDesignReport, RawDrawings, RawLook, RawVersions, type LookStep, type RawVersion } from './schemas';
import type { SavedUx, StoredMap } from './store';
import { heldThen, rememberTree, takeBack, writtenSince, type Stood, type Written } from './takeback';
import { chatPrompt, redrawPrompt, saidAbout, versionsAgainPrompt, type About, type Picked, type PointedAt, type Turn } from './ux-prompts';

/** A screen as it could be, drawn by the agent for a message: not in the code. `screen`: null for one the app doesn't have. */
export type UxVersion = { name: string; screen: string | null; sketch: Sketch; /** The turn in which the code was made to look like it. */ built?: string };
/** The flow as it could be: one the agent drew for a message, or one the person made on the canvas. */
export type FlowVersion = { name: string; change: FlowChange; /** How its screens look, where the app has no look of its own yet. */ look?: AppLook; /** What its frames share, and where they stand. */ board?: Board; /** In one of theirs: what that was before they changed it. */ was?: Board; /** The turn in which it was built. */ built?: string };
/** One turn of the conversation on this page, oldest first: what the person said, and what came of it. */
export type UxEdit = {
  id: string;
  /** Something they said. (The others are from before there was a conversation, and versions of the flow.) */
  kind: 'message' | 'screen' | 'build';
  /** The screen that was open; null when they were looking at the flow. */
  box: string | null;
  /** The screen's name then. */
  name: string;
  on?: PointedAt;
  /** The version that was on show, and that of the flow. */
  showing?: string;
  flow?: string;
  /** Where in the flow they said it, and that in words. */
  place?: Place & { text: string };
  /** The screens they had picked in the flow. */
  picked?: Picked[];
  /** The pictures they attached. */
  images?: Attached[];
  /** What happened in the frames they operated since they last said something, as the frames tell it. */
  told?: string[];
  /** What they set in the version of a screen on show, which shares nothing with others. */
  set?: Values;
  /** They pressed Go with this one, on that version of the flow. */
  go?: true;
  said: string;
  /** What they added while the agent was on it. `unheard`: it stopped before it got to it. */
  also?: { said: string; box: string | null; name: string; on?: PointedAt; showing?: string; flow?: string; place?: Place & { text: string }; picked?: Picked[]; images?: Attached[]; told?: string[]; set?: Values; unheard?: true }[];
  at: number;
  status: 'waiting' | 'working' | 'done' | 'failed' | 'undone';
  /** What the agent said. */
  reply?: string;
  versions?: UxVersion[];
  flows?: FlowVersion[];
  /** Another flow the agent opened for what they asked. */
  another?: { id: string; name: string };
  /** The app's flow is another one since: what was drawn before it was drawn against the old one. */
  flowed?: true;
  /** The files it changed. */
  files?: string[];
  ms?: number;
  /** The screen's picture before, to compare with. */
  before?: string;
  /** The same, where it is a drawing: its name (drawings.ts), known until Evoke stops. */
  drawnBefore?: string;
};
/** A turn as the page gets it: each version by the name its drawing is fetched by (null: it can't be shown any more). */
export type UxTurn = Omit<UxEdit, 'versions' | 'flows'> & { undoable: boolean; versions: { name: string; screen: string | null; v: string | null; /** What it is drawn in, where that isn't what the others are. */ size?: Size; built: boolean }[]; flows: (FlowView & { built: boolean })[] };
/** A version of the flow as the page shows it: what is new, moved and gone in it marked, and in words. */
export type FlowView = { name: string; /** What its screens are drawn in, where that is its own. */ size?: { frame: FrameKind; width: number; height: number }; flow: Flow; lines: string[]; /** Its new screens' drawings, by screen, and those being drawn or that couldn't be. */ sketches: Record<string, string>; undrawn: Record<string, 'working' | 'failed'>; /** What its frames share, and where they stand. */ board?: Board; /** How large those are that aren't as large as the others. */ sizes: Record<string, Size> };
export type UxState = {
  /** The app's flow as its code has it. */
  flow: Flow;
  /** What its frames share, and where they stand. */
  board?: Board;
  /** The versions of it the person made. */
  yours: FlowView[];
  /** The turn whose versions of the flow there are to choose from. */
  offered: string | null;
  edits: UxTurn[];
  live: LiveState;
  /** The screens as they are drawn; null before the first one is. */
  drawings: DrawingsState | null;
};

/** A request that can't be done, and the HTTP status that says so. */
export class UxError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
const MOST_EDITS = 60;
const MOST_YOURS = 6;
/** The longest thing they can say at once. */
export const SAID_MAX = 4000;
type RawReply = z.output<typeof RawDesignReport>;
const newId = (prefix: string) => `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
const idOf = (v: unknown) => (typeof v === 'string' && v ? v : null);
const short = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export type UxDeps = {
  root: string;
  agent: Agent;
  model?: string;
  /** The agent edits files itself; otherwise it writes the change down and `applyFix` makes it. */
  edits: boolean;
  store: { get(id: string): StoredMap | null; save(m: StoredMap): void };
  live: Live;
  drawings: Drawings;
  publish: (m: StoredMap) => void;
  tell: (mapId: string, state: UxState) => void;
  /** Whether other work is under way on this flow (a question, its first drawing). */
  taken: (mapId: string) => boolean;
  /** Starts and ends the job the page shows, with its Stop, its permission prompts and what the agent is on. */
  begin: (mapId: string, question: string, then: Stood | null) => { signal: AbortSignal; onProgress: NonNullable<Parameters<Agent>[0]['onProgress']>; said: () => string[]; /** How many of the things said meanwhile (`pass`) it has heard. */ heard: () => number; status: (text: string) => void };
  /** Tells the agent something more about what it is on. False when it is on nothing here, or stopping. */
  pass: (mapId: string, text: string) => boolean;
  end: (mapId: string, question: string, r: { error?: string; /** More work for the agent follows straight away. */ more: boolean }) => void;
  /** Draws or pictures the screens that have nothing to show (new ones). */
  picture: (mapId: string, session: string | null, /** Drawn before, but not as they are now. */ again: readonly string[]) => boolean;
  errorText: (err: unknown, signal: AbortSignal) => string;
  /** Pictures of drawings, as they come out on the page. */
  see: (which: readonly ToSee[], how: { values?: Values; among?: readonly ToSee[]; do?: readonly LookStep[] }) => Promise<Looked>;
  /** Something is about to be drawn that will be tried. */
  warm: () => void;
  /** Drawings opened once before anyone sees them: whether their scripts run, and how tall they are. Null when that can't be done here. */
  tries: (which: readonly ToSee[], values: Values) => Promise<Map<string, Tried> | null>;
  /** The design pages of this project, and starting one more; returns its id. */
  flows: () => { id: string; title: string }[];
  start: (what: string, images?: readonly Attached[]) => string;
};

export function createUx(d: UxDeps) {
  /** What undoing each change needs. Memory only, like a fix's: after a restart, git is the way back. */
  const memory = new Map<string, { written: Written[]; map: CodeMap; yours: FlowVersion[]; board?: Board; drawings: DrawingSet | null }>();
  /** The changes this server knows it has to make or is making; one left over from an earlier run was never finished. */
  const mine = new Set<string>();
  /** One change at a time in the whole project: the agent is one, and Undo has to know whose files are whose. */
  let working: string | null = null;
  let aside = 0;
  /** The new screens being drawn right now: the latest drawing asked for, the only one that is kept. */
  const drawing = new Map<string, object>();

  const saved = (stored: StoredMap): SavedUx => stored.ux ?? { yours: [], edits: [] };
  const need = (mapId: string): StoredMap => {
    const stored = d.store.get(mapId);
    if (!stored?.meta.ux) throw new UxError(404, 'No such design page.');
    return stored;
  };

  /** In the code now: built, and not undone since. */
  const isBuilt = (v: { built?: string }, all: readonly UxEdit[]) => !!v.built && all.find((e) => e.id === v.built)?.status !== 'undone';

  /** The turn whose versions of the flow there are to choose from: the last that drew any, unless the flow was changed since. */
  const offering = (edits: readonly UxEdit[]): UxEdit | undefined => {
    const e = edits.findLast((x) => x.flows?.length || (x.flowed && x.status !== 'undone'));
    return e?.flows?.length && !(e.flowed && e.status !== 'undone') && !e.flows.some((v) => isBuilt(v, edits)) ? e : undefined;
  };
  /** Every version of the flow there is by a name of its own: theirs, then the agent's, newest first. */
  const flowsIn = (stored: StoredMap): FlowVersion[] => {
    const all = [...saved(stored).yours, ...saved(stored).edits.flatMap((e) => e.flows ?? []).reverse()];
    return all.filter((v, i) => all.findIndex((x) => x.name === v.name) === i);
  };
  const flowNamed = (stored: StoredMap, name: string | undefined) => (name ? flowsIn(stored).find((v) => v.name === name) : undefined);
  /** A screen the app doesn't have, and the version of the flow it is in: the one on show first. */
  const newScreen = (stored: StoredMap, id: string | null, on?: string): { flow: string; screen: NewScreen } | undefined => {
    if (!id || stored.map.nodes.some((n) => n.id === id)) return undefined;
    for (const v of [flowNamed(stored, on), ...flowsIn(stored)]) {
      const screen = v?.change.add.find((s) => s.id === id);
      if (screen) return { flow: v!.name, screen };
    }
    return undefined;
  };
  /** The look a version of the flow has of its own. Once there are screens in the code, theirs is the only one. */
  const ownLook = (stored: StoredMap, v: FlowVersion | undefined) => (stored.map.nodes.length ? undefined : v?.look);
  /** The same for a screen, or for what is on show; with nothing drawn yet to go by, that of the newest version. */
  const lookAt = (stored: StoredMap, screen: string | null, on: string | undefined): AppLook | undefined => {
    const v = flowNamed(stored, newScreen(stored, screen, on)?.flow) ?? flowNamed(stored, on);
    return ownLook(stored, v ?? (d.drawings.keep(stored.meta.id) ? undefined : flowsIn(stored).find((x) => x.look)));
  };
  /** What a version changes, in words: in the flow, and by hand in what its frames share. */
  const linesOf = (flow: Flow, v: FlowVersion) => {
    const all = withChange(flow, v.change).screens;
    return [...changeLines(flow, v.change), ...(v.was || v.board ? boardLines(v.was ?? v.board, v.board, (id) => all.find((s) => s.id === id)?.name ?? id) : [])];
  };
  /** There is nothing of one of theirs left to show. */
  const spent = (flow: Flow, v: FlowVersion) => isNothing(flow, v.change) && !v.board;
  const drawKey = (mapId: string, flow: string, screen: string) => `${mapId} ${flow} ${screen}`;
  function viewOf(stored: StoredMap, flow: Flow, v: FlowVersion): FlowView {
    const shown = shownIn(flow, v.change);
    const add = v.change.add.filter((s) => shown.screens.some((x) => x.id === s.id && x.mark === 'new'));
    const look = ownLook(stored, v);
    return {
      name: v.name, ...(v.board ? { board: v.board } : {}), sizes: Object.fromEntries(add.flatMap((s) => (s.drawing?.frame || s.drawing?.size ? [[s.id, sizeOf(look ?? d.drawings.keep(stored.meta.id) ?? { frame: 'plain' }, s.drawing)]] : []))), ...(look ? { size: { frame: look.frame, width: FRAMES[look.frame].width, height: FRAMES[look.frame].height } } : {}), flow: shown, lines: linesOf(flow, v),
      sketches: Object.fromEntries(add.flatMap((s) => { const n = s.drawing ? d.drawings.name(stored.meta.id, s.drawing, look) : null; return n ? [[s.id, n]] : []; })),
      // A drawing left over from an earlier run isn't being made any more.
      undrawn: Object.fromEntries(add.flatMap((s) => (s.drawn ? [[s.id, s.drawn === 'working' && !drawing.has(drawKey(stored.meta.id, v.name, s.id)) ? 'failed' as const : s.drawn]] : []))),
    };
  }

  const undoable = (stored: StoredMap, e: UxEdit): boolean => {
    const m = memory.get(e.id);
    if (!m?.written.length || (e.status !== 'done' && e.status !== 'failed')) return false;
    // A later change to the same files has to be undone first.
    const files = new Set(m.written.map((w) => w.file));
    const edits = saved(stored).edits;
    return !edits.slice(edits.findIndex((x) => x.id === e.id) + 1).some((l) => l.status !== 'undone' && l.files?.some((f) => files.has(f)));
  };

  function state(stored: StoredMap): UxState {
    const flow = flowOf(stored.map);
    const titles = new Map(saved(stored).edits.some((e) => e.another) ? d.flows().map((f) => [f.id, f.title]) : []);
    return {
      flow,
      ...(saved(stored).board ? { board: saved(stored).board } : {}),
      // Built since (or put back by hand), there is nothing left of one to show.
      yours: saved(stored).yours.filter((v) => !spent(flow, v)).map((v) => viewOf(stored, flow, v)),
      offered: offering(saved(stored).edits)?.id ?? null,
      edits: saved(stored).edits.map((e, _, all) => {
        const lost = (e.status === 'waiting' || e.status === 'working') && !mine.has(e.id);
        return {
          ...e, ...(lost ? { status: 'failed' as const, reply: 'Evoke was closed before this was done.' } : {}), undoable: undoable(stored, e),
          ...(e.another ? { another: { ...e.another, name: titles.get(e.another.id) ?? e.another.name } } : {}),
          versions: (e.versions ?? []).map((x) => ({ name: x.name, screen: x.screen, v: d.drawings.name(stored.meta.id, x.sketch, lookAt(stored, x.screen, e.flow)), ...(x.sketch.frame || x.sketch.size ? { size: sizeOf(lookAt(stored, x.screen, e.flow) ?? d.drawings.keep(stored.meta.id) ?? { frame: 'plain' }, x.sketch) } : {}), built: isBuilt(x, all) })),
          // Drawn against a flow that has been changed since, the others say nothing true any more.
          flows: (e.flows ?? []).filter((x) => isBuilt(x, all) || !all.slice(all.indexOf(e)).some((l) => l.flowed && l.status !== 'undone')).map((x) => ({ ...viewOf(stored, flow, x), built: isBuilt(x, all) })),
        };
      }),
      live: d.live.of(stored.meta.id),
      drawings: d.drawings.state(stored.meta.id),
    };
  }
  const tell = (mapId: string) => {
    const stored = d.store.get(mapId);
    if (stored?.meta.ux) d.tell(mapId, state(stored));
  };
  const change = (mapId: string, how: (s: SavedUx, stored: StoredMap) => Partial<SavedUx>) => {
    const stored = need(mapId);
    d.store.save({ ...stored, ux: { ...saved(stored), ...how(saved(stored), stored) } });
    tell(mapId);
  };
  const setEdit = (mapId: string, id: string, what: Partial<UxEdit>) => change(mapId, (s) => ({ edits: s.edits.map((e) => (e.id === id ? { ...e, ...what } : e)) }));
  const setTurnFlow = (edits: UxEdit[], name: string, how: (v: FlowVersion) => FlowVersion) => {
    const turn = edits.findLast((e) => e.flows?.some((v) => v.name === name));
    return edits.map((e) => (e === turn ? { ...e, flows: e.flows!.map((v) => (v.name === name ? how(v) : v)) } : e));
  };
  /** A new screen in a version of the flow, said or drawn differently. */
  const setNew = (mapId: string, flow: string, id: string, what: Partial<NewScreen>) => change(mapId, (s) => {
    const how = (v: FlowVersion): FlowVersion => ({ ...v, change: { ...v.change, add: v.change.add.map((x) => (x.id === id ? { ...x, drawn: undefined, ...what } : x)) } });
    return s.yours.some((v) => v.name === flow) ? { yours: s.yours.map((v) => (v.name === flow ? how(v) : v)) } : { edits: setTurnFlow(s.edits, flow, how) };
  });

  // ---------------------------------------------------------------- making a change
  const sessionOf = (s: StoredMap) => s.meta.explainerSession ?? s.meta.makerSession;
  const spend = (mapId: string, cost: number | null, session: string | null) => {
    const stored = d.store.get(mapId);
    if (stored) d.store.save({ ...stored, meta: { ...stored.meta, cost: stored.meta.cost + (cost ?? 0), explainerSession: session ?? stored.meta.explainerSession, updatedAt: new Date().toISOString() } });
  };

  /** Whether the page shows the running app rather than drawings. */
  const shown = (stored: StoredMap) => stored.map.nodes.some((n) => n.screen?.kind === 'capture');

  type Job = ReturnType<UxDeps['begin']>;
  type Made = { reply: string; session: string | null; drawings?: RawDrawings; versions: RawVersion[]; /** The flow is another one now; or the version of it that was built. */ flow: boolean | string; another?: RawReply['another']; title?: string };
  /** Asks the agent, and makes what it changed where it can only write that down. Returns what it said, and drew. */
  async function make(mapId: string, prompt: string, label: string, session: string | null, job: Job, draw?: (raw: unknown) => Promise<Drew>, look?: (what: unknown) => Promise<Looked>): Promise<Made> {
    const ask = async (text: string, resume: string | null) => {
      const r = await d.agent({ prompt: text, label, schema: d.edits ? DESIGN_REPORT_SCHEMA : DESIGN_FIX_SCHEMA, cwd: d.root, resume, model: d.model, edits: d.edits, draw, look, onProgress: job.onProgress, said: job.said, signal: job.signal });
      spend(mapId, r.cost, r.sessionId);
      return r;
    };
    const made = (raw: RawReply, s: string | null): Made => ({ reply: raw.concept, session: s, drawings: raw.drawings, versions: raw.versions ?? [], flow: raw.flow ?? false, another: raw.another, title: raw.title?.trim() });
    let res = await ask(prompt, session);
    if (d.edits) {
      const raw = RawDesignReport.safeParse(res.output);
      return raw.success ? made(raw.data, res.sessionId) : { reply: 'Done.', session: res.sessionId, versions: [], flow: false };
    }
    for (let attempt = 0; ; attempt++) {
      const raw = RawDesignFix.safeParse(res.output);
      let problems: string[];
      if (raw.success) {
        if (!raw.data.edits.length && !raw.data.creates.length) return made(raw.data, res.sessionId);
        const fix = proposeFix(d.root, { summary: raw.data.concept.slice(0, 600), edits: raw.data.edits, creates: raw.data.creates });
        const done = fix.ok ? applyFix(d.root, fix.proposal) : fix;
        if (done.ok) return made(raw.data, res.sessionId);
        problems = done.problems;
      } else problems = raw.error.issues.slice(0, 6).map((i) => `${i.path.join('.')}: ${i.message}`);
      if (attempt) throw new Error(`The change couldn't be made: ${problems.join('; ')}`);
      res = await ask(['Evoke couldn\'t make that change:', ...problems.map((p) => `- ${p}`), '', 'Return it again, whole and corrected.'].join('\n'), res.sessionId);
    }
  }

  // ---------------------------------------------------------------- versions of a screen, and of the flow
  /** The newest version with this name, of that screen if there is one, and the turn it was drawn in. */
  const versionNamed = (mapId: string, name: string, screen: string | null): (UxVersion & { turn: string }) | undefined => {
    const all = saved(need(mapId)).edits.flatMap((e) => (e.versions ?? []).map((v) => ({ ...v, turn: e.id }))).reverse();
    return all.find((v) => v.name === name && v.screen === screen) ?? all.find((v) => v.name === name);
  };
  /** A version of the flow as the agent wrote it: what it changes, or what is wrong with it. */
  function flowDrawn(stored: StoredMap, name: string, raw: NonNullable<RawVersion['flow']>, drew: readonly FlowVersion[], on: string | undefined): (Omit<FlowVersion, 'name'> & { /** Screens that are in it, but whose drawing can't be shown. */ undrawn: string[] }) | string[] {
    const mapId = stored.meta.id;
    const flow = flowOf(stored.map);
    const problems: string[] = [];
    const set = d.drawings.keep(mapId);
    const same = flowNamed(stored, name);
    // What it looks like when nothing is said about that: as it did, as what is on show, as the app.
    const first = same ?? flowNamed(stored, on) ?? drew.at(-1);
    let look: AppLook | null = ownLook(stored, first) ?? set ?? lookAt(stored, null, on) ?? null;
    if (raw.look && stored.map.nodes.length) problems.push('the app has a look already, so leave `look` out; `css` on a screen is for what it needs besides');
    else if (raw.look || !look) {
      const got = d.drawings.look(raw.look ?? {}, look);
      if (Array.isArray(got)) problems.push(...got);
      else look = got;
    }
    if (!look) return problems;
    if (!raw.arrows.length && (stored.map.nodes.length || !raw.screens.length)) problems.push('`arrows` is missing: every way there is in it');
    const own = set && look.css === set.css && look.frame === set.frame ? undefined : look;
    const known: NewScreen[] = [];
    // One that can't be shown doesn't take the rest of the version with it: it is there, without its drawing.
    const undrawn: string[] = [];
    for (const s of raw.screens) {
      if (stored.map.nodes.some((n) => n.id === s.id)) { problems.push(`\`${s.id}\` is a screen the app has: \`screens\` is for new ones, which need an id of their own`); continue; }
      const had = newScreen(stored, s.id, name)?.screen;
      const start: Sketch | undefined = s.from ? versionNamed(mapId, s.from, s.id)?.sketch ?? d.drawings.get(mapId)?.screens[s.from] ?? known.find((k) => k.id === s.from)?.drawing ?? newScreen(stored, s.from, name)?.screen.drawing : had?.drawing;
      const lost = !!s.from && !start;
      if (lost) undrawn.push(`\`${s.id}\`: there is no version or screen called "${s.from}" to start from`);
      const made = s.html || ((s.edits || s.script || s.size || s.frame) && !lost) ? d.drawings.version(mapId, { name: s.name, html: s.html, edits: s.edits, css: s.css, light: s.light, script: s.script, frame: s.frame, size: s.size }, start, own) : start;
      if (Array.isArray(made)) undrawn.push(...made.map((p) => `\`${s.id}\`: ${p}`));
      const got = Array.isArray(made) || lost && !made ? had?.drawing : made;
      known.push({ id: s.id, name: s.name, about: s.about || had?.about || '', branch: s.branch ?? null, ...(got ? { drawing: { html: got.html, ...(got.light ? { light: true as const } : {}), ...(got.css ? { css: got.css } : {}), ...(got.script ? { script: got.script } : {}), ...(got.frame ? { frame: got.frame } : {}), ...(got.size ? { size: got.size } : {}) } } : {}) });
    }
    // One that is new in another version is named by its id only.
    const ends = [...new Set(raw.arrows.flatMap((a) => [a.from, a.to]))];
    for (const id of ends) {
      if (flow.screens.some((s) => s.id === id) || raw.screens.some((s) => s.id === id)) continue;
      const other = drew.flatMap((v) => v.change.add).find((s) => s.id === id) ?? newScreen(stored, id)?.screen;
      if (other) known.push({ ...other, drawn: undefined });
      else problems.push(`there is no screen \`${id}\`; a new one goes in \`screens\``);
    }
    const values = raw.values === undefined ? undefined : valuesOf(raw.values);
    if (values === null) problems.push('`values` is too large, or not plain JSON');
    if (problems.length) return problems;
    // A screen nothing leads to or from any more is out; one that stood by itself before still does.
    const joined = (id: string) => flow.arrows.some((a) => a.from === id || a.to === id);
    const screens = [...flow.screens.filter((s) => ends.includes(s.id) || !joined(s.id)), ...known];
    const to = changeOf(flow, { screens, arrows: raw.arrows }, known);
    const had = same?.board ?? saved(stored).board;
    const board = tidyBoard({ values: values ?? had?.values, at: raw.at ?? had?.at }, new Set(screens.map((s) => s.id)));
    if (isNothing(flow, to) && !raw.values && !raw.at) return ['it is the flow as it is: nothing in it differs'];
    return { undrawn, change: to, ...(own ? { look: own } : {}), ...(board ? { board } : {}) };
  }

  /** Puts what the agent drew on the page: versions of screens, and of the flow. Says what is wrong with those that can't be shown. */
  async function drawVersions(mapId: string, id: string, raw: readonly RawVersion[]): Promise<Drew> {
    const stored = need(mapId);
    const edit = saved(stored).edits.find((e) => e.id === id);
    const planned = (screen: string | null) => newScreen(stored, screen, edit?.flow);
    const problems: string[] = [];
    const drew: UxVersion[] = [];
    const flows: FlowVersion[] = [];
    const sizes: string[] = [];
    for (const r of raw) {
      const screen = r.screen ?? null;
      const wrong = (p: string) => problems.push(`"${r.name}": ${p}`);
      if (r.flow) {
        if (saved(stored).yours.some((v) => v.name === r.name)) { wrong('that is the name of a version they made; give yours another'); continue; }
        const got = flowDrawn(stored, r.name, r.flow, flows, edit?.flow);
        if (Array.isArray(got)) got.forEach(wrong);
        else {
          const { undrawn, ...v } = got;
          undrawn.forEach(wrong);
          flows.push({ name: r.name, ...v });
        }
        continue;
      }
      if (screen && !planned(screen) && !stored.map.nodes.some((n) => n.id === screen)) {
        wrong(`there is no screen \`${screen}\`; leave \`screen\` out for one the app doesn't have`);
        continue;
      }
      const start = r.from ? (drew.find((v) => v.name === r.from) ?? versionNamed(mapId, r.from, screen))?.sketch : planned(screen)?.screen.drawing;
      if (r.from && !start) {
        wrong(`there is no version called "${r.from}" to start from`);
        continue;
      }
      const got = d.drawings.version(mapId, r, start, lookAt(stored, screen, edit?.flow));
      if (Array.isArray(got)) got.forEach(wrong);
      else drew.push({ name: r.name, screen, sketch: got });
    }
    await tryOut(mapId, edit?.flow, drew, flows, problems);
    const again = (v: UxVersion) => drew.some((x) => x.name === v.name && x.screen === v.screen);
    if (drew.length || flows.length) change(mapId, (s) => ({ edits: s.edits.map((e) => (e.id === id ? {
      ...e,
      ...(drew.length ? { versions: [...(e.versions ?? []).filter((v) => !again(v)), ...drew] } : {}),
      ...(flows.length ? { flows: [...(e.flows ?? []).filter((v) => !flows.some((x) => x.name === v.name)), ...flows] } : {}),
    } : e)) }));
    // More said about a new screen, and one drawing of it back: that is how it looks in that version now.
    for (const screen of new Set(drew.map((v) => v.screen))) {
      const of = drew.filter((v) => v.screen === screen);
      const at = planned(screen);
      if (at && of.length === 1) setNew(mapId, at.flow, screen!, { drawing: of[0]!.sketch });
    }
    const now = flowOf(stored.map);
    for (const v of flows) sizes.push(...sizeLines(stored, v));
    return { problems, shown: [...flows.map((v) => `Compared with the flow as it is, "${v.name}" says: ${changeLines(now, v.change).join('; ') || 'the same screens in the same order'}.`), ...sizes] };
  }
  const asSeen = (id: string, name: string, v: string, s: Sketch, look: Pick<AppLook, 'frame'>): ToSee => ({ id, name, v, ...sizeOf(look, s), live: !!s.script });
  /**
   * Opens what has a script, or no height yet, before anyone sees it. How tall it is is kept; one whose script doesn't run
   * isn't shown, and goes back to the agent with why.
   */
  async function tryOut(mapId: string, on: string | undefined, drew: UxVersion[], flows: FlowVersion[], problems: string[]) {
    const stored = need(mapId);
    const needs = (s: Sketch | undefined): s is Sketch => !!s && (!!s.script || tallnessUnknown(s));
    const done = (s: Sketch, t: Tried): Sketch => (s.size || s.frame === 'plain' ? { ...s, size: { width: sizeOf({ frame: 'plain' }, s).width, height: Math.min(2400, Math.max(40, s.size?.height ?? 0, t.height)) } } : s);
    const one = async (values: Values, all: { sketch: Sketch; look: AppLook | undefined; took: (s: Sketch) => void; failed: (why: string[]) => void }[]) => {
      const look = (x: { look: AppLook | undefined }) => x.look ?? d.drawings.keep(mapId);
      const see = all.flatMap((x, i) => { const v = d.drawings.name(mapId, x.sketch, x.look); return v ? [asSeen(String(i), '', v, x.sketch, look(x)!)] : []; });
      const got = see.length ? await d.tries(see, values).catch(() => null) : null;
      if (got) all.forEach((x, i) => { const t = got.get(String(i)); if (t?.problems.length) x.failed(t.problems); else if (t) x.took(done(x.sketch, t)); });
    };
    await Promise.all([
      ...flows.map((v) => one(v.board?.values ?? {}, v.change.add.filter((s) => needs(s.drawing)).map((s) => ({
        sketch: s.drawing!, look: ownLook(stored, v),
        took: (to: Sketch) => { s.drawing = to; },
        failed: (why: string[]) => {
          const had = newScreen(stored, s.id, v.name)?.screen.drawing;
          if (had && !sameValue(had, s.drawing)) s.drawing = had; else delete s.drawing;
          problems.push(...why.map((w) => `"${v.name}": \`${s.id}\`: ${w}`));
        },
      })))),
      one(flowNamed(stored, on)?.board?.values ?? {}, drew.filter((v) => needs(v.sketch)).map((v) => ({
        sketch: v.sketch, look: lookAt(stored, v.screen, on),
        took: (to: Sketch) => { v.sketch = to; },
        failed: (why: string[]) => { drew.splice(drew.indexOf(v), 1); problems.push(...why.map((w) => `"${v.name}": ${w}`)); },
      }))),
    ]);
  }
  /** How large the frames of a version came out, and which of those that were placed are on top of each other. */
  function sizeLines(stored: StoredMap, v: FlowVersion): string[] {
    const set = d.drawings.keep(stored.meta.id);
    const look = ownLook(stored, v) ?? set;
    if (!look) return [];
    const sizes = new Map([...Object.entries(set?.screens ?? {}).map(([id, s]) => [id, sizeOf(set!, s)] as const), ...v.change.add.map((s) => [s.id, sizeOf(look, s.drawing ?? {})] as const)]);
    const own = v.change.add.filter((s) => s.drawing?.frame === 'plain' || (look.frame === 'plain' && s.drawing));
    const over = v.board?.at ? overlaps(v.board.at, sizes) : [];
    return [
      ...(own.length ? [`Sizes in "${v.name}", as they came out: ${own.map((s) => `\`${s.id}\` ${sizes.get(s.id)!.width}×${sizes.get(s.id)!.height}`).join(', ')}.`] : []),
      ...(over.length ? [`On top of each other in "${v.name}" (the name under a frame takes 48 more): ${over.map(([a, b]) => `\`${a}\` and \`${b}\``).join('; ')}. Give them other places in \`at\`.`] : []),
    ];
  }
  /** Pictures of drawings the agent asks to see: those of a version, or the app's own. */
  async function see(mapId: string, raw: unknown): Promise<Looked> {
    const what = RawLook.safeParse(raw);
    if (!what.success) return { problem: what.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    const { version, screens, do: steps } = what.data;
    const stored = need(mapId);
    const names = new Map(stored.map.nodes.map((n) => [n.id, n.name]));
    const all = saved(stored).edits.flatMap((e) => (e.versions ?? []).map((v) => ({ ...v, flow: e.flow }))).reverse();
    const found: ToSee[] = [];
    const among: ToSee[] = [];
    const add = (id: string, name: string, s: Sketch | undefined, look: AppLook | undefined, wanted = true) => {
      const v = s && d.drawings.name(mapId, s, look);
      if (v) (wanted ? found : among).push(asSeen(id, name, v, s, look ?? d.drawings.keep(mapId)!));
    };
    const wants = (id: string | null) => !screens?.length || (!!id && screens.includes(id));
    const flow = flowNamed(stored, version);
    if (flow) for (const s of flow.change.add) add(s.id, `"${s.name}" (\`${s.id}\`)`, s.drawing, ownLook(stored, flow), wants(s.id));
    else if (version) {
      const mine = all.filter((v, i) => v.name === version && all.findIndex((x) => x.name === v.name && x.screen === v.screen) === i);
      for (const v of mine) if (wants(v.screen)) add(v.screen ?? 'new', `"${v.name}"${v.screen ? ` of \`${v.screen}\`` : ''}`, v.sketch, lookAt(stored, v.screen, v.flow));
    }
    // Without a version, the app as it is drawn; and the app's own screens in a version of its flow, when they are asked for.
    if (!version || (flow && screens?.length)) for (const [id, s] of Object.entries(d.drawings.keep(mapId)?.screens ?? {})) if (wants(id)) add(id, `"${names.get(id) ?? id}" (\`${id}\`)`, s, undefined);
    const values = (flow ?? { board: saved(stored).board }).board?.values ?? {};
    if (found.length) return d.see(found, { values, among, ...(steps?.length ? { do: steps } : {}) });
    const there = [...new Set([...flowsIn(stored), ...all].map((v) => `"${v.name}"`))];
    return { problem: `There is no drawing to look at ${version ? `in "${version}"` : 'yet'}${screens?.length ? ` of ${screens.join(', ')}` : ''}.${there.length ? ` Versions there are: ${there.join(', ')}.` : ' Draw with evoke_draw first.'}` };
  }

  /** What the code was just made to look like: the versions the agent says it built, or the only one it drew of a screen whose code it changed. */
  function builtAs(mapId: string, edit: UxEdit, raw: RawDrawings | undefined, written: readonly Written[], had: DrawingSet | null): Record<string, Sketch> {
    const out: Record<string, Sketch> = {};
    const mark = (v: UxVersion & { turn: string }) => {
      change(mapId, (s) => ({ edits: s.edits.map((e) => (e.id === v.turn ? { ...e, versions: e.versions?.map((x) => (x.name === v.name && x.screen === v.screen ? { ...x, built: edit.id } : x)) } : e)) }));
    };
    for (const s of raw?.screens ?? []) {
      const v = s.from ? versionNamed(mapId, s.from, s.screen) : undefined;
      if (!v) continue;
      out[s.screen] = v.sketch;
      mark(v);
    }
    const files = new Set(written.map((w) => w.file));
    const drew = saved(need(mapId)).edits.find((e) => e.id === edit.id)?.versions ?? [];
    for (const v of drew) {
      const screen = v.screen;
      if (!screen || out[screen] || drew.filter((x) => x.screen === screen).length > 1 || !had?.screens[screen]?.files.some((f) => files.has(f))) continue;
      // What it says about that screen itself goes before the drawing it showed on the way.
      if (!raw?.screens.some((s) => s.screen === screen)) out[screen] = v.sketch;
      mark({ ...v, turn: edit.id });
    }
    return out;
  }

  const unconfirmed = (map: CodeMap): Set<string> => {
    const r = check(map, d.root);
    return new Set([...Object.entries(r.nodes), ...Object.entries(r.edges)].filter(([, c]) => c.status === 'unconfirmed').map(([id]) => id));
  };

  /** Brings the flow up to the code after a change. `built`: the version of it that was built. Whether the flow now shows it. */
  async function follow(mapId: string, then: Stood | null, written: readonly Written[], built: FlowVersion | null, moved: boolean, on: PointedAt | null, session: string | null, job: Job): Promise<boolean> {
    const start = need(mapId);
    let map = start.map;
    let off = unconfirmed(map);
    if (off.size && then) {
      const repo = createRepoReader(d.root);
      const moved = parseMap(reanchor(map, off, (f) => { const b = heldThen(d.root, then, f); return b ? b.toString('utf8') : null; }, (f) => repo.text(f)));
      const left = moved.ok ? unconfirmed(moved.map) : off;
      if (moved.ok && left.size < off.size) {
        map = moved.map;
        off = left;
      }
    }
    const put = (next: CodeMap) => {
      const latest = need(mapId);
      // A box drawn again comes without its picture: it keeps the one it has, and live.ts takes it again if it changed.
      const has = new Map(latest.map.nodes.map((n) => [n.id, n.screen]));
      const drawn = { ...next, nodes: next.nodes.map((n) => { const { screen: _, ...rest } = n; const kept = has.get(n.id); return kept ? { ...rest, screen: kept } : rest; }) };
      const now = { ...latest, map: drawn };
      d.store.save(now);
      d.publish(now);
      tell(mapId);
    };
    if (map !== start.map) put(map);
    // The flow quotes what was clicked ("taps Finish booking"), which may say something else now.
    const quoted = on && on.text.length > 2 ? [...map.nodes.map((n) => [n.id, n.name]), ...map.edges.map((e) => [e.id, e.label])].filter(([, words]) => words!.toLowerCase().includes(on.text.toLowerCase())).map(([id]) => id!) : [];
    // Nothing was in the code before: what was written may be the first of it.
    if (!off.size && !built && !moved && !quoted.length && map.nodes.length) return true;

    job.status('Bringing the flow up to date');
    const flow = flowOf(start.map);
    let prompt = redrawPrompt({ map, report: check(map, d.root), written: written.map((w) => w.file), built: built && { lines: linesOf(flow, built), add: built.change.add }, quoted, moved });
    let best: { map: CodeMap; off: number } | null = null;
    let resume = session;
    for (let attempt = 0; attempt < 3; attempt++) {
      const res = await d.agent({ prompt, label: 'Bringing the flow of screens up to the code', schema: FLOW_PATCH_SCHEMA, cwd: d.root, resume, model: d.model, onProgress: job.onProgress, signal: job.signal });
      spend(mapId, res.cost, res.sessionId);
      resume = res.sessionId;
      const patched = applyPatch(map, res.output);
      const problems = patched.ok ? [] : [...patched.problems];
      if (patched.ok) {
        const left = unconfirmed(patched.map);
        if (!best || left.size < best.off) best = { map: patched.map, off: left.size };
        if (!left.size) break;
        const r = check(patched.map, d.root);
        for (const [id, c] of [...Object.entries(r.nodes), ...Object.entries(r.edges)]) if (left.has(id)) problems.push(`${id}: ${c.reasons.join('; ')}`);
      }
      prompt = patchRepairPrompt(problems);
    }
    if (!best || JSON.stringify(best.map) === JSON.stringify(map)) return !built;
    put(best.map);
    return true;
  }

  const aboutOf = (e: Pick<UxEdit, 'box' | 'name' | 'on' | 'showing' | 'flow' | 'place' | 'picked' | 'images' | 'told' | 'set'>): About => ({ ...(e.box ? { screen: e.name } : {}), ...(e.on ? { on: e.on } : {}), ...(e.showing ? { version: e.showing } : {}), ...(e.flow ? { flow: e.flow } : {}), ...(e.place ? { place: e.place.text } : {}), ...(e.picked ? { picked: e.picked } : {}), ...(e.images ? { images: e.images } : {}), ...(e.told ? { told: e.told } : {}), ...(e.set ? { set: e.set } : {}) });
  /** What the agent is asked for a message: what was said, about what, and the conversation it is part of. */
  function messagePrompt(mapId: string, edit: UxEdit, had: DrawingSet | null, undo: boolean): string {
    const stored = need(mapId);
    const flow = flowOf(stored.map);
    const node = stored.map.nodes.find((n) => n.id === edit.box);
    const got = node?.screen?.kind === 'capture' && node.screen.capture ? readCapture(d.root, node.screen.capture) : null;
    const nameOf = (id: string | null) => (id ? flow.screens.find((s) => s.id === id) ?? newScreen(stored, id)?.screen : undefined)?.name;
    const before = saved(stored).edits.slice(0, saved(stored).edits.findIndex((e) => e.id === edit.id)).filter((e) => e.status !== 'waiting' && e.status !== 'working');
    const earlier = before.slice(-6).map((e): Turn => ({
      ...aboutOf(e), said: [e.said, ...(e.also ?? []).map((a) => saidAbout(a.said, aboutOf(a)))].join(' / '), reply: e.reply ?? '', changed: !!e.files?.length, undone: e.status === 'undone',
      versions: [...(e.versions ?? []).map((v) => ({ name: v.name, ...(nameOf(v.screen) ? { screen: nameOf(v.screen)! } : {}) })), ...(e.flows ?? []).map((v) => ({ name: v.name, flow: true }))],
    }));
    const drew = before.findLast((e) => e.versions?.length);
    const showing = edit.showing ? versionNamed(mapId, edit.showing, edit.box) : undefined;
    const inPlay = showing ? [showing] : drew && drew === before.at(-1) ? drew.versions!.filter((v) => !isBuilt(v, before)) : [];
    const open = newScreen(stored, edit.box, edit.flow);
    // Theirs, those there are to choose from, and the one on show, whatever turn it is from.
    const yours = saved(stored).yours.filter((v) => !spent(flow, v));
    const on = flowNamed(stored, edit.flow);
    const flows = [...new Set([...(on ? [on] : []), ...yours, ...(offering(before)?.flows ?? [])])];
    return chatPrompt({
      map: stored.map, flow, said: edit.said, about: aboutOf(edit), screen: edit.box ? { id: edit.box, name: edit.name } : null,
      address: got?.ok && got.capture.source.kind === 'app' ? got.capture.source.path : null,
      earlier, ...(saved(stored).board ? { board: saved(stored).board } : {}),
      flows: flows.map((v) => ({ name: v.name, theirs: yours.includes(v), onShow: v === on, ...(ownLook(stored, v) ? { look: true } : {}), lines: linesOf(flow, v), ...(v.board ? { board: v.board } : {}), to: withChange(flow, v.change), add: v.change.add.map((s) => (v === on && s.id !== edit.box ? s : { ...s, drawing: undefined })) })), edits: d.edits, set: inLook(lookAt(stored, edit.box, edit.flow), had), drawn: (!!had || !stored.map.nodes.length) && !shown(stored), mapId, undo, untitled: !stored.map.nodes.length && !stored.meta.title,
      images: saved(stored).edits.some((e) => e.images || e.also?.some((a) => a.images)),
      others: d.flows().filter((f) => f.id !== mapId).slice(0, 30),
      versions: [
        ...(open?.screen.drawing ? [{ name: `${edit.name}, as it is drawn`, screen: edit.box!, sketch: open.screen.drawing }] : []),
        ...inPlay.map((v) => ({ name: v.name, ...(v.screen ? { screen: v.screen } : {}), sketch: v.sketch })),
      ],
    });
  }

  async function run(mapId: string, edit: UxEdit) {
    working = mapId;
    const stored = need(mapId);
    const then = rememberTree(d.root);
    const node = stored.map.nodes.find((n) => n.id === edit.box);
    const shot = node?.screen?.kind === 'capture' ? node.screen.capture : undefined;
    const had = d.drawings.keep(mapId);
    /** There is a look to draw in, or it is being made here. */
    const draws = !!had || !stored.map.nodes.length;
    const now = d.drawings.state(mapId)?.screens ?? {};
    const fresh = Object.entries(now).filter(([, s]) => !s.stale).map(([id]) => id);
    const drawnBefore = node && !shot ? now[node.id]?.v : undefined;
    setEdit(mapId, edit.id, { status: 'working', ...(shot ? { before: shot } : {}), ...(drawnBefore ? { drawnBefore } : {}) });
    const label = edit.said;
    const job = d.begin(mapId, label, then);
    const began = Date.now();
    let error: string | undefined;
    let session = sessionOf(stored);
    let again: string[] = [];
    let opened = false;
    /** Keeps what Undo needs, and says which files were written. */
    const wrote = (): Written[] => {
      const written = then ? writtenSince(d.root, then) : [];
      if (written.length && then?.commit) memory.set(edit.id, { written, map: stored.map, yours: saved(stored).yours, board: saved(stored).board, drawings: had });
      return written;
    };
    // Where nothing is an app's screen, what is drawn is likely to be tried: that starts at once when it comes.
    if (!flowOf(stored.map).screens.length || flowNamed(stored, edit.flow)?.change.add.some((s) => s.drawing?.script)) d.warm();
    try {
      const draw = async (raw: unknown): Promise<Drew> => {
        const read = RawVersions.safeParse(raw);
        return read.success ? await drawVersions(mapId, edit.id, read.data) : { problems: read.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || 'versions'}: ${i.message}`), shown: [] };
      };
      const made = await make(mapId, messagePrompt(mapId, edit, had, !!then?.commit), label, session, job, draws ? draw : undefined, draws ? (what) => see(mapId, what) : undefined);
      session = made.session;
      let reply = made.reply;
      const untitled = need(mapId);
      if (made.title && !untitled.meta.title) {
        const next = { ...untitled, meta: { ...untitled.meta, title: made.title } };
        d.store.save(next);
        d.publish(next);
      }
      setEdit(mapId, edit.id, { reply });
      const wrong = made.versions.length && draws ? (await drawVersions(mapId, edit.id, made.versions)).problems : [];
      if (wrong.length) {
        const r = await d.agent({ prompt: versionsAgainPrompt(wrong), label, schema: DESIGN_REPORT_SCHEMA, cwd: d.root, resume: session, model: d.model, onProgress: job.onProgress, signal: job.signal });
        spend(mapId, r.cost, r.sessionId);
        session = r.sessionId ?? session;
        const raw = RawDesignReport.safeParse(r.output);
        const left = raw.success && raw.data.versions?.length ? (await drawVersions(mapId, edit.id, raw.data.versions)).problems : wrong;
        if (left.length) reply += '\n\nNot everything drawn for this could be shown.';
      }
      const written = wrote();
      setEdit(mapId, edit.id, { files: written.map((w) => w.file) });
      // Which version of the flow the code has now: the one it names, or the one they said to go with. Where
      // nothing says what was written (a big folder without git), only what it names.
      const names = typeof made.flow === 'string' ? made.flow : edit.go && written.length ? edit.flow : undefined;
      const built = (written.length || !then ? flowNamed(need(mapId), names) : null) ?? null;
      if (written.length || (!then && made.flow)) {
        const followed = await follow(mapId, then, written, built, !!made.flow, edit.on ?? null, session, job).catch((err: unknown) => {
          if (job.signal.aborted || err instanceof AgentStopped) throw err;
          return false;
        });
        wrote();
        again = d.drawings.settle(mapId, { fresh, raw: made.drawings, ...(built && !stored.map.nodes.length ? { look: built.look } : {}), built: { ...Object.fromEntries((built?.change.add ?? []).flatMap((s) => (s.drawing ? [[s.id, s.drawing]] : []))), ...builtAs(mapId, edit, made.drawings, written, had) } });
        if (followed && (built || made.flow)) {
          setEdit(mapId, edit.id, { flowed: true });
          // It is the flow now: there is nothing left to choose between.
          if (built) change(mapId, (s) => ({ yours: [], board: built.board, edits: s.yours.some((v) => v.name === built.name) ? s.edits : setTurnFlow(s.edits, built.name, (v) => ({ ...v, built: edit.id })) }));
        }
        if (!followed) reply += '\n\nThe flow here couldn\'t be brought up to date with it.';
      }
      // Nothing says what was written there; what it says looks different is then all there is to go by.
      else if (!then && made.drawings) d.drawings.settle(mapId, { fresh, raw: made.drawings, built: builtAs(mapId, edit, made.drawings, [], had) });
      const other = made.another && d.flows().find((f) => f.id === made.another!.id && f.id !== mapId);
      const what = made.another?.what?.trim();
      let another = other ? { id: other.id, name: other.title } : undefined;
      if (!another && what) {
        try {
          another = { id: d.start(what, edit.images), name: what };
          opened = true;
        } catch { /* its page couldn't be started: the reply stands on its own */ }
      }
      setEdit(mapId, edit.id, { status: 'done', reply, ...(another ? { another } : {}), ms: Date.now() - began });
    } catch (err) {
      const written = wrote();
      error = d.errorText(err, job.signal);
      setEdit(mapId, edit.id, { status: 'failed', reply: `${error}${written.length ? ` What was already changed is still in your code${then?.commit ? '; Undo takes it back' : ''}.` : ''}`, files: written.map((w) => w.file), ms: Date.now() - began });
    }
    // What they said too late for this turn (or to an agent that can't be told in the middle of it) is said next.
    const also = saved(need(mapId)).edits.find((e) => e.id === edit.id)?.also ?? [];
    const late = also.slice(job.heard());
    if (late.length && !error) {
      setEdit(mapId, edit.id, { also: also.slice(0, also.length - late.length) });
      const turns = late.map((a): UxEdit => ({ id: newId('ed'), kind: 'message', ...a, at: Date.now(), status: 'waiting' }));
      for (const t of turns) mine.add(t.id);
      change(mapId, (s) => ({ edits: [...s.edits, ...turns].slice(-MOST_EDITS) }));
      queue.unshift(...turns.map((t) => ({ mapId, edit: t })));
    } else if (late.length) setEdit(mapId, edit.id, { also: also.map((a) => (late.includes(a) ? { ...a, unheard: true as const } : a)) });
    mine.delete(edit.id);
    working = null;
    const next = queue.some((q) => q.mapId === mapId || !d.taken(q.mapId));
    // New screens are pictured before the job is said to be done, so an agent waiting for what comes next gets that.
    const picturing = !error && !next && d.picture(mapId, session, again);
    d.end(mapId, label, { ...(error ? { error } : {}), more: next || picturing || opened });
    tell(mapId);
    pump();
  }

  /** The next change waiting, on any page: they are made in the order they were asked for. */
  const queue: { mapId: string; edit: UxEdit }[] = [];
  function pump() {
    if (working) return;
    const next = queue.find((q) => !d.taken(q.mapId));
    if (!next) return;
    queue.splice(queue.indexOf(next), 1);
    void run(next.mapId, next.edit);
  }
  function ask(mapId: string, edit: UxEdit) {
    mine.add(edit.id);
    change(mapId, (s) => ({ edits: [...s.edits, edit].slice(-MOST_EDITS) }));
    queue.push({ mapId, edit });
    pump();
  }

  return {
    state,
    tell,
    pump,
    /** Changing code right now. */
    working: () => working !== null,
    /** Anything under way that the server shouldn't stop in the middle of. */
    busy: () => working !== null || queue.length > 0 || aside > 0,
    /** Captures something here still shows: the pictures from before, and those Undo brings back. */
    uses(capture: string): boolean {
      return [...memory.values()].some((m) => m.map.nodes.some((n) => n.screen?.capture === capture));
    },

    /** Something the person says: heard by the agent at its next step when it is at work here, else a turn of its own. */
    message(mapId: string, body: { box?: unknown; on?: unknown; showing?: unknown; flow?: unknown; place?: unknown; picked?: unknown; images?: unknown; told?: unknown; set?: unknown; go?: unknown; said?: unknown }) {
      const stored = need(mapId);
      const said = short(body.said, SAID_MAX);
      if (!said) throw new UxError(400, 'Say something first.');
      const box = typeof body.box === 'string' && body.box ? body.box : null;
      const flow = flowNamed(stored, short(body.flow, 40))?.name;
      if (body.flow && !flow) throw new UxError(404, 'That version of the flow isn\'t here any more.');
      const name = box ? (flowOf(stored.map).screens.find((s) => s.id === box) ?? newScreen(stored, box, flow)?.screen)?.name : '';
      if (name === undefined) throw new UxError(404, 'That screen isn\'t in the flow any more.');
      const given = body.on && typeof body.on === 'object' ? (body.on as Record<string, unknown>) : null;
      const on = given && short(given.text, 200) ? { tag: short(given.tag, 20) || 'text', text: short(given.text, 200) } : null;
      const showing = short(body.showing, 40);
      const spot = body.place && typeof body.place === 'object' ? (body.place as Record<string, unknown>) : null;
      const at = spot && { after: idOf(spot.after), before: idOf(spot.before) };
      const there = withChange(flowOf(stored.map), flowNamed(stored, flow ?? '')?.change ?? NO_CHANGE);
      const text = at && placeIn(there, at);
      if (at && !text) throw new UxError(409, 'The screen this is about isn\'t in the flow any more.');
      const ids = Array.isArray(body.picked) ? body.picked : [];
      const picked = there.screens.filter((s) => ids.includes(s.id)).map(({ id, name }) => ({ id, name }));
      if (picked.length < new Set(ids).size) throw new UxError(409, 'One of the screens this is about isn\'t in the flow any more.');
      const images = attachedTo(d.root, body.images);
      if (!images) throw new UxError(409, 'A picture you attached isn\'t in the project any more. Attach it again.');
      const told = Array.isArray(body.told) ? body.told.flatMap((t) => short(t, 300) || []).slice(-10) : [];
      const set = showing ? valuesOf(body.set) : null;
      const what = { said, box, name, ...(on ? { on } : {}), ...(showing ? { showing } : {}), ...(flow ? { flow } : {}), ...(at && text ? { place: { ...at, text } } : {}), ...(picked.length ? { picked } : {}), ...(images.length ? { images } : {}), ...(told.length ? { told } : {}), ...(set && Object.keys(set).length ? { set } : {}) };
      const now = working === mapId ? saved(stored).edits.find((e) => e.status === 'working' && mine.has(e.id)) : undefined;
      // What they set since it started isn't in what it was given then.
      const theirs = now && saved(stored).yours.find((v) => v.name === flow);
      const since = theirs ? boardLines(theirs.was, theirs.board, (id) => there.screens.find((s) => s.id === id)?.name ?? id) : [];
      if (now && d.pass(mapId, `${saidAbout(said, aboutOf(what))}${since.length ? ` (In "${flow}" they have: ${since.join('; ')}.)` : ''}`)) return change(mapId, (s) => ({ edits: s.edits.map((e) => (e.id === now.id ? { ...e, also: [...(e.also ?? []), what] } : e)) }));
      ask(mapId, { id: newId('ed'), kind: 'message', ...what, ...(flow && body.go === true ? { go: true as const } : {}), at: Date.now(), status: 'waiting' });
    },

    /** Has a new screen look like one of the versions drawn of it. Nothing is built, so nobody is asked. */
    take(mapId: string, id: string, name: string, flow: string) {
      const stored = need(mapId);
      const v = saved(stored).edits.find((e) => e.id === id)?.versions?.find((x) => x.name === name);
      const at = v && newScreen(stored, v.screen, flow);
      if (!at) throw new UxError(404, 'That screen isn\'t in a version of the flow any more.');
      setNew(mapId, at.flow, at.screen.id, { drawing: v.sketch });
    },

    /** Forget a change that hasn't been started. */
    drop(mapId: string, id: string) {
      const i = queue.findIndex((q) => q.edit.id === id);
      if (i < 0) throw new UxError(409, 'It is being made already.');
      queue.splice(i, 1);
      mine.delete(id);
      change(mapId, (s) => ({ edits: s.edits.filter((e) => e.id !== id) }));
    },

    /** Puts the files a change wrote back as they were, and the flow with them. */
    undo(mapId: string, id: string) {
      const stored = need(mapId);
      const edit = saved(stored).edits.find((e) => e.id === id);
      const m = memory.get(id);
      if (!edit || !m) throw new UxError(404, 'This can\'t be undone here any more. Git still has the code from before.');
      if (working) throw new UxError(409, 'Something is being changed right now. Undo it once that is done.');
      if (!undoable(stored, edit)) throw new UxError(409, 'A later change touched the same files. Undo that one first.');
      const back = takeBack(d.root, m.written);
      if (!back.ok) throw new UxError(409, `It couldn't be undone: ${back.problems.join('; ')}.`);
      memory.delete(id);
      d.drawings.restore(mapId, m.drawings, m.map.nodes.map((n) => n.id));
      // The screens keep the pictures they have (live.ts takes them again), and one that comes back gets its last one.
      const had = new Map(stored.map.nodes.map((n) => [n.id, n.screen]));
      const map: CodeMap = { ...m.map, nodes: m.map.nodes.map((n) => (had.get(n.id) ? { ...n, screen: had.get(n.id) } : n)) };
      const next: StoredMap = { ...stored, map, ux: { board: edit.flowed ? m.board : saved(stored).board, yours: edit.flowed ? [...m.yours, ...saved(stored).yours.filter((v) => !m.yours.some((x) => x.name === v.name))] : saved(stored).yours, edits: saved(stored).edits.map((e) => (e.id === id ? { ...e, status: 'undone' as const } : e)) } };
      d.store.save(next);
      d.publish(next);
      tell(mapId);
      // Built before its drawing was done, a new screen of theirs comes back without one.
      for (const v of next.ux!.yours) for (const s of v.change.add) if (!s.drawing && !drawing.has(drawKey(mapId, v.name, s.id))) void draw(mapId, v.name, s.id);
    },

    /**
     * Changes the flow by hand, in the version that is on show (`on`). One of theirs is changed; the flow as it is and
     * the agent's versions stay as they are, and what they do there starts a version of their own.
     */
    flow(mapId: string, body: Record<string, unknown>) {
      const stored = need(mapId);
      const flow = flowOf(stored.map);
      const on = short(body.on, 40);
      const from = flowNamed(stored, on);
      if (on && !from) throw new UxError(404, 'That version of the flow isn\'t here any more.');
      if (on && saved(stored).edits.some((e) => e.go && e.flow === on && mine.has(e.id))) throw new UxError(409, 'It is being built right now.');
      const place = { after: idOf(body.after), before: idOf(body.before) };
      const [screen, ends] = [String(body.screen ?? ''), { from: String(body.from ?? ''), to: String(body.to ?? '') }];
      let e: FlowEdit;
      if (body.do === 'place') {
        const [x, y] = [Number(body.x), Number(body.y)];
        const at = saidAt(body.at);
        if (!withChange(flow, from?.change ?? NO_CHANGE).screens.some((s) => s.id === screen) || !Number.isFinite(x) || !Number.isFinite(y)) throw new UxError(409, 'That isn\'t on the canvas any more.');
        return byHand(mapId, on, (b) => ({ ...b, at: { ...at, ...b.at, [screen]: { x: Math.round(x), y: Math.round(y) } } }));
      }
      switch (body.do) {
        case 'move': e = { do: 'move', screen, ...place }; break;
        case 'remove': case 'restore': e = { do: body.do, screen }; break;
        case 'connect': case 'disconnect': e = { do: body.do, ...ends }; break;
        default: throw new UxError(400, 'Say what to change in the flow.');
      }
      const next = edited(flow, from?.change ?? NO_CHANGE, e);
      if (typeof next === 'string') throw new UxError(409, next);
      const { yours } = saved(stored);
      const { own, name } = theirName(stored, on);
      const board = from ? from.board : saved(stored).board;
      const was = own ? from!.was : board;
      const now: FlowVersion = { name, change: next, ...(from?.look ? { look: from.look } : {}), ...(board ? { board } : {}), ...(was ? { was } : {}) };
      const left = isNothing(flow, next) && sameValue(board ?? {}, was ?? {});
      change(mapId, () => ({ yours: left ? yours.filter((v) => v.name !== name) : own ? yours.map((v) => (v.name === name ? now : v)) : [...yours, now] }));
      return left ? null : name;
    },
    /** What they set by operating a frame of the version on show, or of the flow as it is: theirs, like anything changed by hand. The version it is in now. */
    set(mapId: string, body: Record<string, unknown>): string {
      const values = valuesOf(body.values);
      if (!values) throw new UxError(400, 'That can\'t be kept: it is too much, or not plain values.');
      const next = (b: Board): Board => ({ ...b, values: mergeValues(b.values ?? {}, values) });
      if (!valuesOf(next(boardOn(need(mapId), short(body.on, 40))).values)) throw new UxError(413, 'That is too much for the frames to share.');
      return byHand(mapId, short(body.on, 40), next);
    },
    /** Say something else about a new screen in a version of the flow; it is drawn again. */
    describe(mapId: string, body: Record<string, unknown>) {
      const at = newScreen(need(mapId), short(body.screen, 80), short(body.flow, 40));
      if (!at) throw new UxError(404, 'That screen isn\'t in a version of the flow any more.');
      setNew(mapId, at.flow, at.screen.id, { name: short(body.name, 60) || at.screen.name, about: short(body.about, 1000), drawing: undefined });
      void draw(mapId, at.flow, at.screen.id, at.screen.drawing);
    },
    /** Throw one of their own versions away. */
    discard: (mapId: string, name: string) => change(mapId, (s) => ({ yours: s.yours.filter((v) => v.name !== name) })),
  };

  /** Where every frame stands, as the page says when the first one is moved by hand: the others stay where they are. */
  function saidAt(raw: unknown): NonNullable<Board['at']> {
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(Object.entries(raw as Record<string, { x?: unknown; y?: unknown }>).slice(0, 500).flatMap(([id, p]) => (Number.isFinite(p?.x) && Number.isFinite(p?.y) ? [[id, { x: Math.round(p.x as number), y: Math.round(p.y as number) }]] : [])));
  }
  function boardOn(stored: StoredMap, on: string): Board {
    const from = flowNamed(stored, on);
    if (on && !from) throw new UxError(404, 'That version isn\'t here any more.');
    return (from ? from.board : saved(stored).board) ?? {};
  }
  /** The version of theirs that what they do on this one goes into: itself when it is theirs, else a new one. */
  function theirName(stored: StoredMap, on: string): { own: boolean; name: string } {
    const { yours } = saved(stored);
    const own = yours.some((v) => v.name === on);
    let name = own ? on : 'Yours';
    for (let n = 2; !own && flowNamed(stored, name); n++) name = `Yours ${n}`;
    if (!own && yours.length >= MOST_YOURS) throw new UxError(409, 'There are a lot of your own versions here. Throw one away first.');
    return { own, name };
  }
  /** Changes what frames share, or where they stand, in a version of theirs. */
  function byHand(mapId: string, on: string, how: (b: Board) => Board): string {
    const stored = need(mapId);
    const was = boardOn(stored, on);
    if (saved(stored).edits.some((e) => e.go && (e.flow ?? '') === on && mine.has(e.id))) throw new UxError(409, 'It is being built right now.');
    const from = flowNamed(stored, on);
    const { own, name } = theirName(stored, on);
    const board = how(was);
    change(mapId, (s) => ({ yours: own ? s.yours.map((v) => (v.name === name ? { ...v, board } : v)) : [...s.yours, { name, change: from?.change ?? NO_CHANGE, ...(from?.look ? { look: from.look } : {}), board, was }] }));
    return name;
  }

  /** Draws a new screen as it would look in the app, from what was said about it and the screens beside it. */
  async function draw(mapId: string, flow: string, id: string, now?: Sketch) {
    const mark = {};
    const key = drawKey(mapId, flow, id);
    const set = (what: Partial<NewScreen>) => {
      const at = d.store.get(mapId);
      if (drawing.get(key) === mark && at && flowNamed(at, flow)?.change.add.some((s) => s.id === id)) setNew(mapId, flow, id, what);
    };
    const stored = need(mapId);
    const v = flowNamed(stored, flow);
    const step = v?.change.add.find((s) => s.id === id);
    if (!v || !step) return;
    drawing.set(key, mark);
    set({ drawn: 'working' });
    aside++;
    try {
      const flowThen = withChange(flowOf(stored.map), v.change);
      const ways = flowThen.arrows.flatMap((a) => (a.to === id ? [a.from] : a.from === id ? [a.to] : []));
      const beside = flowThen.screens.filter((n) => ways.includes(n.id)).slice(0, 3).map((n) => ({ id: n.id, name: n.name }));
      const own = ownLook(stored, v);
      const set0 = inLook(own, d.drawings.keep(mapId));
      // Those beside it can be new too.
      const look = set0 && { ...set0, screens: { ...set0.screens, ...Object.fromEntries(v.change.add.flatMap((s) => (s.drawing ? [[s.id, { html: s.drawing.html, files: [], print: '', notFound: [] }]] : []))) } };
      const r = await d.agent({ prompt: drawPlannedPrompt({ id, name: step.name, about: step.about, set: look, beside, now }), label: `Drawing "${step.name}"`, schema: DRAWINGS_SCHEMA, cwd: d.root, resume: null, model: d.model, ...(look ? { tools: [] } : {}) });
      spend(mapId, r.cost, null);
      const sketch = d.drawings.planned(mapId, id, RawDrawings.parse(r.output), own);
      set(sketch ? { drawing: sketch } : { drawn: 'failed' });
    } catch {
      set({ drawn: 'failed' });
    } finally {
      aside--;
      if (drawing.get(key) === mark) drawing.delete(key);
    }
  }
}
export type Ux = ReturnType<typeof createUx>;
