// A box can list the several like things it stands for (its kinds): asked "what kinds…?", Claude lists them on the box,
// the checker keeps only the ones the code shows, and the map is saved with them. Code's guess of which boxes stand for
// several kinds goes to Claude as a hint, and to the page, which offers Show the kinds.
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CheckReport, CodeMap } from '@illuminate/core';
import { answerPrompt, makerPrompt } from '../src/prompts';
import { ANSWER_SCHEMA, validatorFor } from '../src/schemas';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { CARE_MAP, cleanup, copyCareApp, scriptedAgent, waitFor } from './helpers';

const RULES = 'src/automations/evaluate.ts';
const listed = () => ({
  concept: 'Rules are picked by what sets them off, and each does one thing.',
  refs: ['u1'],
  moves: { focus: 'u1' },
  variants: [{
    box: 'u1',
    variants: [
      { name: 'On conversion', when: 'A patient converts', what: 'Looks up the rules for it', evidence: [{ file: RULES, line: 5, text: "trigger: 'converted'" }] },
      { name: 'Welcome email', when: 'The rule says so', what: 'Queues the welcome email', evidence: [{ file: RULES, line: 6, text: "rule.action === 'welcome_email'" }] },
      { name: 'Made up', evidence: [{ file: RULES, line: 6, text: "rule.action === 'refund'" }] },
    ],
  }],
});
// Shown in its place: a box per kind, each on its own way, joined to what the rules box joins to.
const kindBox = (id: string, name: string, line: number, text: string) => ({ id, area: 'automations', kind: 'step', name, branch: name, explain: { concept: name }, evidence: [{ file: RULES, line, text }] });
const inPlace = (joined: boolean, [a, b] = joined ? ['k1', 'k2'] : ['k3', 'k4']) => () => ({
  concept: 'They are separate rules, so each takes the place of the box.',
  refs: ['u1'],
  add: {
    nodes: [kindBox(a!, 'Conversion rules', 5, "trigger: 'converted'"), kindBox(b!, 'Welcome email rule', 6, "rule.action === 'welcome_email'")],
    edges: joined
      ? [
          { id: 'ek1', from: 'j1', to: 'k1', kind: 'then', label: 'each night, checks', branch: 'Conversion rules', evidence: [{ file: 'src/jobs/nightly.ts', line: 10, text: 'await evaluateRules({ patientId: patient.id })' }] },
          { id: 'ek2', from: 'k2', to: 'u2', kind: 'then', label: 'queues', branch: 'Welcome email rule', evidence: [{ file: RULES, line: 6, text: 'await queueEmail(patientId, rule.template)' }] },
        ]
      : [{ id: 'ek3', from: 'u1', to: a!, kind: 'then', label: 'picks', evidence: [{ file: RULES, line: 5, text: "trigger: 'converted'" }] }],
  },
  split: { box: 'u1', into: [a!, b!] },
});
const agent = scriptedAgent([
  () => CARE_MAP,
  listed,
  () => ({ concept: 'None of them check out.', variants: [{ box: 'u1', variants: [{ name: 'Nope', evidence: [{ file: RULES, line: 1, text: 'nothing like this' }] }] }] }),
  inPlace(true),
  inPlace(false),
]);

let server: IlluminateServer;
let ws: WebSocket;
const events: ServerEvent[] = [];
const api = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(`${server.url}${path}`, { method, headers: { 'x-illuminate-token': server.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const answers = () => events.filter((e): e is Extract<ServerEvent, { type: 'answer' }> => e.type === 'answer');

beforeAll(async () => {
  const root = copyCareApp();
  server = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer') });
  ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?t=${server.token}`);
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  await new Promise((r) => ws.once('open', r));
});
afterAll(async () => {
  ws.close();
  await server.close();
  cleanup();
});

describe('kinds listed on a box', () => {
  let mapId = '';

  it('lists the kinds an answer gives on the box, keeping only the ones the code shows, and saves them', async () => {
    mapId = (await api('POST', '/api/maps', { question: 'What happens when a patient converts?' })).body.id;
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.status === 'done'));
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'What kinds of rules are there?', selection: { nodes: ['u1'] } });
    const a = (await waitFor(() => answers()[0])).answer;
    expect(a.variants).toEqual(['u1']);
    expect(a.problems).toEqual([expect.stringContaining('"Made up" wasn\'t listed on "Check the rules"')]);
    expect(a.offer).toBeNull(); // the list is the answer's drawing: no map of its own suggested beside it

    const got = await api('GET', `/api/maps/${mapId}`);
    const box = got.body.map.nodes.find((n: { id: string }) => n.id === 'u1');
    expect(box.variants.map((v: { name: string }) => v.name)).toEqual(['On conversion', 'Welcome email']);
    expect(got.body.report.variants.u1.map((v: { status: string }) => v.status)).toEqual(['confirmed', 'confirmed']);
    expect(got.body.report.summary.unconfirmed).toBe(0); // kinds aren't claims
    expect(events).toContainEqual(expect.objectContaining({ type: 'map', mapId })); // open pages redraw with it
  });

  it("keeps the box's list when none of the new kinds check out", async () => {
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'And which rules exist?', selection: { nodes: ['u1'] } });
    const a = (await waitFor(() => answers()[1])).answer;
    expect(a.variants).toBeUndefined();
    expect(a.problems).toEqual([expect.stringContaining('"Nope" wasn\'t listed')]);
    const box = (await api('GET', `/api/maps/${mapId}`)).body.map.nodes.find((n: { id: string }) => n.id === 'u1');
    expect(box.variants).toHaveLength(2);
  });

  it("shows a box's kinds in its place when it was asked for with the Kinds pill, and each kind is joined to the map", async () => {
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'What kinds?', selection: { nodes: ['u1'] }, expand: 'kinds' });
    const a = (await waitFor(() => answers()[2])).answer;
    expect(a).toMatchObject({ kindsOf: 'u1', split: { box: 'u1', into: ['k1', 'k2'] }, added: expect.arrayContaining(['k1', 'k2', 'ek1', 'ek2']) });
    const p = agent.calls.at(-1)!.prompt;
    expect(p).toContain('## They pressed Kinds on "Check the rules" (u1)');
    expect(p).toContain('never more than 8 (one per kind)');
    expect((await api('GET', `/api/maps/${mapId}`)).body.map.nodes.map((n: { id: string }) => n.id)).toEqual(expect.arrayContaining(['u1', 'k1', 'k2'])); // the box stays in the map; only drawing gives way
  });

  it('draws kinds joined only to the box they would replace beside it instead', async () => {
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'What kinds?', selection: { nodes: ['u1'] }, expand: 'kinds' });
    const a = (await waitFor(() => answers()[3])).answer;
    expect(a.split).toBeUndefined();
    expect(a.problems).toContainEqual(expect.stringContaining('Not drawn in place of "Check the rules": each kind needs an arrow to the rest of the map'));
  });

  it('tells the page which boxes look like they stand for several kinds', async () => {
    const insides = (await api('GET', `/api/maps/${mapId}`)).body.insides;
    expect(insides.variants).toEqual({}); // nothing in the small care app picks between three or more like things
  });
});

describe('what Claude is told', () => {
  const map = { version: 1, question: 'q', areas: [{ id: 'a', label: 'A' }], nodes: [{ id: 'ag', area: 'a', kind: 'step', name: 'Agents do the work', evidence: [] }], edges: [], absences: [], tour: [] } as unknown as CodeMap;
  const report = { nodes: {}, edges: {}, absences: {} } as unknown as CheckReport;

  it('lists like things a person would tell apart on the box, in maps and in what an answer draws', () => {
    expect(makerPrompt('How do the agents work?', '')).toContain('list them on it in `variants`');
    const p = answerPrompt(map, report, [], 'What agents are there?', '', []);
    expect(p).toContain('- `variants`: when they ask what kinds, types or which of something there are');
    expect(p.slice(p.indexOf('## Drawing on this map'))).toContain('list them on it in `variants`');
  });

  it("passes code's guess for the selected box as something to look at, not a fact", () => {
    const p = answerPrompt(map, report, [], 'What agents are there?', '', [], [], false, { ag: { names: ['growth', 'support', 'ops'], how: 'list' } });
    expect(p).toContain('"Agents do the work" (ag): its code picks between `growth`, `support`, `ops` (a list with an entry for each)');
    expect(p).toContain('This is a guess from the shape of the code');
    expect(answerPrompt(map, report, [], 'What agents are there?', '', [], [], true, { ag: { names: ['a', 'b', 'c'], how: 'list' } })).not.toContain('Kinds the code found');
  });

  it('lets an answer and a map carry kinds', () => {
    expect(validatorFor(ANSWER_SCHEMA)!.safeParse(listed()).success).toBe(true);
    expect(validatorFor(ANSWER_SCHEMA)!.safeParse({ concept: 'x', variants: [{ box: 'u1', variants: [{ name: 'no citation' }] }] }).success).toBe(false);
  });
});
