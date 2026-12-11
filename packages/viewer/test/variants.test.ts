// The kinds a box stands for on the page: only the ones the checker confirmed are shown, folded on the box; its bubble
// lists them, or offers Show the kinds when the code thinks there are some and none are listed yet.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KindsCard, kindsLabel, kindsQuestion, shownVariants } from '../src/variants';
import type { CheckReport, CodeMap, Insides, PageAgent } from '../src/types';

const ev = (line: number) => [{ file: 'src/agents.ts', line, text: 'x' }];
const map = {
  version: 1, question: 'q', areas: [{ id: 'a', label: 'A' }], edges: [], absences: [], tour: [],
  nodes: [
    { id: 'ag', area: 'a', kind: 'step', name: 'Agents do the work', evidence: ev(1), variants: [{ name: 'Growth', when: 'Every morning', what: 'Finds people', evidence: ev(3) }, { name: 'Made up', evidence: ev(9) }, { name: 'Support', evidence: ev(4) }] },
    { id: 'tools', area: 'a', kind: 'step', name: 'Runs a tool', evidence: ev(1) },
    { id: 'plain', area: 'a', kind: 'step', name: 'Saves it', evidence: ev(1) },
  ],
} as unknown as CodeMap;
const report = { nodes: {}, edges: {}, absences: {}, variants: { ag: [{ name: 'Growth', status: 'confirmed', reasons: [] }, { name: 'Made up', status: 'unconfirmed', reasons: ['no'] }, { name: 'Support', status: 'confirmed', reasons: [] }] } } as unknown as CheckReport;
const insides = { open: {}, made: {}, making: {}, variants: { tools: { names: ['search', 'post', 'reply'], how: 'cases' } } } as unknown as Insides;
const page: PageAgent = { name: 'Claude', asks: 'page' } as PageAgent;
const card = (box: string, agent = page) => renderToStaticMarkup(createElement(KindsCard, { map, report, box, insides, agent }));

describe('kinds on a box', () => {
  it('shows only the kinds the checker confirmed, in the order the box lists them', () => {
    expect(shownVariants(map.nodes[0], report).map((v) => v.name)).toEqual(['Growth', 'Support']);
    expect(shownVariants(map.nodes[0], null)).toEqual([]); // nothing until the check is in
    expect(shownVariants(map.nodes[2], report)).toEqual([]);
    expect([kindsLabel(1), kindsLabel(6)]).toEqual(['1 kind', '6 kinds']);
  });

  it("lists a box's kinds in its bubble, with when, what and where each is", () => {
    const html = card('ag');
    expect(html).toContain('2 kinds');
    expect(html).toContain('<span class="variant-name">Growth</span><span class="variant-when">Every morning</span><span class="variant-what">Finds people</span>');
    expect(html).not.toContain('Made up');
  });

  it("leaves asking for kinds to the box's pill, or says to ask in the chat when the page can't", () => {
    expect(card('tools')).toBe(''); // the Kinds pill on the box does it
    expect(card('plain')).toBe('');
    expect(card('tools', { name: 'Codex', asks: 'chat' } as PageAgent)).toContain(`ask in the Codex chat: “${kindsQuestion('Runs a tool').replaceAll('"', '&quot;')}”`);
  });
});
