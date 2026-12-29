// The design page's parts that are only code: versions of the flow compared with it, citations moved after small changes, and
// putting files back.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { changeLines, changeOf, edited, isNothing, NO_CHANGE, placeIn, shownIn, withChange, type Flow, type FlowChange, type FlowEdit } from '../src/flow';
import { movedTo } from '../src/reanchor';
import { rememberTree, takeBack, writtenSince } from '../src/takeback';

const flow = (ways: string): Flow => {
  const arrows = ways.split(' ').map((w) => ({ id: w, from: w[0]!, to: w[1]!, label: w, branch: null }));
  return { screens: [...new Set(arrows.flatMap((a) => [a.from, a.to]))].map((id) => ({ id, name: id.toUpperCase(), about: '', kind: 'screen', branch: null })), arrows };
};
const ways = (f: Flow) => f.arrows.map((a) => a.from + a.to).sort().join(' ');
const by = (f: Flow, ...edits: FlowEdit[]) => edits.reduce<FlowChange>((c, e) => {
  const r = edited(f, c, e);
  if (typeof r === 'string') throw new Error(r);
  return r;
}, NO_CHANGE);
const move = (screen: string, after: string | null, before: string | null): FlowEdit => ({ do: 'move', screen, after, before });
const marks = (f: Flow, c: FlowChange) => Object.fromEntries(shownIn(f, c).screens.flatMap((s) => (s.mark ? [[s.id, s.mark]] : [])));
const lines = (f: Flow, c: FlowChange, mark: 'new' | 'gone') => shownIn(f, c).arrows.filter((a) => a.mark === mark).map((a) => a.from + a.to).sort().join(' ');
/** As the agent draws one: only the ways, all of them. */
const drawn = (f: Flow, to: string, extra: string[] = []) => {
  const arrows = to.split(' ').map((w) => ({ from: w[0]!, to: w[1]! }));
  const ids = [...new Set(arrows.flatMap((a) => [a.from, a.to]))];
  return changeOf(f, { screens: ids.map((id) => ({ id, branch: null })), arrows }, extra.map((id) => ({ id, name: id.toUpperCase(), about: '', branch: null })));
};

describe('a version of the flow, compared with the flow as it is', () => {
  it('marks what is new, moved and gone, whoever drew it', () => {
    const f = flow('ab bc cd');
    expect(marks(f, drawn(f, 'ax xb bd', ['x']))).toEqual({ x: 'new', c: 'gone' });
    expect(changeLines(f, drawn(f, 'ax xb bd', ['x']))).toEqual(['Add "X" between "A" and "B"', 'Take out "C"']);
    // One screen explains it, not every one it passed.
    expect(marks(f, drawn(f, 'ad db bc'))).toEqual({ d: 'moved' });
    // Only going another way moves nothing.
    expect(marks(f, drawn(f, 'ab bc cd bd'))).toEqual({});
    expect(changeLines(f, drawn(f, 'ab bc cd bd'))).toEqual(['"B" leads to "D"']);
    expect(isNothing(f, drawn(f, 'ab bc cd'))).toBe(true);
  });

  it('shows a way that is gone only where nothing there says so already', () => {
    const f = flow('ab bc cd ad');
    expect(lines(f, drawn(f, 'ab bc cd'), 'gone')).toBe('ad');
    expect(changeLines(f, drawn(f, 'ab bc cd'))).toEqual(['"A" no longer leads to "D"']);
    expect(lines(f, drawn(f, 'ab bx xc cd ad', ['x']), 'gone')).toBe('');
    expect(lines(flow('ab bc cd'), drawn(flow('ab bc cd'), 'ac cb bd'), 'gone')).toBe('');
    expect(lines(f, drawn(f, 'ac cd ad'), 'gone')).toBe('ab bc');
  });

  it('takes other words on a way as a change, and no words as the way there is', () => {
    const f = flow('ab bc');
    const to = (label?: string) => changeOf(f, { screens: f.screens, arrows: [{ from: 'a', to: 'b', ...(label ? { label } : {}) }, { from: 'b', to: 'c' }] });
    expect(isNothing(f, to())).toBe(true);
    expect(isNothing(f, to('AB '))).toBe(true);
    expect(changeLines(f, to('swipes'))).toEqual(['"A" leads to "B" another way: swipes']);
    expect(withChange(f, to('swipes')).arrows.map((a) => a.label).sort()).toEqual(['bc', 'swipes']);
  });

  it('still lies right over a flow that changed underneath it', () => {
    const c = drawn(flow('ab bc'), 'ax xb bc', ['x']);
    // A screen more, which it never knew of, is not one it takes out.
    expect(ways(withChange(flow('ab bc cd'), c))).toBe('ax bc cd xb');
    expect(marks(flow('ab bc cd'), c)).toEqual({ x: 'new' });
    // Built: nothing left of it.
    expect(isNothing(flow('ax xb bc'), c)).toBe(true);
  });
});

describe('changing the flow by hand', () => {
  it('moves and takes out screens, joining what was around them', () => {
    const f = flow('ab bc cd');
    expect(ways(withChange(f, by(f, move('c', 'a', 'b'))))).toBe('ac bd cb');
    expect(marks(f, by(f, move('c', 'a', 'b')))).toEqual({ c: 'moved' });
    expect(marks(f, by(f, move('b', 'c', 'd')))).toEqual({ b: 'moved' });
    expect(ways(withChange(f, by(f, { do: 'remove', screen: 'b' })))).toBe('ac cd');
    expect(changeLines(f, by(f, { do: 'remove', screen: 'b' }))).toEqual(['Take out "B"']);
    expect(ways(withChange(f, by(f, move('b', 'd', null))))).toBe('ac cd db');
  });

  it('starts another way from a screen that leads somewhere already, and joins and parts any two', () => {
    const f = flow('ab bc');
    const fork = by(f, move('c', 'a', null));
    expect(ways(withChange(f, fork))).toBe('ab ac');
    expect(withChange(f, fork).screens.find((s) => s.id === 'c')!.branch).toBe(f.screens.find((s) => s.id === 'c')!.name);
    expect(ways(withChange(f, by(f, move('c', 'a', null), { do: 'connect', from: 'b', to: 'c' })))).toBe('ab ac bc');
    expect(ways(withChange(f, by(f, { do: 'disconnect', from: 'b', to: 'c' })))).toBe('ab');
    expect(changeLines(f, by(f, { do: 'disconnect', from: 'b', to: 'c' }))).toEqual(['"B" no longer leads to "C"']);
    expect(edited(f, NO_CHANGE, { do: 'connect', from: 'a', to: 'b' })).toContain('already');
  });

  it('is no change once it is put back', () => {
    const f = flow('ab bc cd');
    expect(isNothing(f, by(f, move('c', 'a', 'b'), move('c', 'b', 'd')))).toBe(true);
    expect(isNothing(f, edited(f, drawn(f, 'ab bx xc cd', ['x']), { do: 'remove', screen: 'x' }) as FlowChange)).toBe(true);
    expect(isNothing(f, by(f, { do: 'remove', screen: 'b' }, { do: 'restore', screen: 'b' }))).toBe(true);
    expect(isNothing(f, by(f, { do: 'disconnect', from: 'b', to: 'c' }, { do: 'connect', from: 'b', to: 'c' }))).toBe(true);
  });

  it('says in words where a place is', () => {
    const f = flow('ab bc');
    const name = (id: string) => f.screens.find((s) => s.id === id)!.name;
    expect(placeIn(f, { after: 'a', before: 'b' })).toBe(`between “${name('a')}” and “${name('b')}”`);
    expect(placeIn(f, { after: 'c', before: null })).toBe(`after “${name('c')}”`);
    expect(placeIn(f, { after: 'a', before: null })).toBe(`on another way from “${name('a')}”`);
    expect(placeIn(f, { after: null, before: 'a' })).toBe(`before “${name('a')}”`);
    expect([placeIn(f, { after: 'zz', before: null }), placeIn(f, { after: null, before: null })]).toEqual([null, null]);
  });

  it('says why something can\'t be', () => {
    const f = flow('ab bc');
    expect(edited(f, NO_CHANGE, move('zz', 'a', 'b'))).toContain('any more');
    expect(edited(f, NO_CHANGE, move('b', 'c', 'a'))).toContain('doesn\'t lead to');
    expect(edited(flow('ab'), by(flow('ab'), { do: 'remove', screen: 'a' }), { do: 'remove', screen: 'b' })).toContain('only screen');
  });
});

describe('moving a citation', () => {
  const was = 'a\n<h1>Title</h1>\n<button>Book</button>\nb';
  it('follows a line that moved, and one whose words changed', () => {
    expect(movedTo({ file: 'f', line: 3, text: '<button>Book</button>' }, was, `new\n${was}`)).toMatchObject({ line: 4, text: '<button>Book</button>' });
    expect(movedTo({ file: 'f', line: 3, text: '<button>Book</button>' }, was, 'a\n<h1>Title</h1>\n<p>x</p>\n<button>Reserve</button>\nb')).toMatchObject({ line: 4, text: '<button>Reserve</button>' });
  });
  it('gives up when nothing stands in its place', () => {
    expect(movedTo({ file: 'f', line: 3, text: '<button>Book</button>' }, was, 'a\n<h1>Title</h1>\nb')).toBeNull();
    expect(movedTo({ file: 'f', line: 3, text: 'was never there' }, was, was)).toBeNull();
  });
});

describe('putting files back', () => {
  let root = '';
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: root, stdio: 'ignore' });
  const write = (f: string, text: string) => writeFileSync(join(root, f), text);
  const read = (f: string) => readFileSync(join(root, f), 'utf8');

  it('restores edits, deletions, new files and work that wasn\'t committed, and never looks at secrets', () => {
    root = mkdtempSync(join(tmpdir(), 'illuminate-back-'));
    git('init', '-q');
    for (const f of ['kept.js', 'edited.js', 'gone.js']) write(f, `${f} committed`);
    git('add', '-A');
    git('commit', '-q', '-m', 'x');
    write('edited.js', 'my own work');
    write('.env', 'KEY=1');
    const then = rememberTree(root)!;
    write('edited.js', 'the agent');
    write('new.js', 'the agent');
    write('.env', 'KEY=2');
    rmSync(join(root, 'gone.js'));
    const written = writtenSince(root, then);
    expect(written.map((w) => w.file).sort()).toEqual(['edited.js', 'gone.js', 'new.js']);
    expect(takeBack(root, written)).toEqual({ ok: true });
    expect([read('edited.js'), read('gone.js'), read('kept.js'), existsSync(join(root, 'new.js')), read('.env')]).toEqual(['my own work', 'gone.js committed', 'kept.js committed', false, 'KEY=2']);
    // Changed again since: nothing at all is put back.
    write('edited.js', 'again');
    expect(takeBack(root, written).ok).toBe(false);
    expect(read('edited.js')).toBe('again');
  });

  it('knows what was written where there is no git yet, also when it is set up meanwhile, but keeps nothing to take back', () => {
    root = mkdtempSync(join(tmpdir(), 'illuminate-back-'));
    write('notes.md', 'an idea');
    write('same.md', 'x');
    write('.env', 'KEY=1');
    const then = rememberTree(root)!;
    expect(then.commit).toBeNull();
    git('init', '-q');
    write('notes.md', 'an idea, and more');
    write('app.js', 'the agent');
    write('.env', 'KEY=22');
    git('add', 'app.js', 'notes.md', 'same.md');
    git('commit', '-q', '-m', 'x');
    expect(writtenSince(root, then).map((w) => [w.file, w.before])).toEqual([['app.js', null], ['notes.md', false]]);
  });
});
