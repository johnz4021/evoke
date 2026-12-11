// A box shown as its kinds, in its place: while the answer that split it is shown, the box gives way to its kinds,
// stacked where it was, and only what was below it in its area moves down. Hiding the answer brings the box back.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { check, parseMap, type CodeMap } from '@illuminate/core';
import { layoutMap, NODE_H } from '../src/layout';
import { addedIds, initialState, reducer, splitsOf, visibleMap, type State } from '../src/state';
import type { Answer } from '../src/types';

const APP = fileURLToPath(new URL('../../core/test/fixtures/care-app', import.meta.url));
const raw = JSON.parse(readFileSync(fileURLToPath(new URL('../../core/test/fixtures/care-app.map.json', import.meta.url)), 'utf8'));
const parse = (m: unknown): CodeMap => {
  const r = parseMap(m);
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};
const RULES = 'src/automations/evaluate.ts';
const first = parse(raw);
// The map after an answer split "Check the rules" (u1) into two kinds, each joined to the rest of the map.
const map = parse({
  ...raw,
  nodes: [
    ...raw.nodes,
    { id: 'k1', area: 'automations', name: 'Conversion rules', branch: 'Conversion rules', evidence: [{ file: RULES, line: 5, text: "trigger: 'converted'" }] },
    { id: 'k2', area: 'automations', name: 'Welcome email rule', branch: 'Welcome email rule', evidence: [{ file: RULES, line: 6, text: "rule.action === 'welcome_email'" }] },
  ],
  edges: [
    ...raw.edges,
    { id: 'ek1', from: 'j1', to: 'k1', kind: 'then', label: 'checks', evidence: [{ file: 'src/jobs/nightly.ts', line: 10, text: 'await evaluateRules' }] },
    { id: 'ek2', from: 'k2', to: 'u2', kind: 'then', label: 'queues', evidence: [{ file: RULES, line: 6, text: 'await queueEmail' }] },
  ],
});
const answer: Answer = {
  id: 'a1', question: 'What kinds?', selection: { nodes: ['u1'] }, concept: 'c', refs: [], moves: { focus: null, highlight: [] },
  added: ['k1', 'k2', 'ek1', 'ek2'], problems: [], fix: null, source: 'code', cost: 0, kindsOf: 'u1', split: { box: 'u1', into: ['k1', 'k2'] },
};
const meta = { id: 'm', question: map.question, createdAt: '', updatedAt: '', commit: null, makerSession: null, explainerSession: null, cost: 0 };
const ready = (): State => reducer(initialState('m'), { type: 'loaded', payload: { meta, map, report: check(map, APP), job: null, failure: null, answers: [answer] } });

describe('a box shown as its kinds', () => {
  it('gives way to its kinds while the answer is shown, and comes back when it is hidden', () => {
    let s = ready();
    const shown = visibleMap(s)!;
    expect(shown.nodes.map((n) => n.id)).not.toContain('u1');
    expect(shown.nodes.map((n) => n.id)).toEqual(expect.arrayContaining(['k1', 'k2']));
    expect(shown.edges.map((e) => e.id)).not.toContain('eu12'); // its own arrows go with it
    expect(splitsOf(s)).toEqual({ full: map, into: { u1: ['k1', 'k2'] } });

    s = reducer(s, { type: 'layer', answerId: 'a1', visible: false });
    expect(splitsOf(s)).toBeNull();
    expect(visibleMap(s)!.nodes.map((n) => n.id)).toEqual(first.nodes.map((n) => n.id));
  });

  it("stacks the kinds where the box was, moving only what was below it in its area", async () => {
    const s = ready();
    const before = await layoutMap(first);
    const after = await layoutMap(visibleMap(s)!, [], new Set(addedIds(s)), new Set(), splitsOf(s));
    expect(after.nodes.u1).toBeUndefined();
    expect(after.nodes.k1).toEqual(before.nodes.u1);
    expect(after.nodes.k2!.y).toBe(before.nodes.u1!.y + NODE_H + 64);
    const grew = NODE_H + 64;
    expect(after.nodes.u2!.y).toBe(before.nodes.u2!.y + grew); // below it in its area: moved down
    for (const id of ['s1', 's2', 's3', 's4', 'j1']) expect(after.nodes[id]).toEqual(before.nodes[id]); // elsewhere: where it was
    expect(after.areas.automations!.h).toBe(before.areas.automations!.h + grew);
  });
});
