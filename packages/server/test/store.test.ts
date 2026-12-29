// Where flows are kept, and what is left alone there: maps of the code made with the original illuminate, and files that
// don't look right.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createStore } from '../src/store';
import { cleanup, copyCareApp } from './helpers';

afterEach(cleanup);
const evidence = [{ file: 'src/ui/PatientPage.tsx', line: 10, text: '<h1>Patient</h1>' }];
const node = (id: string, more: object = {}) => ({ id, area: 'app', name: id, evidence, ...more });
const meta = (id: string, more: object = {}) => ({ id, question: id, createdAt: 'x', updatedAt: 'x', commit: null, makerSession: null, explainerSession: null, cost: 0, ux: true, ...more });
const map = { version: 1, question: 'q', areas: [{ id: 'app', label: 'App' }], nodes: [node('a'), node('b')], edges: [{ id: 'a-b', from: 'a', to: 'b', label: 'goes on', evidence }] };
function saved(files: Record<string, unknown>, dir = '.illuminate/maps') {
  const root = copyCareApp();
  mkdirSync(join(root, dir), { recursive: true });
  for (const [id, json] of Object.entries(files)) writeFileSync(join(root, dir, `${id}.json`), typeof json === 'string' ? json : JSON.stringify(json));
  return root;
}

describe('saved flows', () => {
  it('are found again, and a map of the code beside them is neither listed, opened nor touched', () => {
    const code = { meta: { ...meta('how-it-works'), ux: undefined }, map };
    const root = saved({ booking: { meta: meta('booking'), map }, 'how-it-works': code, broken: '{' });
    const store = createStore(root);
    expect(store.list().map((m) => m.id)).toEqual(['booking']);
    expect(store.get('booking')).toMatchObject({ meta: { id: 'booking' }, ux: { yours: [], edits: [] } });
    expect(store.get('how-it-works')).toBeNull();
    expect(store.get('broken')).toBeNull();
    expect(JSON.parse(readFileSync(join(root, '.illuminate/maps/how-it-works.json'), 'utf8'))).toEqual(JSON.parse(JSON.stringify(code)));
    // Its name is taken all the same.
    expect(store.newId('How it works', new Set())).not.toBe('how-it-works');
  });

  it('from the first version lose what was only planned on them, and keep the rest', () => {
    const proposed = { ...map, nodes: [...map.nodes, { id: 'new', area: 'app', name: 'New', proposed: { kind: 'add' } }], edges: [...map.edges, { id: 'b-new', from: 'b', to: 'new', label: 'x', proposed: { kind: 'add' } }] };
    const got = createStore(saved({ booking: { meta: meta('booking'), map: proposed } })).get('booking')!;
    expect(got.map.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(got.map.edges.map((e) => e.id)).toEqual(['a-b']);
  });

  it('are moved from the folder they were in under the old name, unless there is a new one', () => {
    const root = saved({ old: { meta: meta('old'), map } }, '.codemap/maps');
    expect(createStore(root).list().map((m) => m.id)).toEqual(['old']);
    expect(existsSync(join(root, '.codemap'))).toBe(false);
    const both = saved({ old: { meta: meta('old'), map } }, '.codemap/maps');
    mkdirSync(join(both, '.illuminate/maps'), { recursive: true });
    createStore(both);
    expect(existsSync(join(both, '.codemap/maps'))).toBe(true);
  });
});
