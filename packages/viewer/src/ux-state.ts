// What a design page (ux.tsx) knows, and how it changes with what the server says.
import type { JobInfo } from './api';
import { DEFAULT_AGENT } from './asking';
import type { Size } from './ux-flow';
import type { Spot } from './ux-layout';
import type { CheckReport, Flow, FlowView, MapMeta, PageAgent, Pictures, ServerEvent, UxState, UxTurn } from './types';

export type Page = { phase: 'loading' | 'making' | 'ready' | 'failed' | 'missing'; meta: MapMeta | null; question: string; report: CheckReport | null; job: JobInfo | null; error: string | null; ux: UxState | null; pictures: Pictures | null; agent: PageAgent };
export const START: Page = { phase: 'loading', meta: null, question: '', report: null, job: null, error: null, ux: null, pictures: null, agent: DEFAULT_AGENT };

/** Something on a screen they clicked: `i` is its place among the screen's parts. */
export type Pointed = { tag: string; text: string; sample?: boolean; i: number };
/** A version the agent drew, on show in place of its screen (`screen` null: of a screen the app doesn't have). */
export type Showing = { turn: string; name: string; screen: string | null };
type Version = UxTurn['versions'][number];

/**
 * The versions of a screen there are to choose from: those of the last turn that drew any. None once one of them was
 * built, or the screen's code was changed for something said about it later.
 */
export function offered(ux: Pick<UxState, 'edits'>, screen: string): { turn: string; versions: Version[] } | null {
  for (const e of [...ux.edits].reverse()) {
    const mine = e.versions.filter((v) => v.screen === screen && v.v);
    if (mine.length) return mine.some((v) => v.built) ? null : { turn: e.id, versions: mine };
    if (e.box === screen && e.status === 'done' && e.files?.length) return null;
  }
  return null;
}
/** Every version drawn on this page, to tell which are new. */
export const versionsIn = (ux: Pick<UxState, 'edits'> | null): (Showing & { built: boolean })[] =>
  (ux?.edits ?? []).flatMap((e) => e.versions.filter((v) => v.v).map((v) => ({ turn: e.id, name: v.name, screen: v.screen, built: v.built })));
export const sameVersion = (a: Showing, b: Showing) => a.turn === b.turn && a.name === b.name && a.screen === b.screen;

/** A version of the flow on show in its place: one the agent drew in that turn, or (`turn` null) one of theirs. */
export type OnFlow = { turn: string | null; name: string };
type FlowVersion = FlowView & OnFlow;
const drawnIn = (e: UxTurn): FlowVersion[] => e.flows.filter((v) => !v.built).map((v) => ({ ...v, turn: e.id }));
const theirs = (ux: Pick<UxState, 'yours'>): FlowVersion[] => ux.yours.map((v) => ({ ...v, turn: null }));
export const sameFlow = (a: OnFlow, b: OnFlow) => a.turn === b.turn && a.name === b.name;
/** Every version of the flow there is to look at, theirs first. */
export const flowsIn = (ux: Pick<UxState, 'yours' | 'edits'>): FlowVersion[] => [...theirs(ux), ...ux.edits.flatMap(drawnIn)];
/** Those to choose from: theirs, and what was drawn last, or in the turn whose version is on show. */
export function flowsOffered(ux: Pick<UxState, 'yours' | 'edits' | 'offered'>, on: OnFlow | null): FlowVersion[] {
  const turn = on?.turn ?? ux.offered;
  return [...theirs(ux), ...ux.edits.filter((e) => e.id === turn).flatMap(drawnIn)];
}
/** What a screen's drawing is made in: its own frame and size, or those of the others. */
export function sizeIn(ux: Pick<UxState, 'drawings'>, v: Pick<FlowView, 'size' | 'sizes'> | null, id: string): Size | null {
  const all = v?.size ?? ux.drawings;
  const own = v?.sizes[id] ?? ux.drawings?.screens[id]?.size;
  const s = own ?? all;
  return s ? { frame: s.frame, width: s.width, height: s.height } : null;
}
/** Where nothing is in the code yet, a version of the flow is all there is to look at: the first there is to choose from. */
export const firstFlow = (ux: Pick<UxState, 'flow' | 'yours' | 'edits' | 'offered'>): OnFlow | null => {
  const v = ux.flow.screens.length ? undefined : flowsOffered(ux, null)[0] ?? flowsIn(ux).at(-1);
  return v ? { turn: v.turn, name: v.name } : null;
};
/** Where everything is new, saying so on each screen says nothing. */
export const unmarked = (f: Flow): Flow => {
  const plain = <T extends { mark?: string }>(x: T): T => (x.mark === 'new' ? { ...x, mark: undefined } : x);
  return { screens: f.screens.map(plain), arrows: f.arrows.map(plain) };
};
/** One of the project's design pages, in a list of them. `at`: when it was last worked on. */
export type FlowLink = { id: string; title: string; at?: string; making?: true };
export const flowsFrom = (r: { maps: readonly MapMeta[]; making: readonly { id: string; question: string }[] }): FlowLink[] => [
  ...r.making.filter((m) => !r.maps.some((x) => x.id === m.id)).map((m) => ({ id: m.id, title: m.question, making: true as const })),
  ...r.maps.map((m) => ({ id: m.id, title: m.title ?? m.question, at: m.updatedAt })),
];
/** A flow without what a version of it takes out, which is only drawn to be seen gone. */
export const withoutGone = (f: Flow): Flow => ({ screens: f.screens.filter((s) => s.mark !== 'gone'), arrows: f.arrows.filter((a) => a.mark !== 'gone') });

/** What they are about to say something about in the flow: a place in it, or the screens they picked. */
export type Asked = Spot | { picked: readonly string[] };
/** That in words, each screen's name in quotes. */
export function askedText(at: Asked, flow: Flow): string {
  const name = (id: string | null) => `“${flow.screens.find((s) => s.id === id)?.name ?? ''}”`;
  if ('picked' in at) {
    const [n, names] = [at.picked.length, at.picked.map(name)];
    return n === 1 ? names[0]! : `${n} screens: ${n > 4 ? `${names.slice(0, 3).join(', ')} and ${n - 3} more` : names.join(', ')}`;
  }
  if (at.after && at.before) return `Between ${name(at.after)} and ${name(at.before)}`;
  if (at.before) return `Before ${name(at.before)}`;
  return `${flow.arrows.some((a) => a.from === at.after && a.mark !== 'gone') ? 'Another way from' : 'After'} ${name(at.after)}`;
}
/** The same, as a message carries it. */
export const askedBody = (at: Asked) => ('picked' in at ? { picked: at.picked } : { place: { after: at.after, before: at.before } });
/** What they picked once these are too, or no longer: null when nothing is left. */
export function pick(was: Asked | null, ids: readonly string[], toggle: boolean): Asked | null {
  const had = was && 'picked' in was ? was.picked : [];
  const next = toggle ? [...had.filter((id) => !ids.includes(id)), ...ids.filter((id) => !had.includes(id))] : [...new Set([...had, ...ids])];
  return next.length ? { picked: next } : null;
}

/** The page after something happened on the server. */
export function onEvent(p: Page, e: ServerEvent, mapId: string): Page {
  if (e.type === 'agent') return { ...p, agent: e.agent };
  if (e.mapId !== mapId) return p;
  switch (e.type) {
    case 'ux': return { ...p, ux: e.ux };
    case 'map': return { ...p, phase: 'ready', meta: e.meta, question: e.meta.title ?? e.map.question, report: e.report };
    case 'pictures': return { ...p, pictures: e.pictures };
    case 'job':
      if (e.status === 'started') return { ...p, job: { kind: e.job, question: e.question, progress: [], startedAt: e.at ?? Date.now() }, error: null, phase: e.job === 'make' ? 'making' : p.phase, question: p.question || e.question };
      return { ...p, job: null, ...(e.job === 'make' && e.status === 'failed' ? { phase: 'failed' as const, error: e.error ?? 'Something went wrong.' } : {}) };
    case 'progress': return p.job ? { ...p, job: { ...p.job, progress: [...p.job.progress, e.text].slice(-100) } } : p;
    case 'building': return p.job ? { ...p, job: { ...p.job, building: e.building } } : p;
    case 'jobUpdate': return p.job ? { ...p, job: { ...p.job, ...e.change } } : p;
    case 'asking': return p.job ? { ...p, job: { ...p.job, asking: e.asking } } : p;
    default: return p;
  }
}
