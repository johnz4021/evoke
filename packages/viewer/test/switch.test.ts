// One switch at a time. A map that is both a change (part of a plan was built) and a plan (more is proposed) shows the
// switch for what the conversation did last, so the map follows the conversation instead of piling up contexts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMap } from '@illuminate/core';
import { captionOf, lastDone, marksIn, switchOf, versionFor, versionsOf } from '../src/views';
import type { CheckReport, CodeMap } from '../src/types';

const care = (() => {
  const r = parseMap(JSON.parse(readFileSync(fileURLToPath(new URL('../../core/test/fixtures/care-app.map.json', import.meta.url)), 'utf8')));
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
})();
const first = care.nodes[0]!;
/** The care map with a box built by an earlier answer (`built`) and a box proposed by a later one (`idea`). */
const both = (() => {
  const r = parseMap({ ...care, nodes: [...care.nodes, { id: 'idea', area: first.area, name: 'Welcome rule', proposed: { kind: 'add' }, symbol: 'src/rules.ts#welcome' }], edges: [...care.edges, { id: 'to-idea', from: first.id, to: 'idea', kind: 'then', label: 'would start', proposed: { kind: 'add' } }] });
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
})();
const reportOf = (map: CodeMap, o: { since?: boolean; pending?: boolean }): CheckReport => ({
  summary: { claims: 1, confirmed: 1, unconfirmed: 0 },
  nodes: Object.fromEntries(map.nodes.map((n) => [n.id, { status: 'confirmed', ...(n.id === 'idea' && o.pending ? { proposal: { kind: 'add', state: 'pending' } } : {}), ...(n.id === first.id && o.since ? { change: { kind: 'added' } } : {}) }])),
  edges: Object.fromEntries(map.edges.map((e) => [e.id, { status: 'confirmed' }])),
  absences: {},
  ...(o.since ? { since: { ref: 'abcdef1234', commit: 'abcdef1234' } } : {}),
}) as unknown as CheckReport;
const built = { added: [], built: true as const };
const proposed = { added: ['idea'] };
const words = { added: [] };

describe('what the conversation did last', () => {
  it('is the latest answer that built or proposed something; answers in words alone don\'t count', () => {
    expect(lastDone(both, [])).toBeNull();
    expect(lastDone(both, [built, proposed, words])).toBe('plan');
    expect(lastDone(both, [proposed, built, words])).toBe('change');
    expect(lastDone(both, [{ added: [], proposed: ['idea'] }])).toBe('plan'); // marked an existing box as to change
  });
  it('doesn\'t count a proposal that is no longer drawn as one (built since, or its answer hidden)', () => {
    expect(lastDone(care, [proposed])).toBeNull();
    expect(lastDone(care, [built, proposed])).toBe('change'); // so the build before it is what was done last
  });
});

describe('a build from a related map', () => {
  it('counts as done after the answers this map had then, until an answer here proposes something', () => {
    expect(lastDone(both, [proposed], 1)).toBe('change'); // built after the proposal
    expect(lastDone(both, [], 0)).toBe('change');
    expect(lastDone(both, [built, proposed], 1)).toBe('plan'); // proposed again since
    expect(lastDone(both, [proposed, words], 1)).toBe('change'); // a reply in words doesn't change it
  });
});

describe('the one switch', () => {
  const report = reportOf(both, { since: true, pending: true });
  it('follows what was done last on a map that is both', () => {
    expect(switchOf(both, report, 'change')).toBe('change');
    expect(switchOf(both, report, 'plan')).toBe('plan');
    expect(switchOf(both, report, null)).toBe('change'); // made as both, nothing done since
    expect(versionsOf(both, report, 'change').map((v) => v.label)).toEqual(['Before', 'After', 'Both']);
    expect(versionsOf(both, report, 'plan').map((v) => v.label)).toEqual(['Now', 'With the change', 'Both']);
  });
  it('is the one a map has, whatever was done last', () => {
    expect(switchOf(both, reportOf(both, { pending: true }), 'change')).toBe('plan');
    expect(switchOf(care, reportOf(care, { since: true }), 'plan')).toBe('change');
    expect(switchOf(care, reportOf(care, {}), 'plan')).toBeNull();
  });
  it('draws a proposal\'s versions on the code as it is now, and keeps what is still proposed on top of Before / After', () => {
    const plan = marksIn(both, report, versionFor('plan', report, 'before', 'now'));
    expect(plan.when).toBe('after'); // the build's Before isn't reachable from the proposal's switch
    expect(plan.ghost('idea')).toBe('unbuilt');
    const change = marksIn(both, report, versionFor('change', report, 'before', 'now'));
    expect(change.when).toBe('before');
    expect(change.proposal('idea')).toMatchObject({ kind: 'add', state: 'pending' }); // still proposed, drawn on top
  });
  it('names the version under an exported picture from the switch it came from', () => {
    expect(captionOf(both, report, versionFor('plan', report, 'both', 'now'))).toBe('Now: the code as it is');
    expect(captionOf(both, report, versionFor('change', report, 'before', 'both'))).toContain('Before:');
  });
});
