import { describe, expect, it } from 'vitest';
import { MAX_VALUES, sameValue, valueLines, valuesOf } from '../src/index';

describe('the values frames share', () => {
  it('say exactly what was changed, however deep', () => {
    expect(valueLines({ speed: 5, levels: [{ gap: 90 }, { gap: 140 }] }, { speed: 5, levels: [{ gap: 90 }, { gap: 96 }] })).toEqual(['levels[1].gap: 140 → 96']);
    expect(valueLines({ cancelled: true }, { cancelled: false, note: 'x' })).toEqual(['cancelled: true → false', 'note: nothing → "x"']);
  });
  it('tell a new order from new contents', () => {
    const shot = (id: string, seconds: number) => ({ id, seconds });
    expect(valueLines({ shots: [shot('a', 2), shot('b', 3)] }, { shots: [shot('b', 3), shot('a', 2)] })).toEqual(['shots: the order is now b, a']);
    expect(valueLines({ shots: [shot('a', 2), shot('b', 3)] }, { shots: [shot('b', 1), shot('a', 2)] })).toEqual(['shots: the order is now b, a', 'shots[b].seconds: 3 → 1']);
    expect(valueLines({ order: ['a', 'b', 'c'] }, { order: ['a', 'c'] })).toEqual(['order: without b']);
    expect(valueLines({ order: ['a'] }, { order: ['a', 'd'] })).toEqual(['order: new, "d"']);
  });
  it('are the same whatever order their names are in', () => {
    expect(sameValue({ a: 1, b: [{ c: 1, d: 2 }] }, { b: [{ d: 2, c: 1 }], a: 1 })).toBe(true);
    expect(valueLines({ a: { x: 1, y: 2 } }, { a: { y: 2, x: 1 } })).toEqual([]);
  });
  it('are only plain JSON, and not too much of it', () => {
    expect(valuesOf({ a: 1, f: () => 1 })).toEqual({ a: 1 });
    for (const no of [null, 'x', [1], { a: 'x'.repeat(MAX_VALUES) }]) expect(valuesOf(no)).toBeNull();
  });
});
