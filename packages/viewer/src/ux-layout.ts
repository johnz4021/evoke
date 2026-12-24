// Where a design page's screens go (ux-flow.tsx): the way most people take on one straight line, each other way below
// the screen it leaves from, laid out like a journey with branches (layout.ts) but with cards big enough to see the
// screen on. Also the places something can go: between two screens an arrow joins, before the first and after the last.
import { layoutBranches, type Box } from './layout';
import { cornered } from './paths';
import type { CodeMap, Flow } from './types';

/** A screen's card: its picture (the shape of a window), then its name. */
export const CARD = { w: 272, picture: 170, h: 218 };
const GAP = 168;
/** How far outside the flow the places before the first screen and after the last one are. */
const OUTSIDE = 64;
/** How near (in the page's own pixels) a dragged screen's middle has to be to a place to go there. */
const NEAR = 220;

export type Spot = { id: string; after: string | null; before: string | null; x: number; y: number };
export type FlowLayout = {
  boxes: Record<string, Box>;
  arrows: { id: string; from: string; to: string; label: string; branch: string | null; planned: boolean; d: string; at: { x: number; y: number }; /** The run its words sit on goes across, not down. */ level: boolean }[];
  spots: Spot[];
  /** The other ways, in the order they get their colours. */
  branches: string[];
};

export async function layoutFlow(flow: Flow): Promise<FlowLayout> {
  if (!flow.screens.length) return { boxes: {}, arrows: [], spots: [], branches: [] };
  // With every screen on some way or other there is no main path to hang them from: all of it is.
  const main = flow.screens.some((s) => !s.branch);
  const map = {
    version: 1, question: '', view: 'journey', areas: [{ id: 'a', label: 'a' }], absences: [], tour: [],
    nodes: flow.screens.map((s) => ({ id: s.id, area: 'a', kind: 'screen', name: s.name, evidence: [], ...(main && s.branch ? { branch: s.branch } : {}) })),
    edges: flow.arrows.map((a) => ({ id: a.id, from: a.from, to: a.to, kind: 'then', label: a.label || ' ', evidence: [], ...(main && a.branch ? { branch: a.branch } : {}) })),
  } as unknown as CodeMap;
  const l = await layoutBranches(map, [], new Set(), { size: { w: CARD.w, h: CARD.h }, gap: GAP });
  const arrows = flow.arrows.flatMap((a) => {
    const route = l.routes?.[`e:${a.id}`];
    if (!route) return [];
    const [d, x, y] = cornered(route.points, 18, route.label, route.at);
    const [p, q] = [route.points[route.label], route.points[route.label + 1]];
    return [{ id: a.id, from: a.from, to: a.to, label: a.label, branch: a.branch, planned: !!a.planned, d, at: { x, y }, level: !p || !q || Math.abs(p[1] - q[1]) < Math.abs(p[0] - q[0]) }];
  });
  const spots: Spot[] = arrows.map((a) => ({ id: `on-${a.id}`, after: a.from, before: a.to, x: a.at.x, y: a.at.y }));
  for (const s of flow.screens) {
    const b = l.nodes[s.id]!;
    const y = b.y + CARD.picture / 2;
    if (!flow.arrows.some((a) => a.from === s.id)) spots.push({ id: `after-${s.id}`, after: s.id, before: null, x: b.x + b.w + OUTSIDE, y });
    if (!flow.arrows.some((a) => a.to === s.id)) spots.push({ id: `before-${s.id}`, after: null, before: s.id, x: b.x - OUTSIDE, y });
  }
  return { boxes: l.nodes, arrows, spots, branches: main ? l.branches ?? [] : [] };
}

/** The place a dragged screen would go if it were let go here, or null: not next to itself, and only when near one. */
export function spotFor(spots: readonly Spot[], screen: string, at: { x: number; y: number }): Spot | null {
  let best: { spot: Spot; far: number } | null = null;
  for (const spot of spots) {
    if (spot.after === screen || spot.before === screen) continue;
    const far = Math.hypot(spot.x - at.x, spot.y - at.y);
    if (far <= NEAR && (!best || far < best.far)) best = { spot, far };
  }
  return best?.spot ?? null;
}

/** The parts of a picture smallest last, so the one on top under the pointer is the most exact. */
export function bySize<T extends { w: number; h: number }>(parts: readonly T[]): T[] {
  return [...parts].sort((a, b) => b.w * b.h - a.w * a.h);
}
