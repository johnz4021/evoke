// Frames of different sizes on the canvas, and frames that were put somewhere (ux-layout.ts); and the values they share (shared.ts).
import { describe, expect, it } from 'vitest';
import { createShared } from '../src/shared';
import { cardFor, layoutFlow } from '../src/ux-layout';
import type { Flow } from '../src/types';

const s = (id: string, branch: string | null = null) => ({ id, name: id, about: '', kind: 'screen', branch }) as Flow['screens'][number];
const a = (from: string, to: string, label = '') => ({ id: `${from}-${to}`, from, to, label, branch: null }) as Flow['arrows'][number];
const flow: Flow = { screens: [s('one'), s('two'), s('three')], arrows: [a('one', 'two', 'then'), a('two', 'three')] };
const plain = (width: number, height: number) => cardFor({ frame: 'plain', width, height });
type Boxes = ReturnType<typeof layoutFlow>['boxes'];
const apart = (boxes: Boxes) => Object.values(boxes).every((p, i, all) => all.slice(i + 1).every((q) => p.x + p.w <= q.x || q.x + q.w <= p.x || p.y + p.h <= q.y || q.y + q.h <= p.y));

describe('frames of any size', () => {
  it('stand one to one, in columns as wide as the widest, on one middle line', () => {
    const cards = { one: plain(300, 100), two: plain(900, 600), three: plain(200, 200) };
    const { boxes } = layoutFlow(flow, cards.one, { cards });
    expect(boxes.two!.w).toBe(903);
    expect(apart(boxes)).toBe(true);
    const middle = Object.values(boxes).map((b) => b.y + b.h / 2);
    expect(Math.max(...middle) - Math.min(...middle)).toBeLessThan(1);
  });
  it('are laid out as ever when they are all the same', () => {
    const card = cardFor({ frame: 'phone', width: 393, height: 852 });
    expect(layoutFlow(flow, card, { cards: { one: card, two: card, three: card } })).toEqual(layoutFlow(flow, card));
  });
});

describe('frames that were put somewhere', () => {
  const cards = { one: plain(200, 100), two: plain(200, 100), three: plain(200, 100) };
  it('are there, with what has no place in a row under them', () => {
    const l = layoutFlow(flow, cards.one, { cards, at: { one: { x: 0, y: 0 }, two: { x: 0, y: 400 } } });
    expect(l.boxes.one).toMatchObject({ x: 0, y: 0 });
    expect(l.boxes.two).toMatchObject({ x: 0, y: 400 });
    expect(l.boxes.three!.y).toBeGreaterThan(400 + l.boxes.two!.h);
    expect(apart(l.boxes)).toBe(true);
  });
  it('are joined between the sides that face each other, straight where that can be', () => {
    const l = layoutFlow(flow, cards.one, { cards, at: { one: { x: 0, y: 0 }, two: { x: 0, y: 400 }, three: { x: 600, y: 400 } } });
    const [down, across] = [l.arrows.find((x) => x.to === 'two')!, l.arrows.find((x) => x.to === 'three')!];
    expect(down.level).toBe(false);
    expect(across.level).toBe(true);
    expect(across.at.x).toBeGreaterThan(l.boxes.two!.x + l.boxes.two!.w);
    expect(across.at.x).toBeLessThan(600);
  });
});

describe('what frames share', () => {
  it('goes to every other frame at once, and is kept only when they set it', () => {
    const kept: object[] = [];
    const store = createShared({ gap: 80 }, (v) => kept.push(v));
    const heard: Record<string, unknown[]> = { a: [], b: [] };
    const [ha, hb] = [(v: object) => heard.a!.push(v), (v: object) => heard.b!.push(v)];
    store.join(ha);
    store.join(hb);
    store.set({ gap: 90 }, ha, true);
    store.set({ total: 3 }, hb, false);
    expect(heard).toEqual({ a: [{ gap: 90, total: 3 }], b: [{ gap: 90 }] });
    expect(kept).toEqual([{ gap: 90 }]);
    expect(store.now()).toEqual({ gap: 90, total: 3 });
    store.replace({ gap: 90, total: 3 });
    expect(heard.a).toHaveLength(1);
  });
});
