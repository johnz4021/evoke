// The design page: where its screens and the places between them go, and how it follows the server.
import { describe, expect, it } from 'vitest';
import { askAt } from '../src/ask-here';
import type { Flow, UxState, UxTurn } from '../src/types';
import { askedText, firstFlow, flowsFrom, pick, flowsOffered, offered, onEvent, unmarked, withoutGone } from '../src/ux-state';
import { bestMatch, looksIn, shiftFor, viewFor } from '../src/ux-look';
import { beside, bySize, CARD, layoutFlow, spotFor } from '../src/ux-layout';

const screen = (id: string, branch: string | null = null) => ({ id, name: id, about: '', kind: 'screen', branch });
const arrow = (from: string, to: string, branch: string | null = null) => ({ id: `${from}-${to}`, from, to, label: 'taps', branch });
const FLOW: Flow = { screens: [screen('a'), screen('b'), screen('c'), screen('x', 'Full')], arrows: [arrow('a', 'b'), arrow('b', 'c'), arrow('a', 'x', 'Full')] };

describe('laying out the flow', () => {
  it('puts the main way on one line and the other below, with a place on every arrow and at the ends', () => {
    const l = layoutFlow(FLOW);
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

  it('makes a column one step further in, so arrows only point left when they go back', () => {
    // The flow of a tester's page: a way in before the main one, a detour, one that goes back, one with a start of its own.
    const flow: Flow = {
      screens: [screen('waiting', 'Not yet'), screen('done'), screen('photo', 'Photo'), screen('feed'), screen('post'), screen('person'), screen('activity', 'News'), screen('empty', 'Find'), screen('search', 'Find'), screen('contacts', 'Find')],
      arrows: [arrow('done', 'feed'), arrow('feed', 'post'), arrow('post', 'person'), arrow('waiting', 'done', 'Not yet'), arrow('done', 'photo', 'Photo'), arrow('photo', 'done', 'Photo'), arrow('feed', 'activity', 'News'), arrow('activity', 'post', 'News'), arrow('empty', 'search', 'Find'), arrow('search', 'contacts', 'Find'), arrow('search', 'person', 'Find')],
    };
    const l = layoutFlow(flow);
    const [xs, ys] = [[...new Set(Object.values(l.boxes).map((b) => b.x))].sort((a, b) => a - b), [...new Set(Object.values(l.boxes).map((b) => b.y))].sort((a, b) => a - b)];
    const at = (id: string) => [xs.indexOf(l.boxes[id]!.x), ys.indexOf(l.boxes[id]!.y)];
    expect(Object.fromEntries(flow.screens.map((s) => [s.id, at(s.id)]))).toEqual({
      waiting: [0, 0], done: [1, 0], feed: [2, 0], post: [4, 0], person: [5, 0], photo: [2, 1], activity: [3, 1], empty: [0, 2], search: [1, 2], contacts: [2, 2],
    });
    expect(l.arrows.filter((a) => a.back).map((a) => a.id)).toEqual(['photo-done']);
    for (const a of l.arrows) expect(l.boxes[a.to]!.x > l.boxes[a.from]!.x).toBe(!a.back);
    // The words on the arrows are off the screens and off each other.
    const words = l.arrows.map((a) => ({ x: a.at.x - 69, y: a.at.y - 50, w: 138, h: 60 }));
    const over = (a: (typeof words)[number], b: (typeof words)[number]) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    words.forEach((w, i) => expect([...Object.values(l.boxes), ...words.slice(0, i)].some((o) => over(w, o))).toBe(false));
    // Opened, a screen has the ones before it on its left and where it leads on its right.
    expect(beside(flow, 'done').from.map((a) => a.from)).toEqual(['waiting']);
    expect(beside(flow, 'done').to.map((a) => a.to)).toEqual(['feed', 'photo']);
    expect(beside(flow, 'photo').to.map((a) => a.to)).toEqual(['done']);
  });

  it('keeps to the main way when something beside it leads into the middle of a loop', () => {
    const l = layoutFlow({ screens: [screen('a'), screen('b'), screen('c'), screen('x', 'Other')], arrows: [arrow('a', 'b'), arrow('b', 'c'), arrow('c', 'a'), arrow('x', 'b', 'Other')] });
    expect(l.arrows.filter((a) => a.back).map((a) => a.id)).toEqual(['c-a']);
    expect(l.boxes['c']!.x).toBeGreaterThan(l.boxes['b']!.x);
  });

  it('draws two ways between the same screens as one arrow that says both', () => {
    const l = layoutFlow({ screens: [screen('a'), screen('b')], arrows: [{ ...arrow('a', 'b', 'Short'), id: 'short', label: 'taps Skip' }, { ...arrow('a', 'b'), label: 'answers' }] });
    expect(l.arrows).toMatchObject([{ id: 'a-b', label: 'taps Skip, or answers', branch: null }]);
  });

  it('lays out a flow whose screens are all on some way, and an empty one', () => {
    const all = layoutFlow({ screens: [screen('a', 'X'), screen('b', 'X')], arrows: [arrow('a', 'b', 'X')] });
    expect(Object.keys(all.boxes)).toEqual(['a', 'b']);
    expect((layoutFlow({ screens: [], arrows: [] })).spots).toEqual([]);
  });

  it('lets a screen go to the nearest place, never beside itself or far from any', () => {
    const { spots } = layoutFlow(FLOW);
    const at = spots.find((s) => s.id === 'on-a-b')!;
    expect(spotFor(spots, 'c', { x: at.x + 20, y: at.y - 20 })?.id).toBe('on-a-b');
    expect(spotFor(spots, 'a', at)?.id).not.toBe('on-a-b');
    expect(spotFor(spots, 'c', { x: at.x, y: at.y - 2000 })).toBeNull();
  });

  it('puts what a version takes out under everything that stays', () => {
    const gone = (id: string) => ({ ...screen(id), mark: 'gone' as const });
    const l = layoutFlow({ screens: [screen('a'), screen('b'), gone('x'), gone('y'), screen('full', 'Full')], arrows: [arrow('a', 'b'), { ...arrow('a', 'x'), mark: 'gone' }, { ...arrow('x', 'y'), mark: 'gone' }, arrow('a', 'full', 'Full')] });
    expect(l.boxes.full!.y).toBeLessThan(l.boxes.x!.y);
    expect(l.boxes.x!.y).toBe(l.boxes.y!.y);
  });

  it('gives a way a row of its own where another one goes on through the gap it comes in by', () => {
    const flow: Flow = { screens: [screen('a'), screen('b'), screen('c'), screen('x', 'Full'), screen('y', 'Friend')], arrows: [arrow('a', 'b'), arrow('b', 'c'), arrow('a', 'x', 'Full'), arrow('x', 'c', 'Full'), arrow('b', 'y', 'Friend')] };
    const l = layoutFlow(flow);
    expect(l.boxes.y!.y).toBeGreaterThan(l.boxes.x!.y);
    // One turn down and one in: no way round.
    expect(l.arrows.find((r) => r.id === 'b-y')!.at.y).toBe(l.boxes.y!.y + CARD.h / 2);
  });

  it('puts small parts of a screen over the big ones around them', () => {
    expect(bySize([{ w: 10, h: 10 }, { w: 100, h: 100 }]).map((p) => p.w)).toEqual([100, 10]);
  });
});

describe('following the server', () => {
  const page = { phase: 'ready' as const, meta: null, question: 'q', report: null, job: null, error: null, ux: null, pictures: null, agent: { name: 'Claude', asks: 'page' as const } } as unknown as Parameters<typeof onEvent>[0];
  it('takes its own events and no other map\'s, and shows a job until it is over', () => {
    const ux = { yours: [] } as unknown as UxState;
    expect(onEvent(page, { type: 'ux', mapId: 'm', ux }, 'm').ux).toBe(ux);
    expect(onEvent(page, { type: 'ux', mapId: 'other', ux }, 'm')).toBe(page);
    const on = onEvent(page, { type: 'job', mapId: 'm', job: 'ask', status: 'started', question: 'x', at: 1 }, 'm');
    expect(on.job).toMatchObject({ question: 'x', startedAt: 1 });
    expect(onEvent(on, { type: 'job', mapId: 'm', job: 'ask', status: 'done', question: 'x' }, 'm')).toMatchObject({ job: null, phase: 'ready' });
  });
});

describe('the versions of a screen there are to choose from', () => {
  const turn = (id: string, box: string | null, versions: [name: string, screen: string | null, built?: boolean][], files: string[] = []) =>
    ({ id, kind: 'message', box, name: '', said: '', at: 0, status: 'done', undoable: false, files, flows: [], versions: versions.map(([name, screen, built]) => ({ name, screen, v: `v-${name}`, built: !!built })) }) as UxTurn;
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

describe('versions of the flow', () => {
  // As the server marks them: b taken out, n put in its place.
  const NEW: Flow = {
    screens: [screen('a'), { ...screen('n'), mark: 'new' }, { ...screen('b'), mark: 'gone' }, screen('c'), screen('x', 'Full')],
    arrows: [arrow('a', 'x', 'Full'), { ...arrow('a', 'n'), mark: 'new' }, { ...arrow('n', 'c'), mark: 'new' }, { ...arrow('a', 'b'), mark: 'gone' }, { ...arrow('b', 'c'), mark: 'gone' }],
  };
  it('keep what is gone in sight, where nothing can be put', () => {
    const l = layoutFlow(NEW);
    expect(l.arrows.filter((a) => a.mark === 'gone').map((a) => a.id)).toContain('a-b');
    // The flow it leaves reads as if it had never been there: it is under it.
    const clean = layoutFlow(withoutGone(NEW));
    for (const id of ['a', 'n', 'c']) expect(l.boxes[id]).toEqual(clean.boxes[id]);
    expect(l.boxes.b!.y).toBeGreaterThan(l.boxes.a!.y);
    expect(l.spots.filter((s) => s.after === 'b' && !s.before)).toEqual([]);
    const gone = l.spots.find((s) => s.id === 'on-a-b')!;
    expect(gone.gone).toBe(true);
    expect(spotFor([gone], 'c', gone)).toBeNull();
    expect(withoutGone(NEW).screens.map((s) => s.id)).toEqual(['a', 'n', 'c', 'x']);
  });

  it('to choose from are theirs, and those drawn last or that they opened', () => {
    const view = (name: string, built = false) => ({ name, built, flow: NEW, lines: [], sketches: {}, undrawn: {} });
    const edits = [{ id: '1', flows: [view('Short')] }, { id: '2', flows: [view('Long'), view('Same', true)] }] as unknown as UxTurn[];
    const names = (on: Parameters<typeof flowsOffered>[1], offered: string | null = '2') => flowsOffered({ yours: [view('Yours')], edits, offered }, on).map((v) => v.name);
    expect(names(null)).toEqual(['Yours', 'Long']);
    expect(names({ turn: '1', name: 'Short' })).toEqual(['Yours', 'Short']);
    expect(names(null, null)).toEqual(['Yours']);
  });
});

describe('saying something at a place in the flow', () => {
  it('opens under the place, over it where there is no room under, and always inside the canvas', () => {
    const room = { w: 1000, h: 600 };
    const at = (x: number, y: number, w = 0, h = 0) => askAt({ x, y, w, h }, room);
    expect(at(500, 200)).toEqual({ left: 340, top: 222 });
    expect(at(500, 560)).toEqual({ left: 340, bottom: 62 });
    expect(at(990, 200).left).toBe(668);
    expect(at(-50, -80)).toEqual({ left: 12, top: 12 });
    // Screens they picked: clear of all of them, beside them when they fill the height.
    expect(at(100, 200, 400, 200)).toEqual({ left: 140, top: 422 });
    expect(at(100, 250, 400, 200)).toEqual({ left: 140, bottom: 372 });
    expect(at(100, 50, 400, 500)).toEqual({ left: 522, top: 225 });
    expect(at(500, 50, 400, 500)).toEqual({ left: 158, top: 225 });
    expect(at(20, 50, 960, 500)).toEqual({ left: 340, bottom: 12 });
  });
});

describe('picking screens in the flow', () => {
  it('adds and takes out with a click, adds with a drag, and says what is picked', () => {
    const one = pick(null, ['a'], true);
    expect(one).toEqual({ picked: ['a'] });
    expect(pick(one, ['b'], true)).toEqual({ picked: ['a', 'b'] });
    expect(pick(one, ['a'], true)).toBeNull();
    expect(pick(one, ['a', 'c'], false)).toEqual({ picked: ['a', 'c'] });
    // In place of a place between two screens.
    expect(pick({ id: 'on-a-b', after: 'a', before: 'b', x: 0, y: 0 }, ['c'], true)).toEqual({ picked: ['c'] });
    const flow: Flow = { screens: ['a', 'b', 'c', 'd', 'e'].map((id) => screen(id)), arrows: [arrow('a', 'b')] };
    const name = (id: string) => `“${flow.screens.find((s) => s.id === id)!.name}”`;
    expect(askedText({ picked: ['a'] }, flow)).toBe(name('a'));
    expect(askedText({ picked: ['a', 'b'] }, flow)).toBe(`2 screens: ${name('a')}, ${name('b')}`);
    expect(askedText({ picked: ['a', 'b', 'c', 'd', 'e'] }, flow)).toBe(`5 screens: ${name('a')}, ${name('b')}, ${name('c')} and 2 more`);
    expect(askedText({ id: 'way-a', after: 'a', before: null, x: 0, y: 0 }, flow)).toBe(`Another way from ${name('a')}`);
    expect(askedText({ id: 'end-b', after: 'b', before: null, x: 0, y: 0 }, flow)).toBe(`After ${name('b')}`);
  });
});

describe('where a reply points', () => {
  it('reads the screens and the things on them out of its links, each once and in order', () => {
    expect(looksIn('[Search](box:search) has [the button](box:search "Share your invite link"), like [Search](box:search). See [docs](https://example.com).')).toEqual([
      { id: 'search', part: null }, { id: 'search', part: 'Share your invite link' },
    ]);
  });

  it('finds what says the words with the least around them, whatever its quotes and spaces', () => {
    const texts = ['Friends You’ll see  their steps Invite a friend', 'Invite a friend to Mote', 'Invite a friend', 'Search'];
    expect(bestMatch(texts, 'invite a friend')).toBe(2);
    expect(bestMatch(texts, "You'll see their steps")).toBe(0);
    expect(bestMatch(texts, 'Delete')).toBe(-1);
    expect(bestMatch(texts, ' ')).toBe(-1);
  });

  const room = { w: 1000, h: 700 };
  const box = (x: number, y = 0) => ({ x, y, w: 216, h: 500 });
  const inView = (v: { x: number; y: number; zoom: number }, r: { x: number; y: number; w: number; h: number }) => r.x * v.zoom + v.x >= 0 && r.y * v.zoom + v.y >= 0 && (r.x + r.w) * v.zoom + v.x <= room.w && (r.y + r.h) * v.zoom + v.y <= room.h;
  it('goes close to one screen, closer to a part of it, and shows a few together', () => {
    const one = viewFor({ boxes: [box(2000)], part: null, room, most: 1.8, least: 0.62 })!;
    expect(inView(one, box(2000))).toBe(true);
    const button = { x: 2020, y: 420, w: 176, h: 40 };
    const close = viewFor({ boxes: [box(2000)], part: button, room, most: 1.8, least: 0.62 })!;
    expect(close.zoom).toBeGreaterThan(one.zoom);
    expect(inView(close, button)).toBe(true);
    const both = viewFor({ boxes: [box(0), box(400)], part: null, room, most: 1.8, least: 0.62 })!;
    expect(inView(both, box(0)) && inView(both, box(400))).toBe(true);
  });

  it('does not show screens together that are too far apart to be read', () => {
    expect(viewFor({ boxes: [box(0), box(4000)], part: null, room, most: 1.8, least: 0.62 })).toBeNull();
  });

  it('moves a drawing only for what is below its top, and never past its end', () => {
    expect(shiftFor({ x: 0, y: 100, w: 10, h: 40 }, 800, 1600)).toBe(0);
    expect(shiftFor({ x: 0, y: 1000, w: 10, h: 40 }, 800, 1600)).toBe(620);
    expect(shiftFor({ x: 0, y: 1550, w: 10, h: 40 }, 800, 1600)).toBe(800);
  });
});

describe('a flow with nothing in the code yet', () => {
  const v = (name: string) => ({ name, lines: [], sketches: {}, undrawn: {}, built: false, flow: { screens: [{ id: 'a', name: 'A', about: '', kind: 'screen', branch: null, mark: 'new' as const }], arrows: [] } });
  const ux = (screens: number) => ({ flow: { screens: Array(screens).fill(v('x').flow.screens[0]), arrows: [] }, yours: [], offered: 'e1', edits: [{ id: 'e1', flows: [v('Calm'), v('Loud')] }] }) as unknown as UxState;
  it('shows the first version of it by itself', () => {
    expect(firstFlow(ux(0))).toEqual({ turn: 'e1', name: 'Calm' });
    expect(firstFlow(ux(1))).toBeNull();
  });
  it('doesn\'t call every screen new', () => expect(unmarked(v('Calm').flow).screens[0]!.mark).toBeUndefined());
  it('is in the list of flows by its title, also while it is being drawn', () => {
    const meta = (id: string, more: object) => ({ id, question: `about ${id}`, updatedAt: '2026-01-01', ...more }) as never;
    expect(flowsFrom({ maps: [meta('one', { ux: true, title: 'One' }), meta('code', {})], making: [{ id: 'two', question: 'Two', ux: true }, { id: 'three', question: 'a map' }] }).map((f) => [f.id, f.title, !!f.making])).toEqual([['two', 'Two', true], ['one', 'One', false]]);
  });
});
