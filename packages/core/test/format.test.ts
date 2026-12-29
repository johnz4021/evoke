// How a flow is saved: its shape, the references in it, and that files saved by earlier versions still open.
import { describe, expect, it } from 'vitest';
import { isSafeRelativePath, parseMap } from '../src/format';
import { FLOW, load } from './care';

const problems = (edit: (m: any) => void) => {
  const m = structuredClone(FLOW);
  edit(m);
  const r = parseMap(m);
  return r.ok ? [] : r.problems;
};

describe('parseMap', () => {
  it('gives the same flow back when it is saved and read again', () => {
    const map = load();
    expect(map.nodes.map((n) => n.branch ?? null)).toEqual([null, null, 'Goes back to the lists']);
    expect(load(JSON.parse(JSON.stringify(map)))).toEqual(map);
  });

  it('takes one with no screens: what they asked for isn\'t in the app yet', () => {
    expect(load({ ...FLOW, nodes: [], edges: undefined })).toMatchObject({ nodes: [], edges: [] });
  });

  it('says what is wrong with its shape, and where', () => {
    expect(problems((m) => { m.version = 2; m.nodes[0].evidence = []; m.edges[1].branch = 'x'.repeat(61); m.nodes[1].branch = '  '; })).toEqual([
      expect.stringMatching(/^version: /),
      'nodes.0.evidence: cite at least one line of code',
      'nodes.1.branch: a branch is named in words',
      expect.stringMatching(/^edges\.1\.branch: /),
    ]);
  });

  it('says which references are broken, and which ids are used twice', () => {
    expect(problems((m) => { m.nodes.push({ ...m.nodes[0], area: 'billing' }); m.edges[0].to = 'nowhere'; m.edges.push({ ...m.edges[1] }); })).toEqual([
      'screen id "patient" is used twice',
      'arrow id "patient-leads" is used twice',
      'screen "patient": unknown area "billing"',
      'arrow "patient-notes": there is no screen "nowhere"',
    ]);
  });
});

describe('a flow saved by an earlier version', () => {
  it('still opens, without what only a map of the code had', () => {
    const map = load({
      ...FLOW, view: 'timeline', since: 'HEAD', absences: [{ id: 'g', claim: 'none' }], tour: [{ id: 't', title: 'Start', text: 'Hi', focus: {} }], pages: [],
      nodes: FLOW.nodes.map((n, i) => ({ ...n, kind: ['step', 'action', 'choice'][i], symbol: 'src/ui/PatientPage.tsx#PatientPage', explain: { concept: 'Seen.', engineering: 'React' }, screen: { kind: 'wireframe', page: 'p' } })),
      edges: FLOW.edges.map((e) => ({ ...e, kind: 'then' })),
    });
    expect(Object.keys(map).sort()).toEqual(['areas', 'edges', 'nodes', 'question', 'version', 'view']);
    expect(map.nodes.map((n) => n.kind)).toEqual(['screen', 'action', 'choice']);
    expect(map.nodes[0]).toEqual({ ...FLOW.nodes[0], explain: { concept: 'Seen.' }, screen: undefined });
    expect(map.edges[0]).toEqual(FLOW.edges[0]);
  });
});

describe('isSafeRelativePath', () => {
  it('allows paths inside the project and rejects anything that could leave it', () => {
    expect(['src/a.ts', 'a.ts', '.github/workflows/ci.yml'].every(isSafeRelativePath)).toBe(true);
    expect(['/etc/passwd', '../x.ts', 'src/../../x', 'C:/x', 'src\\x.ts', 'src//x.ts', ''].some(isSafeRelativePath)).toBe(false);
  });
});
