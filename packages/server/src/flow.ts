// A design map's flow (ux.ts): the screens and how a person gets from one to the next, and what the person has planned
// to change in it. A plan is a list of steps (add a screen, move one, take one out), kept apart from the map: the map
// always shows the app as its code is, and the steps are laid over it here, by code, each time. They stay a plan until
// the person presses Build.
import type { CodeMap, Screen } from '@illuminate/core';

export type FlowScreen = {
  id: string;
  name: string;
  /** What the person does or sees there, in a sentence. */
  about: string;
  kind: string;
  branch: string | null;
  /** What the plan does with it: a screen to be built, or one put somewhere else. */
  planned?: 'new' | 'moved';
};
export type FlowArrow = { id: string; from: string; to: string; label: string; branch: string | null; /** Only in the plan. */ planned?: true };
export type Flow = { screens: FlowScreen[]; arrows: FlowArrow[] };

/** Between which two screens something goes: after one, before the other; at the start or the end one is missing. */
export type Place = { after: string | null; before: string | null };
export type DrawnElement = NonNullable<Screen['elements']>[number];
export type FlowStep =
  | ({ id: string; kind: 'add'; /** The new screen's id, which it keeps once it's built. */ screen: string; name: string; about: string; /** A rough drawing of it, once there is one. */ drawing?: DrawnElement[]; drawn?: 'working' | 'failed' } & Place)
  | ({ id: string; kind: 'move'; screen: string } & Place)
  | { id: string; kind: 'remove'; screen: string };

/** The flow as the code has it: every screen (and choice) on the map and the arrows between them. */
export function flowOf(map: CodeMap): Flow {
  const nodes = map.nodes.filter((n) => !n.removed && !n.proposed);
  const ids = new Set(nodes.map((n) => n.id));
  return {
    screens: nodes.map((n) => ({ id: n.id, name: n.name, about: n.explain?.concept ?? '', kind: n.kind, branch: n.branch ?? null })),
    arrows: map.edges.filter((e) => !e.removed && !e.proposed && ids.has(e.from) && ids.has(e.to) && e.from !== e.to).map((e) => ({ id: e.id, from: e.from, to: e.to, label: e.label, branch: e.branch ?? null })),
  };
}

/** Takes a screen out and joins what led to it with what it led to. */
function without(flow: Flow, id: string, step: string): Flow {
  const into = flow.arrows.filter((a) => a.to === id);
  const out = flow.arrows.filter((a) => a.from === id);
  const arrows = flow.arrows.filter((a) => a.to !== id && a.from !== id);
  const joined = new Set(arrows.map((a) => `${a.from}>${a.to}`));
  for (const i of into) for (const o of out) {
    const key = `${i.from}>${o.to}`;
    if (i.from === o.to || joined.has(key)) continue;
    joined.add(key);
    // Where the way splits after it, what the person picks says more than how they got there.
    arrows.push({ id: `${step}-${i.from}-${o.to}`, from: i.from, to: o.to, label: out.length > 1 ? o.label : i.label, branch: o.branch ?? i.branch, planned: true });
  }
  return { screens: flow.screens.filter((s) => s.id !== id), arrows };
}

/** Puts a screen in at a place, or says why it can't go there. */
function placed(flow: Flow, screen: FlowScreen, at: Place, step: string): Flow | string {
  const by = new Map(flow.screens.map((s) => [s.id, s]));
  const after = at.after ? by.get(at.after) : null;
  const before = at.before ? by.get(at.before) : null;
  if ((at.after && !after) || (at.before && !before)) return 'The screen it would go next to isn\'t there any more.';
  if (!after && !before) return 'Say where in the flow it goes.';
  const between = after && before ? flow.arrows.find((a) => a.from === after.id && a.to === before.id) : undefined;
  if (after && before && !between) return `"${after.name}" doesn't lead to "${before.name}", so nothing can go between them.`;
  const branch = between ? between.branch ?? null : (after ?? before)!.branch;
  const arrows = flow.arrows.filter((a) => a !== between);
  if (after) arrows.push({ id: `${step}-in`, from: after.id, to: screen.id, label: between?.label ?? 'goes on to', branch, planned: true });
  if (before) arrows.push({ id: `${step}-out`, from: screen.id, to: before.id, label: 'goes on to', branch, planned: true });
  // Written next to its neighbour, so the page draws it there.
  const screens = [...flow.screens];
  const i = after ? screens.findIndex((s) => s.id === after.id) + 1 : screens.findIndex((s) => s.id === before!.id);
  screens.splice(i, 0, { ...screen, branch });
  return { screens, arrows };
}

function take(flow: Flow, step: FlowStep): Flow | string {
  if (step.kind === 'add') return placed(flow, { id: step.screen, name: step.name, about: step.about, kind: 'screen', branch: null, planned: 'new' }, step, step.id);
  const screen = flow.screens.find((s) => s.id === step.screen);
  if (!screen) return 'That screen isn\'t in the flow any more.';
  if (step.kind === 'remove') return flow.screens.length > 1 ? without(flow, step.screen, step.id) : 'It is the only screen there is.';
  if (step.after === step.screen || step.before === step.screen) return 'It is already there.';
  return placed(without(flow, step.screen, step.id), { ...screen, planned: screen.planned ?? 'moved' }, step, step.id);
}

/** The flow with the plan laid over it, and the steps that still make sense on it (the code may have changed since). */
export function withPlan(flow: Flow, steps: readonly FlowStep[]): { flow: Flow; steps: FlowStep[] } {
  let now = flow;
  const kept: FlowStep[] = [];
  for (const s of steps) {
    const next = take(now, s);
    if (typeof next === 'string') continue;
    now = next;
    kept.push(s);
  }
  return { flow: now, steps: kept };
}

/** One more step on a plan, folded into what is there; or why it can't be. */
export function addStep(flow: Flow, steps: readonly FlowStep[], step: FlowStep): { steps: FlowStep[] } | { problem: string } {
  // Taking out a screen that was only planned forgets it, and moving one again replaces its last move.
  if (step.kind === 'remove' && steps.some((s) => s.kind === 'add' && s.screen === step.screen)) {
    return { steps: withPlan(flow, steps.filter((s) => s.screen !== step.screen)).steps };
  }
  const now = withPlan(flow, steps);
  const next = take(now.flow, step);
  if (typeof next === 'string') return { problem: next };
  if (step.kind !== 'add') {
    const merged = [...now.steps.filter((s) => !(s.kind === 'move' && s.screen === step.screen)), step];
    const tried = withPlan(flow, merged);
    if (tried.steps.length === merged.length && sameFlow(tried.flow, next)) return { steps: sameFlow(tried.flow, withPlan(flow, merged.slice(0, -1)).flow) ? merged.slice(0, -1) : merged };
  }
  return { steps: [...now.steps, step] };
}

/** Whether two flows go through the same screens in the same ways. */
function sameFlow(a: Flow, b: Flow): boolean {
  const ways = (f: Flow) => JSON.stringify([f.screens.map((s) => s.id).sort(), f.arrows.map((x) => `${x.from}>${x.to}`).sort()]);
  return ways(a) === ways(b);
}

/** The plan in words, a line for each step, for the person and for the agent. */
export function planLines(flow: Flow, steps: readonly FlowStep[]): string[] {
  let now = flow;
  const lines: string[] = [];
  for (const s of steps) {
    const name = (id: string | null) => now.screens.find((x) => x.id === id)?.name ?? id ?? '';
    const where = 'after' in s ? (s.after && s.before ? `between "${name(s.after)}" and "${name(s.before)}"` : s.after ? `after "${name(s.after)}"` : `before "${name(s.before)}"`) : '';
    lines.push(s.kind === 'add' ? `Add "${s.name}" ${where}` : s.kind === 'move' ? `Move "${name(s.screen)}" ${where}` : `Take out "${name(s.screen)}"`);
    const next = take(now, s);
    if (typeof next !== 'string') now = next;
  }
  return lines;
}
