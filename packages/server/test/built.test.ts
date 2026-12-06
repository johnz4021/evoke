// A map of a plan becomes a map of the change once a question on it builds some of the plan: the agent that built it
// updates the map to the code as it is now, and the checker marks what is new, changed or gone since the commit the
// code was at before the question. What isn't built yet stays proposed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { check, parseMap, type CodeMap } from '@illuminate/core';
import { updateToBuilt } from '../src/built';
import { builtPrompt } from '../src/prompts';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { CARE_MAP, cleanup, copyCareApp, scriptedAgent, waitFor } from './helpers';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();

const AREA = CARE_MAP.nodes.find((n: any) => n.id === 'u1').area;
const LISTENER_FILE = 'src/automations/listeners.ts';
const LISTENER_BOX = { id: 'pl', area: AREA, name: 'Listen for conversions', symbol: `${LISTENER_FILE}#onConverted`, proposed: { kind: 'add', note: 'Run the rules right away.' } };
const LISTENER_ARROWS = [
  { id: 'p1', from: 's4', to: 'pl', kind: 'then', label: 'is heard by', proposed: { kind: 'add' } }, // a `then` arrow can't be seen built
  { id: 'p2', from: 'pl', to: 'u1', kind: 'calls', label: 'runs the rules', proposed: { kind: 'add' } },
];
const PLAN = { ...structuredClone(CARE_MAP), nodes: [...CARE_MAP.nodes, LISTENER_BOX], edges: [...CARE_MAP.edges, ...LISTENER_ARROWS] };
/** What building the plan writes. */
const build = (root: string) =>
  writeFileSync(join(root, LISTENER_FILE), "import { evaluateRules } from './evaluate';\nexport function onConverted({ patientId }: { patientId: string }) {\n  return evaluateRules({ patientId });\n}\n");
/** What the agent sends back: the built box and arrow, no longer proposed, citing the code it wrote. */
const UPDATE = {
  nodes: [{ ...LISTENER_BOX, proposed: undefined, evidence: [{ file: LISTENER_FILE, line: 2, text: 'export function onConverted' }] }],
  edges: [{ ...LISTENER_ARROWS[1], proposed: undefined, evidence: [{ file: LISTENER_FILE, line: 3, text: 'evaluateRules(' }] }],
};

/** The care app committed, so there is a commit to compare with. */
function committedApp(): { root: string; first: string } {
  const root = copyCareApp();
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'the care app');
  return { root, first: git(root, 'rev-parse', 'HEAD') };
}
const plan = (): CodeMap => {
  const r = parseMap(PLAN);
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};

let server: IlluminateServer | null = null;
let ws: WebSocket | null = null;
afterEach(async () => {
  ws?.close();
  await server?.close();
  server = ws = null;
  cleanup();
});

const httpOf = (s: IlluminateServer) => async (method: string, path: string, body?: unknown) =>
  (await (await fetch(`${s.url}${path}`, { method, headers: { 'x-illuminate-token': s.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()) as any;

/** A server on the committed app with a scripted agent, listening to its events, with the plan map made. */
async function planServer(root: string, agent: any, more: Record<string, unknown> = {}) {
  server = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer'), recheckEvery: 60_000, ...more });
  const s = server;
  const events: ServerEvent[] = [];
  ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?t=${s.token}`);
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  await new Promise((r) => ws!.once('open', r));
  const api = httpOf(s);
  const { id } = await api('POST', '/api/maps', { question: 'How would we run the rules right away?' });
  await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.status === 'done'));
  return { api, events, id: id as string };
}

describe('updating a map to what was built', () => {
  it('drops the built proposals, cites the new code, and compares with the commit from before', async () => {
    const { root, first } = committedApp();
    const map = plan();
    build(root);
    const agent = scriptedAgent([() => UPDATE]);
    const u = await updateToBuilt({ root, map, written: [LISTENER_FILE], since: first, agent, session: 'session-answer' });
    expect(u).not.toBeNull();
    expect(u!.map.since).toBe(first);
    expect(u!.report.nodes.pl).toMatchObject({ status: 'confirmed', change: { kind: 'added' } });
    expect(u!.report.nodes.pl!.proposal).toBeUndefined();
    expect(u!.report.edges.p2).toMatchObject({ status: 'confirmed', change: { kind: 'added' } });
    expect(u!.report.edges.p1).toMatchObject({ status: 'proposed', proposal: { kind: 'add', state: 'pending' } }); // not built: stays a proposal
    expect(u!.report.nodes.s4!.change).toBeUndefined(); // unchanged steps stay unmarked
    expect(u!.report.summary.unconfirmed).toBe(0);

    const req = agent.calls[0]!;
    expect(req.resume).toBe('session-answer'); // the session that built it, which knows what it did
    // Every proposal, with what the program sees only as a hint: an arrow between steps can't be seen built at all.
    expect(req.prompt).toContain('- box pl (proposed to be added; the code looks like it has it)');
    expect(req.prompt).toContain('- arrow p2 (proposed to be added; the code looks like it has it)');
    expect(req.prompt).toContain("- arrow p1 (proposed to be added; the program can't see it built: the code facts can't show");
    expect(req.prompt).toContain(`Files written while you worked: ${LISTENER_FILE}.`);
    expect(req.prompt).toContain('You know what you built');
    expect(req.prompt).toContain(`commit ${first.slice(0, 12)}`);
    expect(req.prompt).toContain('`"removed": true`');
    expect(req.prompt).toContain('`nameBefore`');
    expect(req.prompt).not.toContain('Set `"since"`'); // the program sets it
  });

  it('sends back what does not check out, and keeps the map as it was if nothing can be used', async () => {
    const { root, first } = committedApp();
    const map = plan();
    build(root);
    const wrongLine = { nodes: [{ ...UPDATE.nodes[0], evidence: [{ file: LISTENER_FILE, line: 2, text: 'export function nope' }] }] };
    const fixed = scriptedAgent([() => wrongLine, () => UPDATE]);
    const u = await updateToBuilt({ root, map, written: [LISTENER_FILE], since: first, agent: fixed, session: null });
    expect(fixed.calls).toHaveLength(2);
    expect(fixed.calls[1]!.prompt).toContain('- box pl:');
    expect(u!.report.nodes.pl).toMatchObject({ status: 'confirmed', change: { kind: 'added' } });

    const unreadable = scriptedAgent([() => ({ nodes: 'no' }), () => ({ nodes: 'no' }), () => ({ nodes: 'no' })]);
    expect(await updateToBuilt({ root, map, written: [LISTENER_FILE], since: first, agent: unreadable, session: null })).toBeNull();
  });
});

describe('the update keeps the kind of map', () => {
  const report = () => check(plan(), copyCareApp());
  it('a journey stays what a person sees, with branches', () => {
    const p = builtPrompt({ ...plan(), view: 'journey' }, report(), [], 'a'.repeat(40));
    expect(p).toContain('## This map is a journey');
    expect(p).toContain('`kind` is `screen`, `action` or `choice`');
    expect(p).toContain('`branch`');
    expect(p).not.toContain('## This map is a timeline');
  });
  it('a timeline keeps a lane per party', () => {
    const p = builtPrompt({ ...plan(), view: 'timeline' }, report(), [], 'a'.repeat(40));
    expect(p).toContain('## This map is a timeline');
    expect(p).toContain('goes in the area of the party that does it');
    expect(p).not.toContain('## This map is a journey');
  });
  it('a flow map gets neither', () => {
    expect(builtPrompt(plan(), report(), [], 'a'.repeat(40))).not.toContain('## This map is a');
  });
});

describe('asking on the map for a change, where the agent can edit', () => {
  it('acknowledges, makes the change, reports it in the same turn, then updates the map', async () => {
    const { root, first } = committedApp();
    const agent = scriptedAgent([
      () => PLAN,
      () => ({ concept: 'On it: a listener that runs the rules right away.', refs: ['pl'], changesCode: true }),
      () => { build(root); return { concept: 'Added a listener that runs the rules as soon as a patient converts.', notes: [{ file: LISTENER_FILE, line: 2, text: 'export function onConverted', note: 'The new listener.' }] }; },
      () => UPDATE,
    ]);
    const { api, events, id } = await planServer(root, agent, { agentEdits: true });
    await api('POST', `/api/maps/${id}/ask`, { question: 'ok lets do that', selection: {} });
    const done = await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));

    // In order: the acknowledgement, the change being made, its report, the map updated, then the job ends.
    const at = (f: (e: ServerEvent) => boolean) => events.findIndex(f);
    const ack = at((e) => e.type === 'answer');
    const making = at((e) => e.type === 'building' && !!e.building.acknowledged && !e.building.updating);
    const report = at((e) => e.type === 'answerUpdate');
    const updated = at((e) => e.type === 'map' && e.map.since === first);
    expect([ack, making, report, updated].every((i) => i >= 0)).toBe(true);
    expect(ack).toBeLessThan(making);
    expect(making).toBeLessThan(report);
    expect(report).toBeLessThan(updated);
    expect(updated).toBeLessThan(events.indexOf(done));

    expect(agent.calls[1]!.prompt).toContain('`changesCode`');
    expect(agent.calls[1]!.prompt).not.toContain('You can\'t edit');
    expect(agent.calls[2]!.prompt).toContain('Now make the change they asked for on the map ("ok lets do that")');
    expect(agent.calls[2]!.prompt).toContain('On it: a listener that runs the rules right away.');
    expect(agent.calls[2]!.resume).toBe('session-2'); // the session that acknowledged it
    expect(agent.calls[3]!.resume).toBe('session-3'); // the session that made it updates the map

    const saved = await api('GET', `/api/maps/${id}`);
    expect(saved.answers).toHaveLength(1); // one turn: the acknowledgement, and the report on it
    expect(saved.answers[0]).toMatchObject({ concept: 'On it: a listener that runs the rules right away.', changesCode: true, changed: { concept: expect.stringContaining('Added a listener'), notes: [{ line: 2 }] } });
    expect(saved.map.since).toBe(first);
    expect(saved.report.nodes.pl).toMatchObject({ status: 'confirmed', change: { kind: 'added' } });
    const code = await api('GET', `/api/maps/${id}/answers/${saved.answers[0].id}/code?of=changed`);
    expect(code.blocks[0]).toMatchObject({ name: 'onConverted', cited: [2] });
  });

  it('says so in the same turn when the change isn\'t finished, and ends the job', async () => {
    const { root } = committedApp();
    const agent = scriptedAgent([
      () => PLAN,
      () => ({ concept: 'On it.', refs: [], changesCode: true }),
      () => { throw new Error('the tests fail'); },
    ]);
    const { api, events, id } = await planServer(root, agent, { agentEdits: true });
    await api('POST', `/api/maps/${id}/ask`, { question: 'build it', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    const saved = await api('GET', `/api/maps/${id}`);
    expect(saved.answers[0].changed).toMatchObject({ failed: true, concept: expect.stringContaining('the tests fail') });
    expect(agent.calls).toHaveLength(3); // nothing was written, so no update
  });

  it('is a proposed fix, not a change, where the agent can\'t edit (the CLI)', async () => {
    const { root } = committedApp();
    const agent = scriptedAgent([() => PLAN, () => ({ concept: 'On it.', refs: [], changesCode: true })]);
    const { api, events, id } = await planServer(root, agent);
    await api('POST', `/api/maps/${id}/ask`, { question: 'build it', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    expect(agent.calls[1]!.prompt).toContain('You can\'t edit');
    expect(agent.calls[1]!.prompt).not.toContain('`changesCode`');
    expect(agent.calls).toHaveLength(2);
    expect((await api('GET', `/api/maps/${id}`)).answers[0].changesCode).toBeUndefined();
  });
});

describe('a question on the map that writes code inside its answer', () => {
  it('shows the answer, then updates the map to a map of the change before the job ends', async () => {
    const { root, first } = committedApp();
    const agent = scriptedAgent([
      () => PLAN,
      () => { build(root); return { concept: 'Added the listener.', refs: ['pl'] }; }, // Claude builds it before answering
      () => UPDATE,
    ]);
    const { api, events, id } = await planServer(root, agent);
    await api('POST', `/api/maps/${id}/ask`, { question: 'Build it', selection: {} });
    const done = await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    const answered = events.findIndex((e) => e.type === 'answer');
    const updated = events.findIndex((e) => e.type === 'map' && e.map.since === first);
    expect(answered).toBeGreaterThanOrEqual(0);
    expect(updated).toBeGreaterThan(answered); // the reply first, then the map catches up
    expect(updated).toBeLessThan(events.indexOf(done)); // before the job ends, so the agent gets it in the same turn
    expect(agent.calls[2]!.resume).toBe('session-2');
    expect(events.filter((e) => e.type === 'progress').map((e) => (e as { text: string }).text)).toEqual(
      expect.arrayContaining(['Updating the map to the code you changed', expect.stringMatching(/^Updated: \d+ of \d+ claims confirmed$/)]),
    );

    // The page heard which files were written, then that the map was being updated, before the job ended.
    const building = events.filter((e): e is Extract<ServerEvent, { type: 'building' }> => e.type === 'building');
    expect(building.map((e) => e.building)).toEqual([{ files: [LISTENER_FILE] }, { files: [LISTENER_FILE], updating: true }]);
    expect(events.indexOf(building[1]!)).toBeLessThan(events.indexOf(done));

    const saved = await api('GET', `/api/maps/${id}`);
    expect(saved.job).toBeNull();
    expect(saved.map.since).toBe(first);
    expect(saved.report.nodes.pl).toMatchObject({ status: 'confirmed', change: { kind: 'added' } });
    expect(saved.report.summary.proposals).toEqual({ pending: 1, done: 0 });
  });

  it('leaves the map alone when no code was written', async () => {
    const { root } = committedApp();
    const agent = scriptedAgent([() => PLAN, () => ({ concept: 'It would add a listener.', refs: ['pl'] })]);
    const { api, events, id } = await planServer(root, agent);
    await api('POST', `/api/maps/${id}/ask`, { question: 'What would change?', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    expect(agent.calls).toHaveLength(2); // no update request
    expect((await api('GET', `/api/maps/${id}`)).map.since).toBeUndefined();
  });
});

describe('what the agent is writing', () => {
  it('is the files written, made or deleted since the question was asked, by name and size only', async () => {
    const { treeState, writtenBetween } = await import('../src/git');
    const { root } = committedApp();
    writeFileSync(join(root, 'NOTES.md'), 'there before the question\n');
    const skip = (f: string) => f.endsWith('.env');
    const before = treeState(root, skip)!;
    expect(writtenBetween(before, treeState(root, skip)!)).toEqual([]); // nothing written yet; work already there doesn't count
    build(root);
    writeFileSync(join(root, '.env'), 'SECRET=1\n'); // never listed
    mkdirSync(join(root, '.illuminate'), { recursive: true });
    writeFileSync(join(root, '.illuminate/x.json'), '{}'); // illuminate's own folder isn't the agent's work
    rmSync(join(root, 'src/jobs/nightly.ts'));
    expect(writtenBetween(before, treeState(root, skip)!)).toEqual([LISTENER_FILE, 'src/jobs/nightly.ts']);
    expect(treeState(copyCareApp(), skip)).toBeNull(); // not a git repo: nothing to compare
  });
});

describe('while a question is worked on', () => {
  it('tells the page which files the agent has written, as it writes them', async () => {
    const { root } = committedApp();
    const events: ServerEvent[] = [];
    const agent = scriptedAgent([() => PLAN]);
    let release: () => void = () => {};
    const asked = new Promise<void>((r) => { release = r; });
    const wrapped = (async (req: any) => {
      if (agent.calls.length === 0) return agent(req);
      build(root); // writes the file, then keeps working until the page has heard
      await waitFor(() => events.find((e) => e.type === 'building'));
      release();
      return { output: { concept: 'Building it.', refs: [] }, sessionId: 'x', cost: 0 };
    }) as any;
    server = await startServer({ root, port: 0, agent: wrapped, viewerDir: join(root, 'no-viewer'), recheckEvery: 20 });
    const s = server;
    ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?t=${s.token}`);
    ws.on('message', (d) => events.push(JSON.parse(String(d))));
    await new Promise((r) => ws!.once('open', r));
    const call = async (method: string, path: string, body?: unknown) =>
      (await (await fetch(`${s.url}${path}`, { method, headers: { 'x-illuminate-token': s.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()) as any;
    const { id } = await call('POST', '/api/maps', { question: 'How would we run the rules right away?' });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.status === 'done'));
    await call('POST', `/api/maps/${id}/ask`, { question: 'Build it', selection: {} });
    await asked;
    expect(events.find((e) => e.type === 'building')).toMatchObject({ mapId: id, building: { files: [LISTENER_FILE] } });
  });
});
