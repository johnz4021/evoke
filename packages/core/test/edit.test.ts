// Changing a flow after it's made: a change is validated like a new flow, and nothing else moves.
import { describe, expect, it } from 'vitest';
import { patchMap, removeFromMap, slugify } from '../src/edit';
import { load } from './care';

const MAP = load();

describe('patchMap', () => {
  it('replaces by id in place, adds new ones, and leaves the rest alone', () => {
    const notes = { ...MAP.nodes[1]!, name: 'Their notes' };
    const r = patchMap(MAP, { nodes: [notes, { ...MAP.nodes[0]!, id: 'settings', name: 'Settings' }] });
    if (!r.ok) throw new Error(r.problems.join('\n'));
    expect(r.map.nodes.map((n) => [n.id, n.name])).toEqual([['patient', 'Patient page'], ['notes', 'Their notes'], ['leads', 'Leads'], ['settings', 'Settings']]);
    expect(r.map.nodes[2]!.branch).toBe('Goes back to the lists');
    expect(r.map.edges).toEqual(MAP.edges);
  });

  it('drops a removed screen with the arrows to and from it', () => {
    const r = patchMap(MAP, { remove: ['leads'] });
    if (!r.ok) throw new Error(r.problems.join('\n'));
    expect([...r.map.nodes, ...r.map.edges].map((x) => x.id)).toEqual(['patient', 'notes', 'patient-notes']);
  });

  it('refuses a change that leaves the flow broken', () => {
    expect(patchMap(MAP, { edges: [{ ...MAP.edges[0]!, to: 'nowhere' }] })).toEqual({ ok: false, problems: ['arrow "patient-notes": there is no screen "nowhere"'] });
  });

  it('changes nothing when there is nothing to change', () => {
    expect(patchMap(MAP, {})).toEqual({ ok: true, map: MAP });
    expect(removeFromMap(MAP, new Set())).toEqual(MAP);
  });
});

describe('slugify', () => {
  it('names a flow\'s file after what they typed', () => {
    expect(slugify('What happens when a patient converts? Does the welcome email go out?')).toBe('patient-converts-welcome-email');
    expect(slugify('???')).toBe('flow');
  });
});
