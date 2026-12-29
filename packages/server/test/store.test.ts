// Where flows are kept, how those made while this was called illuminate come along, and files that don't look right.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStore } from '../src/store';
import { cleanup, copyCareApp } from './helpers';

afterEach(cleanup);
const evidence = [{ file: 'src/ui/PatientPage.tsx', line: 10, text: '<h1>Patient</h1>' }];
const node = (id: string, more: object = {}) => ({ id, area: 'app', name: id, evidence, ...more });
const meta = (id: string, more: object = {}) => ({ id, question: id, createdAt: 'x', updatedAt: 'x', commit: null, makerSession: null, explainerSession: null, cost: 0, ux: true, ...more });
const map = { version: 1, question: 'q', areas: [{ id: 'app', label: 'App' }], nodes: [node('a'), node('b')], edges: [{ id: 'a-b', from: 'a', to: 'b', label: 'goes on', evidence }] };
function saved(files: Record<string, unknown>, dir = '.evoke/flows') {
  const root = copyCareApp();
  mkdirSync(join(root, dir), { recursive: true });
  for (const [id, json] of Object.entries(files)) writeFileSync(join(root, dir, `${id}.json`), typeof json === 'string' ? json : JSON.stringify(json));
  return root;
}

describe('saved flows', () => {
  it('are found again, and a file beside them that is no flow is neither listed, opened nor touched', () => {
    const code = { meta: { ...meta('how-it-works'), ux: undefined }, map };
    const root = saved({ booking: { meta: meta('booking'), map }, 'how-it-works': code, broken: '{' });
    const store = createStore(root);
    expect(store.list().map((m) => m.id)).toEqual(['booking']);
    expect(store.get('booking')).toMatchObject({ meta: { id: 'booking' }, ux: { yours: [], edits: [] } });
    expect(store.get('how-it-works')).toBeNull();
    expect(store.get('broken')).toBeNull();
    expect(JSON.parse(readFileSync(join(root, '.evoke/flows/how-it-works.json'), 'utf8'))).toEqual(JSON.parse(JSON.stringify(code)));
    // Its name is taken all the same.
    expect(store.newId('How it works', new Set())).not.toBe('how-it-works');
  });

  it('from the first version lose what was only planned on them, and keep the rest', () => {
    const proposed = { ...map, nodes: [...map.nodes, { id: 'new', area: 'app', name: 'New', proposed: { kind: 'add' } }], edges: [...map.edges, { id: 'b-new', from: 'b', to: 'new', label: 'x', proposed: { kind: 'add' } }] };
    const got = createStore(saved({ booking: { meta: meta('booking'), map: proposed } })).get('booking')!;
    expect(got.map.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(got.map.edges.map((e) => e.id)).toEqual(['a-b']);
  });

  it('made under the old name are copied over once, with what belongs to them, and maps of the code stay behind', () => {
    const root = saved({ booking: { meta: meta('booking'), map, ux: { yours: [], edits: [{ id: 'e1', shot: 'abc123' }] } }, 'how-it-works': { meta: { ...meta('how-it-works'), ux: undefined }, map } }, '.illuminate/maps');
    const put = (at: string, text: string) => { mkdirSync(join(root, at, '..'), { recursive: true }); writeFileSync(join(root, at), text); };
    put('.illuminate/drawings/booking.json', 'drawn');
    put('.illuminate/drawings/how-it-works.json', 'not a flow');
    put('.illuminate/plans/booking.json', 'way there');
    put('.illuminate/screens/abc123.png', 'picture');
    put('.illuminate/screens/fff999.png', 'of something else');
    const store = createStore(root);
    expect(store.list().map((m) => m.id)).toEqual(['booking']);
    expect(store.get('booking')!.ux!.edits).toHaveLength(1);
    expect(readdirSync(join(root, '.evoke'), { recursive: true }).map(String).filter((f) => /\.\w+$/.test(f)).sort()).toEqual(['drawings/booking.json', 'flows/booking.json', 'plans/booking.json', 'screens/abc123.png']);
    expect(existsSync(join(root, '.illuminate/maps/booking.json'))).toBe(true); // the old ones are left where they are
    // Once: a flow taken out since doesn't come back.
    rmSync(join(root, '.evoke/flows/booking.json'));
    expect(createStore(root).list()).toEqual([]);
  });

  it('nothing is made in a project that has none', () => {
    const root = saved({ 'how-it-works': { meta: { ...meta('how-it-works'), ux: undefined }, map } }, '.illuminate/maps');
    expect(createStore(root).list()).toEqual([]);
    expect(existsSync(join(root, '.evoke'))).toBe(false);
  });
});
