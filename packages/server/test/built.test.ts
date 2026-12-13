// A map of a plan becomes a map of the change once a question on it builds some of the plan: the agent that built it
// updates the map to the code as it is now, and the checker marks what is new, changed or gone since the commit the
// code was at before the question. What isn't built yet stays proposed.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { check, parseMap, type CodeMap } from '@illuminate/core';
import { familyOf, updateToBuilt, type UpdateResult } from '../src/built';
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
/** An update that built something (the map of the change), or null. */
const madeOf = (u: UpdateResult | null) => {
  if (u && 'nothingBuilt' in u) throw new Error('the agent said it built nothing');
  return u;
};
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
    const u = madeOf(await updateToBuilt({ root, map, written: [LISTENER_FILE], since: first, agent, session: 'session-answer' }));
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
    const u = madeOf(await updateToBuilt({ root, map, written: [LISTENER_FILE], since: first, agent: fixed, session: null }));
    expect(fixed.calls).toHaveLength(2);
    expect(fixed.calls[1]!.prompt).toContain('- box pl:');
    expect(u!.report.nodes.pl).toMatchObject({ status: 'confirmed', change: { kind: 'added' } });

    const unreadable = scriptedAgent([() => ({ nodes: 'no' }), () => ({ nodes: 'no' }), () => ({ nodes: 'no' })]);
    expect(await updateToBuilt({ root, map, written: [LISTENER_FILE], since: first, agent: unreadable, session: null })).toBeNull();
  });

  it('leaves the map a plan when the agent says it built nothing on it', async () => {
    const { root, first } = committedApp();
    const agent = scriptedAgent([() => ({})]);
    const u = await updateToBuilt({ root, map: plan(), written: ['NOTES.md'], since: first, agent, session: null });
    expect(u).toMatchObject({ nothingBuilt: true });
    expect(agent.calls).toHaveLength(1); // an empty reply is an answer, not something to repair
    expect(agent.calls[0]!.prompt).toContain('return no changes at all');
    expect(agent.calls[0]!.prompt).toContain('This map planned a change');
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
      expect.arrayContaining(['Checking if the change affects this map', expect.stringMatching(/^Updated: \d+ of \d+ claims confirmed$/)]),
    );

    // The page heard which files were written, then that the map was being updated, before the job ended.
    const building = events.filter((e): e is Extract<ServerEvent, { type: 'building' }> => e.type === 'building');
    // A new file that no box cites, so no box was being changed.
    expect(building.map((e) => e.building)).toEqual([{ files: [LISTENER_FILE], boxes: [] }, { files: [LISTENER_FILE], boxes: [], updating: true }]);
    expect(events.indexOf(building[1]!)).toBeLessThan(events.indexOf(done));

    const saved = await api('GET', `/api/maps/${id}`);
    expect(saved.job).toBeNull();
    expect(saved.map.since).toBe(first);
    expect(saved.answers[0].built).toBe(true); // the page's switch follows it: Before / After, what was done last
    expect(events.some((e) => e.type === 'answerUpdate' && e.answer.built)).toBe(true);
    expect(saved.report.nodes.pl).toMatchObject({ status: 'confirmed', change: { kind: 'added' } });
    expect(saved.report.summary.proposals).toEqual({ pending: 1, done: 0 });
  });

  it('keeps a plan a plan when files were written but the agent built nothing on it', async () => {
    const { root } = committedApp();
    const agent = scriptedAgent([
      () => PLAN,
      () => { writeFileSync(join(root, 'NOTES.md'), 'the person typing\n'); return { concept: 'It would add a listener.', refs: ['pl'] }; },
      () => ({}),
    ]);
    const { api, events, id } = await planServer(root, agent);
    await api('POST', `/api/maps/${id}/ask`, { question: 'What would change?', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    expect(agent.calls).toHaveLength(3); // asked, and said it built nothing
    expect(events.filter((e) => e.type === 'progress').map((e) => (e as { text: string }).text)).toContain('The change doesn\'t affect this map, so it stays as it was');
    const saved = await api('GET', `/api/maps/${id}`);
    expect(saved.map.since).toBeUndefined();
    expect(saved.report.summary.proposals.pending).toBeGreaterThan(0);
    expect(saved.answers[0].built).toBeUndefined();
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
    // What editors write on their own isn't anyone's work: SpecStory saving the chat turned a plan into a change map.
    for (const f of ['.specstory/history/chat.md', '.vscode/settings.json', 'packages/web/.idea/workspace.xml', '.DS_Store', 'src/.DS_Store', '.aider.chat.history.md', '.claude/settings.local.json']) {
      mkdirSync(join(root, f, '..'), { recursive: true });
      writeFileSync(join(root, f), 'x');
    }
    mkdirSync(join(root, '.claude/skills/x'), { recursive: true });
    writeFileSync(join(root, '.claude/skills/x/SKILL.md'), 'a skill the agent wrote is work');
    expect(writtenBetween(before, treeState(root, skip)!)).toEqual(['.claude/skills/x/SKILL.md', LISTENER_FILE, 'src/jobs/nightly.ts']);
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

describe('related maps', () => {
  const meta = (id: string, parent?: string) => ({ id, question: id, createdAt: '', updatedAt: '', commit: null, makerSession: null, explainerSession: null, cost: 0, ...(parent ? { parent: { mapId: parent, question: parent } } : {}) });
  it('are every map linked through what grew from what, either way', () => {
    const maps = [meta('plan'), meta('journey', 'plan'), meta('inside', 'journey'), meta('sibling', 'plan'), meta('other')];
    expect(familyOf('journey', maps)).toEqual(['inside', 'plan', 'sibling']);
    expect(familyOf('other', maps)).toEqual([]);
  });

  it('catch up after a build that changed code they show, each as its own job once the map asked on is free; unrelated maps don\'t', async () => {
    const { root, first } = committedApp();
    const agent = scriptedAgent([
      () => PLAN, // the plan
      () => PLAN, // another plan of the same thing, not related
      () => structuredClone(CARE_MAP), // a map made from the plan
      () => { build(root); return { concept: 'Added the listener.', refs: [] }; }, // asked on the map made from it
      () => UPDATE, // the related plan, updated to what was built
    ]);
    const { api, events, id: planId } = await planServer(root, agent);
    const made = async (question: string) => {
      const { id } = await api('POST', '/api/maps', { question });
      await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.status === 'done' && e.mapId === id));
      return id as string;
    };
    const otherId = await made('Another plan for the rules');
    const childId = await made('What happens when a patient converts?');
    const file = join(root, '.illuminate/maps', `${childId}.json`);
    const child = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...child, meta: { ...child.meta, parent: { mapId: planId, question: 'How would we run the rules right away?' } } }));

    await api('POST', `/api/maps/${childId}/ask`, { question: 'Build the listener', selection: {} });
    const childDone = await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done' && e.mapId === childId));
    const planDone = await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done' && e.mapId === planId));
    const planStarted = events.find((e) => e.type === 'job' && e.status === 'started' && e.mapId === planId && e.job === 'ask')!;
    expect(events.indexOf(planStarted)).toBeGreaterThan(events.indexOf(childDone)); // the map asked on is free first
    expect(events.indexOf(planDone)).toBeGreaterThan(events.indexOf(planStarted));
    expect(agent.calls).toHaveLength(5); // the unrelated plan wasn't asked about, nor the child (it shows none of it)
    expect(agent.calls[4]!.prompt).toContain('This is a related map');
    expect(agent.calls[4]!.resume).toBe('session-4'); // the session that built it

    const plan = await api('GET', `/api/maps/${planId}`);
    expect(plan.map.since).toBe(first);
    expect(plan.meta.builtFrom).toMatchObject({ mapId: childId, afterAnswers: 0 });
    expect(plan.report.nodes.pl).toMatchObject({ status: 'confirmed', change: { kind: 'added' } });
    expect(events.some((e) => e.type === 'map' && e.mapId === planId && e.map.since === first)).toBe(true); // its open pages hear
    expect(events.filter((e) => e.type === 'progress' && e.mapId === planId).map((e) => (e as { text: string }).text)).toContain('Checking if the change made on "What happens when a patient converts?" affects this map');
    expect(events.some((e) => e.type === 'building' && e.mapId === planId && e.building.updating)).toBe(true); // its page says it is updating
    const other = await api('GET', `/api/maps/${otherId}`);
    expect(other.map.since).toBeUndefined();
    expect((await api('GET', `/api/maps/${childId}`)).map.since).toBeUndefined(); // it shows none of what was written
  });
});

describe('a build on a map without a plan', () => {
  const SEND = 'src/email/send.ts';
  /** Sending now retries: a change to code the care map shows (its "Send welcome email" box). */
  const retry = (root: string) => writeFileSync(join(root, SEND), 'export async function sendEmail(patientId: string, template: string): Promise<void> {\n  for (let i = 0; i < 3; i++) if (await attempt(patientId, template)) return;\n}\nasync function attempt(_p: string, _t: string) { return true; }\n');
  const u3 = () => structuredClone(CARE_MAP.nodes.find((n: any) => n.id === 'u3'));

  it('updates the map it was asked on when the change is to code it shows', async () => {
    const { root, first } = committedApp();
    const agent = scriptedAgent([
      () => structuredClone(CARE_MAP),
      () => { retry(root); return { concept: 'Sending now retries.', refs: ['u3'] }; },
      () => ({ nodes: [{ ...u3(), before: 'Sends once', after: 'Tries up to three times' }] }),
    ]);
    const { api, events, id } = await planServer(root, agent);
    await api('POST', `/api/maps/${id}/ask`, { question: 'Make sending retry', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    expect(agent.calls).toHaveLength(3);
    expect(agent.calls[2]!.prompt).toContain('You changed code this map shows.');
    expect(agent.calls[2]!.prompt).not.toContain('planned a change');
    const saved = await api('GET', `/api/maps/${id}`);
    expect(saved.map.since).toBe(first);
    expect(saved.answers[0].built).toBe(true);
    expect(saved.report.nodes.u3).toMatchObject({ status: 'confirmed', change: { kind: 'changed' } });
  });

  it('marks only the boxes whose own code it changed while it works', async () => {
    const { root } = committedApp();
    const agent = scriptedAgent([
      () => structuredClone(CARE_MAP),
      () => { retry(root); return { concept: 'Sending now retries.', refs: ['u3'] }; },
      () => ({}),
    ]);
    const { api, events, id } = await planServer(root, agent, { agentEdits: true });
    await api('POST', `/api/maps/${id}/ask`, { question: 'Make sending retry', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    const building = events.filter((e): e is Extract<ServerEvent, { type: 'building' }> => e.type === 'building');
    expect(building[0]!.building).toEqual({ files: [SEND], boxes: ['u3'] });
  });

  it('leaves the map as it is when the agent says the change doesn\'t matter to it', async () => {
    const { root } = committedApp();
    const agent = scriptedAgent([() => structuredClone(CARE_MAP), () => { retry(root); return { concept: 'Tidied sending.', refs: [] }; }, () => ({})]);
    const { api, events, id } = await planServer(root, agent);
    await api('POST', `/api/maps/${id}/ask`, { question: 'Tidy up sending', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    expect(agent.calls).toHaveLength(3);
    expect(events.filter((e) => e.type === 'progress').map((e) => (e as { text: string }).text)).toContain('The change doesn\'t affect this map, so it stays as it was');
    const saved = await api('GET', `/api/maps/${id}`);
    expect(saved.map.since).toBeUndefined();
    expect(saved.answers[0].built).toBeUndefined();
  });

  it('asks nothing when what was written is code the map doesn\'t show', async () => {
    const { root } = committedApp();
    const agent = scriptedAgent([() => structuredClone(CARE_MAP), () => { writeFileSync(join(root, 'NOTES.md'), 'notes\n'); return { concept: 'Wrote notes.', refs: [] }; }]);
    const { api, events, id } = await planServer(root, agent);
    await api('POST', `/api/maps/${id}/ask`, { question: 'Write some notes', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    expect(agent.calls).toHaveLength(2); // no update request
    expect((await api('GET', `/api/maps/${id}`)).map.since).toBeUndefined();
  });
});
