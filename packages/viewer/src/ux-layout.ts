// Where a design page's screens go (ux-flow.tsx): left to right in the order people reach them. A column is one step
// further in, so every arrow points right except one that goes back; the way most people take is the top row, and every
// other way is a row below, in the columns of its own steps. It gets wide rather than tall, and is moved along. Frames can be
// of any size: a column is as wide as the widest in it, a row as tall as the tallest. Where they were put somewhere, by the
// agent or by hand, that is where they are (`layoutPlaced`), and the arrows find their way between them.
import { cornered, type Box, type Point } from './paths';
import type { Flow } from './types';

/** A screen's card: its picture (the shape of what the app is used in), then its name. */
export type Card = { w: number; picture: number; h: number };
const NAME = 48;
/** How wide a card is for each kind of app: a phone's is narrow and tall, so its words can still be read. */
const WIDE = { phone: 216, tablet: 270, browser: 320, window: 320, terminal: 320 } as const;
/** One that isn't in anything stands at its own size, one to one. (`cardOf` in the server's board.ts says the same to the agent.) */
export function cardFor(d: { frame: keyof typeof WIDE | 'plain'; width: number; height: number } | null): Card {
  if (!d) return CARD;
  const w = d.frame === 'plain' ? d.width + 3 : WIDE[d.frame];
  // Inside its border.
  const picture = Math.round(((w - 3) * d.height) / d.width);
  return { w, picture, h: picture + NAME };
}
export const CARD: Card = { w: 272, picture: 170, h: 170 + NAME };
/** Between two columns: room for the words on an arrow. Between two rows: for one arrow along it, with its words. */
const GAP = 180;
const ROW = 108;
/** How far outside the flow the places before the first screen and after the last one are. */
const OUTSIDE = 64;
/** How near a place the pointer has to be, in the flow's own pixels. */
const NEAR = 220;

export type Spot = { id: string; after: string | null; before: string | null; x: number; y: number; /** On a way that is gone: nothing goes there. */ gone?: true };
export type FlowLayout = {
  boxes: Record<string, Box>;
  arrows: { id: string; from: string; to: string; label: string; branch: string | null; mark: 'new' | 'gone' | null; d: string; at: { x: number; y: number }; /** The run its words sit on goes across, not down. */ level: boolean; /** It goes back to a screen they have been on. */ back: boolean }[];
  spots: Spot[];
  /** The other ways, in the order they get their colours. */
  branches: string[];
};

/** Two ways from one screen to the next are one arrow that says both: they would lie on top of each other. */
function joined(arrows: Flow['arrows']): Flow['arrows'] {
  const out: Flow['arrows'] = [];
  for (const a of arrows) {
    const i = out.findIndex((b) => b.from === a.from && b.to === a.to);
    const had = out[i];
    if (!had) out.push(a);
    else out[i] = { ...(had.branch && !a.branch ? a : had), label: [...new Set([had.label, a.label].filter(Boolean))].join(', or '), mark: had.mark === a.mark ? had.mark : undefined };
  }
  return out;
}

type Way = { from: string; to: string };
/**
 * Each screen's column: the most steps it takes to get to it, from wherever people start. Loops are broken where they turn
 * back, found walking the main way first, so nothing beside it decides which of its own arrows go back.
 */
function columnsOf(ids: readonly string[], ways: readonly Way[], isMain: (id: string) => boolean): Map<string, number> {
  const next = (id: string) => ways.filter((w) => w.from === id).map((w) => w.to).sort((a, b) => Number(isMain(b)) - Number(isMain(a)));
  const main = ids.filter(isMain);
  const entered = new Set(ways.filter((w) => isMain(w.from)).map((w) => w.to));
  const seen = new Set<string>();
  const done: string[] = [];
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    next(id).forEach(visit);
    done.push(id);
  };
  const reached = new Set(ways.map((w) => w.to));
  [...main.filter((id) => !entered.has(id)), ...main, ...ids.filter((id) => !reached.has(id)), ...ids].forEach(visit);
  const place = new Map(done.reverse().map((id, i) => [id, i]));
  const col = new Map(ids.map((id) => [id, 0]));
  for (const id of done) for (const to of next(id)) if (place.get(to)! > place.get(id)!) col.set(to, Math.max(col.get(to)!, col.get(id)! + 1));
  return col;
}

/** Each screen's row: the main way on top, each other way whole on one row, as near as it fits to where it leaves from. */
function rowsOf(ids: readonly string[], ways: readonly Way[], col: ReadonlyMap<string, number>, wayOf: (id: string) => string | null): Map<string, number> {
  const row = new Map<string, number>();
  const taken = new Set<string>();
  /** The columns a row is spoken for in: a way's own, those between them, and the gaps (a half) its arrows come in and go on through; what is on the main way's line only goes straight on. */
  const free = (r: number, cols: readonly number[]) => cols.every((c) => (r === 0 && !Number.isInteger(c)) || !taken.has(`${r} ${c}`));
  const put = (part: readonly string[], from: number) => {
    // Two screens of one way in one column: the second goes on the next row.
    const own = new Map<string, number>();
    const rows: string[][] = [];
    for (const id of part) {
      const r = [...rows, []].findIndex((on) => !on.some((o) => col.get(o) === col.get(id)));
      own.set(id, r);
      (rows[r] ??= []).push(id);
    }
    const spans = rows.map((on) => {
      const cs = on.map((id) => col.get(id)!);
      const [a, b] = [Math.min(...cs), Math.max(...cs)];
      const enters = ways.some((w) => on.includes(w.to) && !on.includes(w.from) && col.get(w.from)! < a);
      const leaves = ways.some((w) => on.includes(w.from) && !on.includes(w.to) && col.get(w.to)! > b);
      return [...Array.from({ length: b - a + 1 }, (_, i) => a + i), ...(enters ? [a - 0.5] : []), ...(leaves ? [b + 0.5] : [])];
    });
    let r = from;
    while (!spans.every((s, i) => free(r + i, s))) r++;
    spans.forEach((s, i) => s.forEach((c) => taken.add(`${r + i} ${c}`)));
    for (const id of part) row.set(id, r + own.get(id)!);
  };
  const main = ids.filter((id) => !wayOf(id));
  if (main.length) put(main, 0);
  const [first, last] = [Math.min(...main.map((id) => col.get(id)!)), Math.max(...main.map((id) => col.get(id)!))];

  // A way in pieces that don't touch each other is that many parts.
  const left = new Set(ids.filter((id) => wayOf(id)));
  const parts: string[][] = [];
  for (const id of ids) {
    if (!left.delete(id)) continue;
    const part = [id];
    for (const at of part) for (const w of ways) for (const o of [w.from === at ? w.to : null, w.to === at ? w.from : null]) if (o && wayOf(o) === wayOf(id) && left.delete(o)) part.push(o);
    parts.push(ids.filter((i) => part.includes(i)));
  }
  // What is gone goes last, under everything that stays.
  let under = 0;
  // Of those that leave from the same place, one that comes back to the main way is nearer to it: its arrow crosses less.
  while (parts.length) {
    const about = parts.map((part) => {
      const leaves = ways.filter((w) => part.includes(w.to) && row.has(w.from));
      const joins = ways.filter((w) => part.includes(w.from) && row.has(w.to));
      const cols = part.map((id) => col.get(id)!);
      // Before the main way starts, or after it ends: on its line.
      const inLine = (leaves.length > 0 || joins.length > 0) && (Math.max(...cols) < first || Math.min(...cols) > last);
      const gone = wayOf(part[0]!) === GONE;
      return { part, gone, start: Math.min(...cols), rank: gone ? 4 : inLine ? 0 : leaves.length ? 1 : joins.length ? 2 : 3, joins: joins.some((w) => col.get(w.to)! > col.get(w.from)!), from: inLine ? 0 : Math.max(1, ...leaves.slice(0, 1).map((w) => row.get(w.from)!)) };
    }).sort((a, b) => a.rank - b.rank || a.start - b.start || Number(b.joins) - Number(a.joins))[0]!;
    parts.splice(parts.indexOf(about.part), 1);
    if (about.gone) under ||= Math.max(0, ...row.values()) + 1;
    put(about.part, about.gone ? under : about.from);
  }
  return row;
}

const waysIn = (flow: Flow) => {
  const gone = new Set(flow.screens.filter((s) => s.mark === 'gone').map((s) => s.id));
  // With every screen on some way or other there is no main path to hang them from: all of it is.
  const main = flow.screens.some((s) => !s.branch && !gone.has(s.id));
  const wayOf = (id: string) => (gone.has(id) ? GONE : main ? flow.screens.find((s) => s.id === id)?.branch ?? null : null);
  const ids = flow.screens.map((s) => s.id);
  const col = columnsOf(ids.filter((id) => !gone.has(id)), flow.arrows.filter((a) => a.mark !== 'gone' && !gone.has(a.from) && !gone.has(a.to)), (id) => !wayOf(id));
  // What a version takes out goes under the flow as it leaves it, each a step after what led there: it makes no room for itself.
  const left = [...gone];
  while (left.length) {
    const led = (id: string) => flow.arrows.filter((a) => a.to === id && col.has(a.from)).map((a) => col.get(a.from)! + 1);
    const next = left.find((id) => led(id).length) ?? left[0]!;
    col.set(next, Math.max(0, ...led(next).slice(0, 1)));
    left.splice(left.indexOf(next), 1);
  }
  return { main, wayOf, ids, col };
};
/** The way that screens a version takes out are on, for where they go. */
const GONE = '\u0000gone';

/** The screens beside one, as on the flow: those people come to it from (not those that go back to it), and where they go from it. */
export function beside(flow: Flow, id: string): { from: Flow['arrows']; to: Flow['arrows'] } {
  const { col } = waysIn(flow);
  const ways = joined(flow.arrows).filter((a) => a.from !== a.to);
  return { from: ways.filter((a) => a.to === id && col.get(a.from)! < col.get(id)!), to: ways.filter((a) => a.from === id) };
}

type Seg = [x0: number, y0: number, x1: number, y1: number];
type Path = { points: Point[]; label: Point; level: boolean; /** What it costs to like the one before it better. */ extra: number };
/** The words on an arrow: above the place on it, or right of it when it goes down there. */
const words = (at: Point, level: boolean): Box => (level ? { x: at[0] - 70, y: at[1] - 56, w: 140, h: 72 } : { x: at[0] - 16, y: at[1] - 28, w: 160, h: 56 });
const segs = (ps: readonly Point[]): Seg[] => ps.slice(1).map((q, i) => { const p = ps[i]!; return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]; });
const over = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const boxOf = ([x, y, x1, y1]: Seg): Box => ({ x, y, w: x1 - x, h: y1 - y });
/** How far two arrows run on top of each other, and whether they cross. */
function meet(a: Seg, b: Seg): { along: number; cross: boolean } {
  const [fa, fb] = [a[1] === a[3], b[1] === b[3]];
  if (fa !== fb) {
    const [h, v] = fa ? [a, b] : [b, a];
    return { along: 0, cross: v[0] > h[0] && v[0] < h[2] && h[1] > v[1] && h[1] < v[3] };
  }
  const near = fa ? Math.abs(a[1] - b[1]) < 8 : Math.abs(a[0] - b[0]) < 8;
  return { along: near ? Math.max(0, fa ? Math.min(a[2], b[2]) - Math.max(a[0], b[0]) : Math.min(a[3], b[3]) - Math.max(a[1], b[1])) : 0, cross: false };
}

/**
 * The screens and arrows of a flow. The screens stand on a grid, so an arrow only ever runs between columns or between
 * rows: each takes the best of the few ways there are, the straight ones first, keeping its words off everything else.
 */
export function layoutFlow(flow: Flow, card: Card = CARD, own: { cards?: Readonly<Record<string, Card>>; at?: Readonly<Record<string, { x: number; y: number }>> } = {}): FlowLayout {
  if (!flow.screens.length) return { boxes: {}, arrows: [], spots: [], branches: [] };
  const cardOf = (id: string) => own.cards?.[id] ?? card;
  if (own.at && flow.screens.some((s) => own.at![s.id])) return layoutPlaced(flow, cardOf, own.at);
  const { main, wayOf, ids, col } = waysIn(flow);
  // From one that is gone back to where the flow is now says nothing more, and would only run across it.
  const ways = joined(flow.arrows).filter((a) => a.from !== a.to && !(a.mark === 'gone' && wayOf(a.from) === GONE && col.get(a.to)! <= col.get(a.from)!));
  const row = rowsOf(ids, ways, col, wayOf);
  const rows = Math.max(...row.values()) + 1;
  const most = (of: ReadonlyMap<string, number>, n: number, side: 'w' | 'h') => Math.max(0, ...ids.filter((id) => of.get(id) === n).map((id) => cardOf(id)[side])) || card[side];
  const wide = Array.from({ length: Math.max(...col.values()) + 1 }, (_, c) => most(col, c, 'w'));
  const tall = Array.from({ length: rows }, (_, r) => most(row, r, 'h'));
  const upTo = (sizes: readonly number[], n: number, gap: number) => sizes.slice(0, n).reduce((a, b) => a + b + gap, 0);
  const X = (c: number) => upTo(wide, c, GAP);
  const Y = (r: number) => upTo(tall, r, ROW);
  // In the middle of its column and its row, so what is on one row is joined straight.
  const boxes: Record<string, Box> = Object.fromEntries(ids.map((id) => { const { w, h } = cardOf(id); const [c, r] = [col.get(id)!, row.get(id)!]; return [id, { x: X(c) + (wide[c]! - w) / 2, y: Y(r) + (tall[r]! - h) / 2, w, h }]; }));
  const cards = Object.values(boxes);
  /** Nothing stands on this row between these columns. */
  const open = (r: number, from: number, to: number) => !ids.some((id) => row.get(id) === r && col.get(id)! > from && col.get(id)! < to);

  const live = flow.arrows.filter((a) => a.mark !== 'gone');
  const ends: Spot[] = flow.screens.filter((s) => s.mark !== 'gone').flatMap((s) => {
    const b = boxes[s.id]!;
    const y = b.y + b.h / 2;
    return [
      ...(live.some((a) => a.from === s.id) ? [] : [{ id: `after-${s.id}`, after: s.id, before: null, x: b.x + b.w + OUTSIDE, y }]),
      ...(live.some((a) => a.to === s.id) ? [] : [{ id: `before-${s.id}`, after: null, before: s.id, x: b.x - OUTSIDE, y }]),
    ];
  });

  /** Arrows along the space above row `k` (below the last one too), and up and down beside a column, side by side. */
  const along = (k: number, n: number) => Y(k) - 26 - n * 14;
  const LANES = [0, 1, 2];
  const middle = (r: number) => Y(r) + tall[r]! / 2;
  const mid = (a: number, b: number) => (a + b) / 2;
  const paths = (a: Way): Path[] => {
    const [ca, cb, ra, rb] = [col.get(a.from)!, col.get(a.to)!, row.get(a.from)!, row.get(a.to)!];
    const [ba, bb] = [boxes[a.from]!, boxes[a.to]!];
    // Where the arrow leaves and arrives, and the sides of the columns it turns beside.
    const [out, into] = [ba.x + ba.w, bb.x];
    const [right, left] = [X(ca) + wide[ca]!, X(cb)];
    const [ya, yb] = [middle(ra), middle(rb)];
    const all: Path[] = [];
    if (cb > ca) {
      const words = right + GAP / 2;
      if (ra === rb && open(ra, ca, cb)) return [{ points: [[out, ya], [into, yb]], label: [words, ya], level: true, extra: 0 }];
      for (const n of LANES) {
        const [early, late] = [right + 18 + n * 10, left - 30 - n * 10];
        // Turning off at once and arriving straight; or going straight on and turning in at the end.
        if (ra !== rb && open(rb, ca, cb)) all.push({ points: [[out, ya], [early, ya], [early, yb], [into, yb]], label: [right + GAP / 2 + 14, yb], level: true, extra: n * 20 + (rb > ra ? 0 : 60) });
        if (ra !== rb && open(ra, ca, cb)) all.push({ points: [[out, ya], [late, ya], [late, yb], [into, yb]], label: [words - 14, ya], level: true, extra: n * 20 + (rb < ra ? 0 : 60) });
        for (let k = 0; k <= rows; k++) for (const m of LANES) {
          const y = along(k, m);
          for (const at of [mid(early, Math.min(late, early + GAP + (wide[ca + 1] ?? 0))), mid(early, late), late - 80]) all.push({ points: [[out, ya], [early, ya], [early, y], [late, y], [late, yb], [into, yb]], label: [at, y], level: true, extra: 200 + (n + m) * 20 });
        }
      }
      return all;
    }
    // Back: out of the top or the bottom, along between the rows, and in from there.
    const [xa, xb] = [mid(ba.x, out), mid(into, into + bb.w)];
    const side = (r: number, k: number, b: Box) => (k === r ? b.y : b.y + b.h);
    for (const ka of [ra, ra + 1]) for (const kb of [rb, rb + 1]) for (const n of LANES) for (const da of [0, 40, -40]) for (const db of [40, 0, -40]) {
      const [pa, pb] = [xa + da, xb + db];
      const extra = n * 20 + (Math.abs(da) + Math.abs(db)) / 4;
      if (ka === kb) {
        const y = along(ka, n);
        if (pa === pb) all.push({ points: [[pa, side(ra, ka, ba)], [pb, side(rb, kb, bb)]], label: [pa, mid(side(ra, ka, ba), side(rb, kb, bb))], level: false, extra });
        else all.push({ points: [[pa, side(ra, ka, ba)], [pa, y], [pb, y], [pb, side(rb, kb, bb)]], label: [mid(pa, pb), y], level: true, extra });
        continue;
      }
      for (const g of [left + wide[cb]! + 18 + n * 10, left - 30 - n * 10]) {
        const [y1, y2] = [along(ka, n), along(kb, n)];
        all.push({ points: [[pa, side(ra, ka, ba)], [pa, y1], [g, y1], [g, y2], [pb, y2], [pb, side(rb, kb, bb)]], label: [mid(pa, g), y1], level: true, extra: extra + 100 });
        all.push({ points: [[pa, side(ra, ka, ba)], [pa, y1], [g, y1], [g, y2], [pb, y2], [pb, side(rb, kb, bb)]], label: [g, mid(y1, y2)], level: false, extra: extra + 120 });
      }
    }
    return all;
  };

  type Laid = { way: Flow['arrows'][number]; path: Path; segs: Seg[]; words: Box; back: boolean };
  const laid: Laid[] = [];
  const isBack = (a: Way) => col.get(a.to)! <= col.get(a.from)!;
  const cost = (a: Way, back: boolean, p: Path) => {
    const mine = segs(p.points);
    const label = words(p.label, p.level);
    let c = p.extra + (p.points.length - 2) * 30 + mine.reduce((s, m) => s + m[2] - m[0] + m[3] - m[1], 0) * 0.4;
    for (const b of cards) if (over(label, b)) c += 4000;
    for (const e of ends) {
      const at = { x: e.x - 15, y: e.y - 15, w: 30, h: 30 };
      if (over(label, at)) c += 3000;
      for (const s of mine) if (over(boxOf(s), at)) c += 1500;
    }
    for (const o of laid) {
      if (over(label, o.words)) c += 5000;
      // Arrows out of one screen share the way until they part, and into one screen from where they meet.
      const together = back === o.back && (o.way.from === a.from || o.way.to === a.to);
      for (const s of mine) {
        if (over(boxOf(s), o.words)) c += 700;
        for (const t of o.segs) {
          const m = meet(s, t);
          if (m.cross) c += 150;
          if (m.along && !together) c += 1500 + m.along;
        }
      }
      for (const t of o.segs) if (over(boxOf(t), label)) c += 700;
    }
    return c;
  };
  const span = (a: Way) => Math.abs(col.get(a.to)! - col.get(a.from)!) + Math.abs(row.get(a.to)! - row.get(a.from)!);
  const straight = (a: Way) => (row.get(a.from) === row.get(a.to) && !isBack(a) && open(row.get(a.from)!, col.get(a.from)!, col.get(a.to)!) ? 0 : 1);
  for (const way of [...ways].sort((a, b) => straight(a) - straight(b) || Number(isBack(a)) - Number(isBack(b)) || span(a) - span(b))) {
    const back = isBack(way);
    const best = paths(way).map((path) => ({ path, c: cost(way, back, path) })).reduce((a, b) => (b.c < a.c ? b : a)).path;
    laid.push({ way, path: best, segs: segs(best.points), words: words(best.label, best.level), back });
  }
  const arrows = ways.map((a) => {
    const { path, back } = laid.find((l) => l.way === a)!;
    const [d] = cornered(path.points, 18);
    return { id: a.id, from: a.from, to: a.to, label: a.label, branch: a.branch, mark: a.mark ?? null, d, at: { x: path.label[0], y: path.label[1] }, level: path.level, back };
  });
  // The other ways get their colours from left to right, where they leave.
  const named = [...flow.screens.filter((s) => s.mark !== 'gone').map((s) => ({ way: s.branch, at: col.get(s.id)! })), ...ways.filter((a) => a.mark !== 'gone').map((a) => ({ way: a.branch, at: col.get(a.from)! + 0.5 }))].filter((n) => n.way).sort((a, b) => a.at - b.at);
  return {
    boxes, arrows, branches: main ? [...new Set(named.map((n) => n.way!))] : [],
    spots: [...arrows.map((a) => ({ id: `on-${a.id}`, after: a.from, before: a.to, x: a.at.x, y: a.at.y, ...(a.mark === 'gone' ? { gone: true as const } : {}) })), ...ends],
  };
}

/** Frames where they were put, and what wasn't in a row under them. An arrow leaves the side that faces where it goes. */
function layoutPlaced(flow: Flow, cardOf: (id: string) => Card, at: Readonly<Record<string, { x: number; y: number }>>): FlowLayout {
  const boxes: Record<string, Box> = {};
  for (const s of flow.screens) { const p = at[s.id]; const c = cardOf(s.id); if (p) boxes[s.id] = { x: p.x, y: p.y, w: c.w, h: c.h }; }
  const placed = Object.values(boxes);
  let [x, y] = [Math.min(...placed.map((b) => b.x)), Math.max(...placed.map((b) => b.y + b.h)) + ROW];
  for (const s of flow.screens) if (!boxes[s.id]) { const c = cardOf(s.id); boxes[s.id] = { x, y, w: c.w, h: c.h }; x += c.w + 80; }

  const cards = Object.entries(boxes);
  const ways = joined(flow.arrows).filter((a) => a.from !== a.to && boxes[a.from] && boxes[a.to]);
  const taken: Box[] = [];
  const arrows = ways.map((a) => {
    const [p, q] = [boxes[a.from]!, boxes[a.to]!];
    const [pc, qc]: [Point, Point] = [[p.x + p.w / 2, p.y + p.h / 2], [q.x + q.w / 2, q.y + q.h / 2]];
    const all: { points: Point[]; label: Point; level: boolean }[] = [];
    const step = (from: Point, to: Point, across: boolean) => {
      const even = Math.abs(across ? from[1] - to[1] : from[0] - to[0]) < 2;
      for (const t of even ? [0.5] : [0.5, 0.25, 0.75]) {
        const m = across ? from[0] + (to[0] - from[0]) * t : from[1] + (to[1] - from[1]) * t;
        const points: Point[] = even ? [from, to] : across ? [from, [m, from[1]], [m, to[1]], to] : [from, [from[0], m], [to[0], m], to];
        all.push({ points, label: even ? [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2] : across ? [m, (from[1] + to[1]) / 2] : [(from[0] + to[0]) / 2, m], level: even ? across : !across });
      }
    };
    // Straight across where they face each other over some of their height; else from their middles.
    const share = (a0: number, a1: number, b0: number, b1: number, ca: number, cb: number): [number, number] => { const [lo, hi] = [Math.max(a0, b0), Math.min(a1, b1)]; return hi - lo > 40 ? [(lo + hi) / 2, (lo + hi) / 2] : [ca, cb]; };
    if (q.x >= p.x + p.w || p.x >= q.x + q.w) {
      const [ya, yb] = share(p.y, p.y + p.h, q.y, q.y + q.h, pc[1], qc[1]);
      const on = q.x >= p.x + p.w;
      step([on ? p.x + p.w : p.x, ya], [on ? q.x : q.x + q.w, yb], true);
    }
    if (q.y >= p.y + p.h || p.y >= q.y + q.h) {
      const [xa, xb] = share(p.x, p.x + p.w, q.x, q.x + q.w, pc[0], qc[0]);
      const down = q.y >= p.y + p.h;
      step([xa, down ? p.y + p.h : p.y], [xb, down ? q.y : q.y + q.h], false);
    }
    // On top of each other: from middle to middle, for as long as that lasts.
    if (!all.length) all.push({ points: [pc, qc], label: [(pc[0] + qc[0]) / 2, (pc[1] + qc[1]) / 2], level: true });
    const cost = (w: (typeof all)[number]) => {
      const label = words(w.label, w.level);
      return w.points.length * 40 + segs(w.points).reduce((n, g) => n + (g[2] - g[0] + g[3] - g[1]) * 0.4 + cards.filter(([id, b]) => id !== a.from && id !== a.to && over(boxOf(g), b)).length * 2500, 0)
        + cards.filter(([, b]) => over(label, b)).length * 900 + taken.filter((t) => over(label, t)).length * 1500;
    };
    const best = all.reduce((m, w) => (cost(w) < cost(m) ? w : m));
    taken.push(words(best.label, best.level));
    return { id: a.id, from: a.from, to: a.to, label: a.label, branch: a.branch, mark: a.mark ?? null, d: cornered(best.points, 18)[0], at: { x: best.label[0], y: best.label[1] }, level: best.level, back: false };
  });
  const main = flow.screens.some((s) => !s.branch && s.mark !== 'gone');
  return {
    boxes, arrows, branches: main ? [...new Set([...flow.screens.map((s) => s.branch), ...ways.map((a) => a.branch)].filter((b): b is string => !!b))] : [],
    spots: arrows.map((a) => ({ id: `on-${a.id}`, after: a.from, before: a.to, x: a.at.x, y: a.at.y, ...(a.mark === 'gone' ? { gone: true as const } : {}) })),
  };
}

/** The place a dragged screen goes if the pointer lets go here, or null: not next to itself, and only when near one. */
export function spotFor(spots: readonly Spot[], screen: string, at: { x: number; y: number }): Spot | null {
  let best: { spot: Spot; far: number } | null = null;
  for (const spot of spots) {
    if (spot.gone || spot.after === screen || spot.before === screen) continue;
    const far = Math.hypot(spot.x - at.x, spot.y - at.y);
    if (far <= NEAR && (!best || far < best.far)) best = { spot, far };
  }
  return best?.spot ?? null;
}

/** The parts of a picture smallest last, so the one on top under the pointer is the most exact. */
export function bySize<T extends { w: number; h: number }>(parts: readonly T[]): T[] {
  return [...parts].sort((a, b) => b.w * b.h - a.w * a.h);
}
