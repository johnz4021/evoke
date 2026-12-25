// The design page: where its screens and the places between them go, and how it follows the server.
import { describe, expect, it } from 'vitest';
import type { Flow, UxState, UxTurn } from '../src/types';
import { offered, onEvent } from '../src/ux-state';
import { bySize, CARD, layoutFlow, spotFor } from '../src/ux-layout';

const screen = (id: string, branch: string | null = null) => ({ id, name: id, about: '', kind: 'screen', branch });
const arrow = (from: string, to: string, branch: string | null = null) => ({ id: `${from}-${to}`, from, to, label: 'taps', branch });
const FLOW: Flow = { screens: [screen('a'), screen('b'), screen('c'), screen('x', 'Full')], arrows: [arrow('a', 'b'), arrow('b', 'c'), arrow('a', 'x', 'Full')] };

describe('laying out the flow', () => {
  it('puts the main way on one line and the other below, with a place on every arrow and at the ends', async () => {
    const l = await layoutFlow(FLOW);
    const [a, b, c, x] = ['a', 'b', 'c', 'x'].map((id) => l.boxes[id]!);
    expect(a!.y).toBe(b!.y);
    expect(b!.y).toBe(c!.y);
    expect(b!.x - a!.x).toBeGreaterThan(CARD.w);
    expect(x!.y).toBeGreaterThan(a!.y + CARD.h);
    expect(l.spots.map((s) => s.id).sort()).toEqual(['after-c', 'after-x', 'before-a', 'on-a-b', 'on-a-x', 'on-b-c']);
    const on = l.spots.find((s) => s.id === 'on-a-b')!;
    expect(on.x).toBeGreaterThan(a!.x + CARD.w);
    expect(on.x).toBeLessThan(b!.x);
    expect(l.branches).toEqual(['Full']);
  });

  it('draws two ways between the same screens as one arrow that says both', async () => {
    const l = await layoutFlow({ screens: [screen('a'), screen('b')], arrows: [{ ...arrow('a', 'b', 'Short'), id: 'short', label: 'taps Skip' }, { ...arrow('a', 'b'), label: 'answers' }] });
    expect(l.arrows).toMatchObject([{ id: 'a-b', label: 'taps Skip, or answers', branch: null }]);
  });

  it('lays out a flow whose screens are all on some way, and an empty one', async () => {
    const all = await layoutFlow({ screens: [screen('a', 'X'), screen('b', 'X')], arrows: [arrow('a', 'b', 'X')] });
    expect(Object.keys(all.boxes)).toEqual(['a', 'b']);
    expect((await layoutFlow({ screens: [], arrows: [] })).spots).toEqual([]);
  });

  it('lets a screen go to the nearest place, never beside itself or far from any', async () => {
    const { spots } = await layoutFlow(FLOW);
    const at = spots.find((s) => s.id === 'on-a-b')!;
    expect(spotFor(spots, 'c', { x: at.x + 20, y: at.y - 20 })?.id).toBe('on-a-b');
    expect(spotFor(spots, 'a', at)?.id).not.toBe('on-a-b');
    expect(spotFor(spots, 'c', { x: at.x, y: at.y - 2000 })).toBeNull();
  });

  it('puts small parts of a screen over the big ones around them', () => {
    expect(bySize([{ w: 10, h: 10 }, { w: 100, h: 100 }]).map((p) => p.w)).toEqual([100, 10]);
  });
});

describe('following the server', () => {
  const page = { phase: 'ready' as const, meta: null, question: 'q', report: null, job: null, error: null, ux: null, pictures: null, agent: { name: 'Claude', asks: 'page' as const } } as unknown as Parameters<typeof onEvent>[0];
  it('takes its own events and no other map\'s, and shows a job until it is over', () => {
    const ux = { steps: [] } as unknown as UxState;
    expect(onEvent(page, { type: 'ux', mapId: 'm', ux }, 'm').ux).toBe(ux);
    expect(onEvent(page, { type: 'ux', mapId: 'other', ux }, 'm')).toBe(page);
    const on = onEvent(page, { type: 'job', mapId: 'm', job: 'ask', status: 'started', question: 'x', at: 1 }, 'm');
    expect(on.job).toMatchObject({ question: 'x', startedAt: 1 });
    expect(onEvent(on, { type: 'job', mapId: 'm', job: 'ask', status: 'done', question: 'x' }, 'm')).toMatchObject({ job: null, phase: 'ready' });
  });
});

describe('the versions of a screen there are to choose from', () => {
  const turn = (id: string, box: string | null, versions: [name: string, screen: string | null, built?: boolean][], files: string[] = []) =>
    ({ id, kind: 'message', box, name: '', said: '', at: 0, status: 'done', undoable: false, files, versions: versions.map(([name, screen, built]) => ({ name, screen, v: `v-${name}`, built: !!built })) }) as UxTurn;
  const names = (edits: UxTurn[], screen = 'a') => offered({ edits }, screen)?.versions.map((v) => v.name) ?? null;

  it('are those of the last turn that drew it, through whatever is only said after', () => {
    expect(names([])).toBeNull();
    expect(names([turn('1', 'a', [['Old', 'a']]), turn('2', 'a', [['Warm', 'a'], ['Bold', 'a'], ['Other', 'b']]), turn('3', 'a', [])])).toEqual(['Warm', 'Bold']);
    expect(names([turn('1', 'a', [['Warm', 'a']]), turn('2', 'b', [], ['b.tsx'])])).toEqual(['Warm']);
  });
  it('are none once one was built, or the screen was changed since', () => {
    expect(names([turn('1', 'a', [['Warm', 'a', true], ['Bold', 'a']]), turn('2', 'a', [], ['a.tsx'])])).toBeNull();
    expect(names([turn('1', 'a', [['Warm', 'a'], ['Bold', 'a']]), turn('2', 'a', [], ['a.tsx'])])).toBeNull();
  });
});
