// A box can stand for several like things (agents, kinds of message, plans). Code suggests which boxes do and what the
// things are called; Claude lists them; the checker confirms each one, and one it can't is left off, never shown.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check } from '../src/check';
import { parseMap, type CodeMap } from '../src/format';
import { variantsOf } from '../src/inside';

const root = mkdtempSync(join(tmpdir(), 'illuminate-variants-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, text: string) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};

put('src/agents.ts', `export function agentDefs() {
  return [
    { id: 'growth', prompt: 'Find new people to talk to' },
    { id: 'support', prompt: 'Answer what people ask' },
    { id: 'ops', prompt: 'Keep the lights on' },
  ];
}
`);
put('src/tools.ts', `export function runTool(name: string) {
  switch (name) {
    case 'search':
      return 1;
    case 'post':
      return 2;
    case 'reply':
      return 3;
  }
  return 0;
}
`);
put('src/checks.ts', `export function checkAll(x: number) {
  checkName(x);
  checkSize(x);
  checkColour(x);
}
function checkName(x: number) {
  const a = x + 1;
  const b = a + 1;
  const c = b + 1;
  return c;
}
function checkSize(x: number) {
  const a = x + 2;
  const b = a + 2;
  const c = b + 2;
  return c;
}
function checkColour(x: number) {
  const a = x + 3;
  const b = a + 3;
  const c = b + 3;
  return c;
}
`);
put('src/page.ts', `export function render(p: { status: string }) {
  if (p.status === 'loading') return 'wait';
  if (p.status === 'ready') return 'go';
  if (p.status === 'error') return 'oops';
  return '';
}
`);

const box = (id: string, file: string, symbol: string, line: number, text: string, extra: Record<string, unknown> = {}) => ({
  id, area: 'a', name: id, symbol: `${file}#${symbol}`, evidence: [{ file, line, text }], ...extra,
});
const mapOf = (nodes: unknown[], extra: Record<string, unknown> = {}): CodeMap => {
  const r = parseMap({ version: 1, question: 'q', areas: [{ id: 'a', label: 'App' }], nodes, edges: [], absences: [], tour: [], ...extra });
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};
const BOXES = [
  box('agents', 'src/agents.ts', 'agentDefs', 1, 'export function agentDefs()'),
  box('tools', 'src/tools.ts', 'runTool', 1, 'export function runTool('),
  box('checks', 'src/checks.ts', 'checkAll', 1, 'export function checkAll('),
  box('page', 'src/page.ts', 'render', 1, 'export function render('),
];

describe('which boxes stand for several kinds', () => {
  it('finds a list of named entries, a switch on names, and sibling functions, with their names', () => {
    expect(variantsOf(mapOf(BOXES), root)).toEqual({
      agents: { names: ['growth', 'support', 'ops'], how: 'list' },
      tools: { names: ['search', 'post', 'reply'], how: 'cases' },
      checks: { names: ['checkName', 'checkSize', 'checkColour'], how: 'functions' },
    });
  });

  it('leaves out states a thing goes through, journeys, proposals, and boxes that already list their kinds', () => {
    expect(variantsOf(mapOf(BOXES), root).page).toBeUndefined(); // status: loading, ready, error are states, not kinds
    expect(variantsOf(mapOf(BOXES, { view: 'journey' }), root)).toEqual({});
    const listed = { ...BOXES[0]!, variants: [{ name: 'growth', evidence: [{ file: 'src/agents.ts', line: 3, text: "id: 'growth'" }] }] };
    const proposed = { ...BOXES[1]!, proposed: { kind: 'change' } };
    expect(Object.keys(variantsOf(mapOf([listed, proposed, BOXES[2]]), root))).toEqual(['checks']);
  });

  it('is the same every time', () => {
    expect(variantsOf(mapOf(BOXES), root)).toEqual(variantsOf(mapOf(BOXES), root));
  });
});

describe('kinds listed on a box', () => {
  const kinds = [
    { name: 'Growth', when: 'Every morning', what: 'Finds new people', evidence: [{ file: 'src/agents.ts', line: 3, text: "id: 'growth'" }] },
    { name: 'Support', evidence: [{ file: 'src/agents.ts', line: 4, text: "id: 'support'" }] },
    { name: 'Made up', evidence: [{ file: 'src/agents.ts', line: 5, text: "id: 'billing'" }] },
    { name: 'Gone', symbol: 'src/agents.ts#billingAgent', evidence: [{ file: 'src/agents.ts', line: 1, text: 'agentDefs' }] },
  ];

  it('checks each kind against the code, apart from the claims, so one that fails is simply left off', () => {
    const map = mapOf([{ ...BOXES[0]!, variants: kinds }]);
    const r = check(map, root);
    expect(r.variants!.agents!.map((v) => [v.name, v.status])).toEqual([['Growth', 'confirmed'], ['Support', 'confirmed'], ['Made up', 'unconfirmed'], ['Gone', 'unconfirmed']]);
    expect(r.variants!.agents![3]!.reasons).toEqual(['src/agents.ts#billingAgent: no such function in the code']);
    expect(r.summary).toMatchObject({ claims: 1, confirmed: 1, unconfirmed: 0 }); // the box is still one claim, and confirmed
    expect(check(mapOf(BOXES), root).variants).toEqual({});
  });

  it('keeps every path a kind cites inside the repo', () => {
    const bad = parseMap({ version: 1, question: 'q', areas: [{ id: 'a', label: 'App' }], nodes: [{ ...BOXES[0]!, variants: [{ name: 'x', evidence: [{ file: '../secret.ts', line: 1, text: 'x' }] }] }], edges: [], absences: [], tour: [] });
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.problems).toEqual([expect.stringContaining('kind "x": evidence file "../secret.ts" must be a path inside the repo')]);
  });
});
