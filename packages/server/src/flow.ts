// A design map's flow (ux.ts): the screens and how a person gets from one to the next, and versions of it: the flow as it
// could be, drawn by the agent or by the person on the canvas. Nobody says what a version changes: it is a flow, and
// what is new, moved or gone in it is worked out here, against the flow as the code has it. It is kept as that
// difference, so it still lies right over the flow when the code changes underneath it.
import type { CodeMap } from '@illuminate/core';
import type { Sketch } from './drawings';

export type FlowScreen = {
  id: string;
  name: string;
  /** What the person does or sees there, in a sentence. */
  about: string;
  kind: string;
  branch: string | null;
  /** In a version: what it does with this screen. */
  mark?: 'new' | 'moved' | 'gone';
};
export type FlowArrow = { id: string; from: string; to: string; label: string; branch: string | null; mark?: 'new' | 'gone' };
export type Flow = { screens: FlowScreen[]; arrows: FlowArrow[] };
type Way = { from: string; to: string };

/** A screen the app doesn't have. It keeps its id once it is built. */
export type NewScreen = { id: string; name: string; about: string; branch: string | null; /** How it would look. */ drawing?: Sketch; drawn?: 'working' | 'failed' };
/** What a version of the flow changes in it. */
export type FlowChange = {
  add: NewScreen[];
  gone: string[];
  link: (Way & { label: string; branch: string | null })[];
  /** Ways that aren't there any more. One that is in `link` too only says something else. */
  cut: Way[];
  /** Screens dragged somewhere else by hand, so that of two that changed places the one they took hold of is the one that moved. */
  moved?: string[];
  /** Screens that are on another way now. */
  ways?: Record<string, string | null>;
};
export const NO_CHANGE: FlowChange = { add: [], gone: [], link: [], cut: [] };

const same = (a: Way, b: Way) => a.from === b.from && a.to === b.to;
const inThe = (list: readonly Way[], w: Way) => list.some((x) => same(x, w));
const plain = (s: string) => s.toLowerCase().replace(/[“”"'’\s]+/g, ' ').trim();

/** The flow as the code has it: every screen (and choice) on the map and the arrows between them. */
export function flowOf(map: CodeMap): Flow {
  const nodes = map.nodes.filter((n) => !n.removed && !n.proposed);
  const ids = new Set(nodes.map((n) => n.id));
  return {
    screens: nodes.map((n) => ({ id: n.id, name: n.name, about: n.explain?.concept ?? '', kind: n.kind, branch: n.branch ?? null })),
    arrows: map.edges.filter((e) => !e.removed && !e.proposed && ids.has(e.from) && ids.has(e.to) && e.from !== e.to).map((e) => ({ id: e.id, from: e.from, to: e.to, label: e.label, branch: e.branch ?? null })),
  };
}

// ---------------------------------------------------------------- a version, over the flow as it is
/** The version as a flow. `all`: with the screens it takes out still in their place. */
function lay(flow: Flow, c: FlowChange, all: boolean): Flow {
  const gone = new Set(c.gone);
  const had = new Set(flow.screens.map((s) => s.id));
  // Built meanwhile, a new screen is one of the app's own.
  const add = c.add.filter((s) => !had.has(s.id));
  const there = new Set([...flow.screens.filter((s) => !gone.has(s.id)), ...add].map((s) => s.id));
  const stays = flow.arrows.filter((a) => there.has(a.from) && there.has(a.to) && !inThe(c.cut, a));
  const link = c.link.filter((l) => there.has(l.from) && there.has(l.to) && !inThe(stays, l));
  const arrows: FlowArrow[] = [...stays, ...link.map((l, i) => ({ ...l, id: `to-${l.from}-${l.to}-${i}`, mark: 'new' as const }))];
  const screens: FlowScreen[] = flow.screens.filter((s) => all || !gone.has(s.id)).map((s) => (c.ways && s.id in c.ways ? { ...s, branch: c.ways[s.id]! } : s));
  // Written next to its neighbour, so the page draws it there.
  for (const s of add) {
    const after = screens.findIndex((x) => arrows.some((a) => a.to === s.id && a.from === x.id));
    const before = screens.findIndex((x) => arrows.some((a) => a.from === s.id && a.to === x.id));
    screens.splice(after >= 0 ? after + 1 : before >= 0 ? before : screens.length, 0, { id: s.id, name: s.name, about: s.about, kind: 'screen', branch: s.branch, mark: 'new' });
  }
  return { screens, arrows };
}
/** The flow as the version has it. */
export const withChange = (flow: Flow, c: FlowChange): Flow => lay(flow, c, false);

/** Where each screen leads, however many steps on. */
function reach(arrows: readonly Way[]): (from: string, to: string) => boolean {
  const known = new Map<string, Set<string>>();
  return (from, to) => {
    let all = known.get(from);
    if (!all) {
      all = new Set<string>();
      const todo = [from];
      for (const at of todo) for (const a of arrows) if (a.from === at && !all.has(a.to)) { all.add(a.to); todo.push(a.to); }
      known.set(from, all);
    }
    return all.has(to);
  };
}

/** The screens that come somewhere else in the order: as few as explain it, the ones dragged first. */
function movedIn(flow: Flow, to: Flow, dragged: readonly string[]): Set<string> {
  const moved = new Set<string>();
  const both = flow.screens.filter((s) => to.screens.some((x) => x.id === s.id)).map((s) => s.id);
  const [was, is] = [reach(flow.arrows), reach(to.arrows)];
  const first = (r: typeof was, a: string, b: string) => r(a, b) && !r(b, a);
  const turned = both.flatMap((a) => both.filter((b) => first(was, a, b) && first(is, b, a)).map((b) => [a, b] as const));
  const ways = (f: Flow, id: string) => f.arrows.filter((a) => a.from === id || a.to === id).map((a) => `${a.from}>${a.to}`).sort().join();
  for (const id of dragged) if (both.includes(id) && ways(flow, id) !== ways(to, id)) moved.add(id);
  for (;;) {
    const left = turned.filter((p) => !p.some((id) => moved.has(id)));
    if (!left.length) return moved;
    const times = (id: string) => left.filter((p) => p.includes(id)).length;
    moved.add(both.reduce((a, b) => (times(b) > times(a) ? b : a)));
  }
}

/** The version as it is shown: what it adds and moves marked, and what it takes out still there to be seen. */
export function shownIn(flow: Flow, c: FlowChange): Flow {
  const to = withChange(flow, c);
  const all = lay(flow, c, true);
  const live = new Set(to.screens.map((s) => s.id));
  const moved = movedIn(flow, to, c.moved ?? []);
  const [now, kept] = [reach(to.arrows), reach(to.arrows.filter((a) => !a.mark))];
  // One that was only led round something new, or turned round, is told by what is there instead.
  const instead = (a: string, b: string) => now(a, b) && !kept(a, b);
  const lost = flow.arrows.filter((a) => !inThe(to.arrows, a) && (!live.has(a.from) || !live.has(a.to) || !(instead(a.from, a.to) || instead(a.to, a.from))));
  return {
    screens: all.screens.map((s) => (!live.has(s.id) ? { ...s, mark: 'gone' as const } : moved.has(s.id) ? { ...s, mark: 'moved' as const } : s)),
    arrows: [...to.arrows, ...lost.map((a) => ({ ...a, mark: 'gone' as const }))],
  };
}

/** What makes the one flow the other. `known`: the new screens in it. */
export function changeOf(flow: Flow, to: { screens: readonly Pick<FlowScreen, 'id' | 'branch'>[]; arrows: readonly (Way & { label?: string; branch?: string | null })[] }, known: readonly NewScreen[] = [], dragged: readonly string[] = []): FlowChange {
  const there = new Set(to.screens.map((s) => s.id));
  const had = new Map(flow.screens.map((s) => [s.id, s]));
  const link: FlowChange['link'] = [];
  const cut: Way[] = [];
  const pairs = to.arrows.filter((a, i) => there.has(a.from) && there.has(a.to) && a.from !== a.to && to.arrows.findIndex((b) => same(a, b)) === i);
  for (const p of pairs) {
    const wanted = to.arrows.filter((a) => same(a, p));
    const now = flow.arrows.filter((a) => same(a, p));
    const [say, says] = [wanted.map((a) => plain(a.label ?? '')).sort(), now.map((a) => plain(a.label)).sort()];
    // Without words of its own, it is the way there is.
    if (now.length && (say.includes('') || say.join('|') === says.join('|'))) continue;
    if (now.length) cut.push({ from: p.from, to: p.to });
    for (const w of wanted) link.push({ from: w.from, to: w.to, label: w.label || 'goes on to', branch: w.branch ?? now[0]?.branch ?? null });
  }
  for (const a of flow.arrows) if (there.has(a.from) && there.has(a.to) && !inThe(pairs, a) && !inThe(cut, a)) cut.push({ from: a.from, to: a.to });
  const ways = Object.fromEntries(to.screens.flatMap((s) => { const was = had.get(s.id); return was && was.branch !== s.branch ? [[s.id, s.branch]] : []; }));
  const moved = dragged.filter((id) => there.has(id) && had.has(id));
  return {
    add: to.screens.flatMap((s) => { const k = had.has(s.id) ? undefined : known.find((x) => x.id === s.id); return k ? [{ ...k, branch: s.branch }] : []; }),
    gone: flow.screens.filter((s) => !there.has(s.id)).map((s) => s.id),
    link, cut, ...(moved.length ? { moved } : {}), ...(Object.keys(ways).length ? { ways } : {}),
  };
}
/** Whether there is nothing left of it: undone by hand, or in the code by now. */
export function isNothing(flow: Flow, c: FlowChange): boolean {
  const to = withChange(flow, c);
  return to.screens.length === flow.screens.length && !to.screens.some((s) => s.mark) && to.arrows.length === flow.arrows.length && !to.arrows.some((a) => a.mark);
}

/** What a version changes in words, for the agent and for the person. */
export function changeLines(flow: Flow, c: FlowChange): string[] {
  const shown = shownIn(flow, c);
  const to = withChange(flow, c);
  const of = (mark: FlowScreen['mark']) => shown.screens.filter((s) => s.mark === mark);
  const name = (id: string) => `"${shown.screens.find((s) => s.id === id)?.name ?? id}"`;
  const where = (id: string) => {
    const into = to.arrows.filter((a) => a.to === id).map((a) => name(a.from));
    const out = to.arrows.filter((a) => a.from === id).map((a) => name(a.to));
    if (into.length === 1 && out.length === 1) return ` between ${into[0]} and ${out[0]}`;
    return `${into.length ? ` after ${into.join(' and ')}` : ''}${out.length ? `${into.length ? ',' : ''} before ${out.join(' and ')}` : ''}`;
  };
  const told = new Set([...of('new'), ...of('moved')].map((s) => s.id));
  // Joined where a screen was taken out from between them.
  const between = new Set([...of('gone'), ...of('moved')].map((s) => s.id));
  const joins = (a: Way) => {
    const todo = [a.from];
    const seen = new Set(todo);
    for (const at of todo) for (const x of flow.arrows) {
      if (x.from !== at || seen.has(x.to)) continue;
      if (x.to === a.to) { if (at !== a.from) return true; continue; }
      if (between.has(x.to)) { seen.add(x.to); todo.push(x.to); }
    }
    return false;
  };
  return [
    ...of('new').map((s) => `Add ${name(s.id)}${where(s.id)}`),
    ...of('moved').map((s) => `Move ${name(s.id)}${where(s.id)}`),
    ...of('gone').map((s) => `Take out ${name(s.id)}`),
    ...shown.arrows.filter((a) => a.mark === 'new' && !told.has(a.from) && !told.has(a.to) && !joins(a)).map((a) => (inThe(flow.arrows, a) ? `${name(a.from)} leads to ${name(a.to)} another way: ${a.label}` : `${name(a.from)} leads to ${name(a.to)}`)),
    ...shown.arrows.filter((a) => a.mark === 'gone' && !between.has(a.from) && !between.has(a.to)).map((a) => `${name(a.from)} no longer leads to ${name(a.to)}`),
  ];
}

/** "between “Pick a time” and “Your details”": where in a flow that is. Null when it is nowhere in it. */
export function placeIn(flow: Pick<Flow, 'screens' | 'arrows'>, at: Place): string | null {
  const name = (id: string | null) => flow.screens.find((s) => s.id === id)?.name;
  const [after, before] = [name(at.after), name(at.before)];
  if ((at.after && !after) || (at.before && !before) || (!after && !before)) return null;
  if (after && before) return `between “${after}” and “${before}”`;
  if (before) return `before “${before}”`;
  return flow.arrows.some((a) => a.from === at.after) ? `on another way from “${after}”` : `after “${after}”`;
}

// ---------------------------------------------------------------- changing it by hand
/** Between which two screens something goes: after one, before the other; at the start, the end or on a way of its own one is missing. */
export type Place = { after: string | null; before: string | null };
export type FlowEdit =
  | ({ do: 'move'; screen: string } & Place)
  | { do: 'remove' | 'restore'; screen: string }
  | ({ do: 'connect' | 'disconnect' } & Way);

type Drawn = { screens: FlowScreen[]; arrows: FlowArrow[] };
/** An arrow drawn by hand: the app's own again, where it had one there. */
const arrow = (flow: Flow, w: Way, label: string, branch: string | null): FlowArrow => flow.arrows.find((a) => same(a, w)) ?? { id: `to-${w.from}-${w.to}`, ...w, label, branch };

/** Takes a screen out and joins what led to it with what it led to. */
function without(flow: Flow, now: Drawn, id: string): Drawn {
  const into = now.arrows.filter((a) => a.to === id);
  const out = now.arrows.filter((a) => a.from === id);
  const arrows = now.arrows.filter((a) => a.to !== id && a.from !== id);
  // Where several ways meet and part again, which would go where isn't ours to say.
  if (into.length === 1 || out.length === 1) for (const i of into) for (const o of out) {
    const w = { from: i.from, to: o.to };
    if (w.from === w.to || inThe(arrows, w)) continue;
    // Where the way splits after it, what the person picks says more than how they got there.
    arrows.push(arrow(flow, w, out.length > 1 ? o.label : i.label, o.branch ?? i.branch));
  }
  return { screens: now.screens.filter((s) => s.id !== id), arrows };
}

/** Puts a screen in at a place, or says why it can't go there. */
function placed(flow: Flow, now: Drawn, screen: FlowScreen, at: Place): Drawn | string {
  const by = new Map(now.screens.map((s) => [s.id, s]));
  const after = at.after ? by.get(at.after) : null;
  const before = at.before ? by.get(at.before) : null;
  if ((at.after && !after) || (at.before && !before)) return 'The screen it would go next to isn\'t there any more.';
  if (!after && !before) return 'Say where in the flow it goes.';
  const between = after && before ? now.arrows.filter((a) => a.from === after.id && a.to === before.id) : [];
  if (after && before && !between.length) return `"${after.name}" doesn't lead to "${before.name}", so nothing can go between them.`;
  // Beside a way that goes on already, it is the start of another one, which goes by its name.
  const taken = !between.length && now.arrows.some((a) => (after ? a.from === after.id : a.to === before!.id));
  const branch = between[0] ? between[0].branch : taken ? screen.name : (after ?? before)!.branch;
  const arrows = now.arrows.filter((a) => !between.includes(a));
  if (after) arrows.push(arrow(flow, { from: after.id, to: screen.id }, between[0]?.label ?? 'goes on to', branch));
  if (before) arrows.push(arrow(flow, { from: screen.id, to: before.id }, 'goes on to', branch));
  return { screens: [...now.screens, { ...screen, branch }], arrows };
}

/** A version with one more thing changed by hand; or why it can't be. */
export function edited(flow: Flow, change: FlowChange, e: FlowEdit): FlowChange | string {
  const now = withChange(flow, change);
  const done = (to: Drawn | string, dragged = change.moved ?? []) => (typeof to === 'string' ? to : changeOf(flow, to, change.add, dragged));
  const at = (id: string) => now.screens.find((s) => s.id === id);
  switch (e.do) {
    case 'move': {
      const screen = at(e.screen);
      if (!screen) return 'That screen isn\'t in the flow any more.';
      if (e.after === e.screen || e.before === e.screen) return 'It is already there.';
      return done(placed(flow, without(flow, now, e.screen), screen, e), [...(change.moved ?? []).filter((id) => id !== e.screen), e.screen]);
    }
    case 'remove':
      if (!at(e.screen)) return 'That screen isn\'t in the flow any more.';
      return now.screens.length > 1 ? done(without(flow, now, e.screen)) : 'It is the only screen there is.';
    case 'restore': {
      const screen = flow.screens.find((s) => s.id === e.screen);
      if (!screen || at(e.screen)) return 'That screen is in the flow.';
      const own = flow.arrows.filter((a) => (a.from === screen.id && at(a.to)) || (a.to === screen.id && at(a.from)));
      // What was only joined because it was gone comes apart again.
      const joined = (a: Way) => !inThe(flow.arrows, a) && own.some((x) => x.from === a.from) && own.some((x) => x.to === a.to);
      return done({ screens: [...now.screens, screen], arrows: [...now.arrows.filter((a) => !joined(a)), ...own] });
    }
    case 'connect': {
      const [from, to] = [at(e.from), at(e.to)];
      if (!from || !to || from === to) return 'Those two screens can\'t be joined.';
      if (inThe(now.arrows, e)) return `"${from.name}" leads to "${to.name}" already.`;
      return done({ ...now, arrows: [...now.arrows, arrow(flow, { from: e.from, to: e.to }, 'goes on to', to.branch ?? from.branch)] });
    }
    case 'disconnect':
      return inThe(now.arrows, e) ? done({ ...now, arrows: now.arrows.filter((a) => !same(a, e)) }) : 'There is no way between those two screens any more.';
  }
}
