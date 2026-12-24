// The design page's parts that are only code: a plan laid over the flow, citations moved after small changes, and
// putting files back.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { addStep, planLines, withPlan, type Flow, type FlowStep } from '../src/flow';
import { movedTo } from '../src/reanchor';
import { rememberTree, takeBack, writtenSince } from '../src/takeback';

const flow = (ways: string): Flow => {
  const arrows = ways.split(' ').map((w) => ({ id: w, from: w[0]!, to: w[1]!, label: w, branch: null }));
  return { screens: [...new Set(arrows.flatMap((a) => [a.from, a.to]))].map((id) => ({ id, name: id.toUpperCase(), about: '', kind: 'screen', branch: null })), arrows };
};
const ways = (f: Flow) => f.arrows.map((a) => a.from + a.to).sort().join(' ');
const plan = (f: Flow, ...steps: FlowStep[]) => steps.reduce<FlowStep[]>((all, s) => {
  const r = addStep(f, all, s);
  if ('problem' in r) throw new Error(r.problem);
  return r.steps;
}, []);
const move = (screen: string, after: string | null, before: string | null): FlowStep => ({ id: `m${screen}${after}${before}`, kind: 'move', screen, after, before });
const add = (screen: string, after: string | null, before: string | null): FlowStep => ({ id: `a${screen}`, kind: 'add', screen, name: screen.toUpperCase(), about: '', after, before });

describe('a plan for the flow', () => {
  it('moves, adds and takes out screens, joining what was around them', () => {
    const f = flow('ab bc cd');
    expect(ways(withPlan(f, plan(f, move('c', 'a', 'b'))).flow)).toBe('ac bd cb');
    expect(ways(withPlan(f, plan(f, add('x', 'b', 'c'))).flow)).toBe('ab bx cd xc');
    expect(ways(withPlan(f, plan(f, { id: 'r', kind: 'remove', screen: 'b' })).flow)).toBe('ac cd');
    expect(ways(withPlan(f, plan(f, add('x', 'd', null))).flow)).toBe('ab bc cd dx');
  });

  it('folds steps together: moved back is no change, a planned screen taken out is forgotten', () => {
    const f = flow('ab bc cd');
    expect(plan(f, move('c', 'a', 'b'), move('c', 'b', 'd'))).toEqual([]);
    expect(plan(f, add('x', 'b', 'c'), { id: 'r', kind: 'remove', screen: 'x' })).toEqual([]);
    expect(plan(f, move('c', 'a', 'b'), move('c', 'd', null))).toHaveLength(1);
  });

  it('drops the steps the code has made impossible, and says each in words', () => {
    const f = flow('ab bc');
    const steps = plan(f, add('x', 'a', 'b'), move('c', 'a', 'x'));
    expect(planLines(f, steps)).toEqual(['Add "X" between "A" and "B"', 'Move "C" between "A" and "X"']);
    expect(withPlan(flow('ac'), steps).steps).toEqual([]);
    expect(addStep(f, [], move('zz', 'a', 'b'))).toHaveProperty('problem');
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
});
