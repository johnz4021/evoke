// The app's own screens on a journey's boxes: asked once for each project, the map shown first, each picture put on its
// box as it's taken, and wireframes for what has none. The app, the browser and Claude are stand-ins.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Agent, AgentRequest } from '../src/agent';
import { mayRun, rememberMayRun } from '../src/app-consent';
import type { ScreenPlan } from '../src/app-plan';
import type { ScreenResult } from '../src/app-shots';
import { createChannel } from '../src/channel';
import type { RealScreensOptions } from '../src/real-screens';
import { APP_PLAN_SCHEMA, MAP_SCHEMA, SKETCHES_SCHEMA } from '../src/schemas';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { cleanup, copyCareApp, waitFor } from './helpers';

const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL('../../core/test/fixtures/care-app.journey.json', import.meta.url)), 'utf8'));
/** The care app's journey with two screen boxes and no wireframes, as it's drawn when real screens will follow. */
const JOURNEY = structuredClone(FIXTURE);
const PAGES = JOURNEY.pages;
const WIREFRAME = JOURNEY.nodes.find((n: any) => n.id === 'j1').screen;
delete JOURNEY.pages;
delete JOURNEY.nodes.find((n: any) => n.id === 'j1').screen;
JOURNEY.nodes.find((n: any) => n.id === 'j5').kind = 'screen';

const screen = (box: string, more: Partial<ScreenPlan> = {}) => ({ box, go: `/${box}`, shows: ['Patient'], ...more });
const SHOT = { png: Buffer.from('a picture'), title: 'Patients', text: 'Patient', elements: [] };
const good = (s: ScreenPlan): ScreenResult => ({ box: s.box, shot: SHOT, nearly: null, problems: [], missing: [], at: s.go, text: 'Patient' });
const bad = (s: ScreenPlan, problem = 'it ended up at /login, not /j5'): ScreenResult => ({ ...good(s), shot: null, problems: [problem], at: '/login', text: 'Sign in' });

type Tools = NonNullable<RealScreensOptions['tools']>;
const tools = (take: (s: ScreenPlan, n: number) => ScreenResult | Promise<ScreenResult>, log: string[] = [], start?: Tools['start']): Tools => {
  let n = 0;
  return {
    can: () => true,
    find: () => ({ ok: true, app: { kind: 'next', dir: 'web', copy: 'web', bin: 'x' } }),
    copy: async () => '/copy',
    start: start ?? (async () => {
      log.push('start');
      return { origin: 'http://127.0.0.1:9', log: () => '', stop: () => log.push('stop') };
    }),
    shots: () => ({ answer: () => ({ status: 404, type: '', body: '' }), ready: async () => {}, close: () => log.push('closed'), take: async (_app, s) => take(s, ++n) }),
  };
};

/** A scripted Claude that replies by what it's asked for, in order for each kind of work. */
function claude(replies: { map?: unknown; plans?: unknown[]; sketches?: unknown; other?: (r: AgentRequest) => unknown }): Agent & { calls: AgentRequest[]; asked(schema: unknown): AgentRequest[] } {
  const calls: AgentRequest[] = [];
  const agent = (async (req: AgentRequest) => {
    calls.push(req);
    const nth = calls.filter((c) => c.schema === req.schema).length - 1;
    const output = req.schema === MAP_SCHEMA ? replies.map ?? JOURNEY : req.schema === APP_PLAN_SCHEMA ? replies.plans?.[nth] : req.schema === SKETCHES_SCHEMA ? replies.sketches : await replies.other?.(req);
    if (!output) throw new Error('no scripted reply');
    return { output: structuredClone(output), sessionId: `s${calls.length}`, cost: 0 };
  }) as Agent & { calls: AgentRequest[]; asked(schema: unknown): AgentRequest[] };
  agent.calls = calls;
  agent.asked = (schema) => calls.filter((c) => c.schema === schema);
  return agent;
}

let server: IlluminateServer | null = null;
let ws: WebSocket | null = null;
let events: ServerEvent[] = [];
let runs = '';
const before = process.env.ILLUMINATE_RUNS;
beforeEach(() => {
  runs = process.env.ILLUMINATE_RUNS = mkdtempSync(join(tmpdir(), 'illuminate-runs-'));
});
afterEach(async () => {
  ws?.close();
  await server?.close();
  server = ws = null;
  events = [];
  rmSync(runs, { recursive: true, force: true });
  if (before === undefined) delete process.env.ILLUMINATE_RUNS;
  else process.env.ILLUMINATE_RUNS = before;
  cleanup();
});
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${server!.url}${path}`, { method, headers: { 'x-illuminate-token': server!.token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
const open = async (root: string, agent: Agent, screenTools: Tools) => {
  server = await startServer({ root, agent, screenTools });
  ws = new WebSocket(`${server.url.replace('http', 'ws')}/ws?t=${server.token}`);
  ws.on('message', (d) => events.push(JSON.parse(String(d)) as ServerEvent));
  await new Promise((r) => ws!.once('open', r));
};
const makeMap = async () => {
  const { body } = await call('POST', '/api/maps', { question: 'What do staff go through?' });
  await waitFor(() => events.some((e) => e.type === 'job' && e.status === 'done'));
  return body.id as string;
};
const get = async (id: string) => (await call('GET', `/api/maps/${id}`)).body;
const settled = (id: string) => waitFor(async () => {
  const m = await get(id);
  return m.pictures?.state !== 'working' && m.pictures?.state !== 'offered' ? m : null;
});
const kindsOf = (m: any) => Object.fromEntries(m.map.nodes.filter((n: any) => n.screen).map((n: any) => [n.id, m.report.screens[n.id].show.kind]));

describe('real screens on a map', () => {
  it('asks first, then puts each picture on its box, and sketches the one it couldn\'t get', async () => {
    const root = copyCareApp();
    const log: string[] = [];
    const agent = claude({
      plans: [{ replies: [{ call: 'GET /api/patients', json: [] }], screens: [screen('j1', { highlight: 'not in the code' }), screen('j5')] }, { screens: [] }],
      sketches: { pages: PAGES, screens: [{ node: 'j5', screen: { kind: 'wireframe', page: PAGES[0].id, region: PAGES[0].regions.find((r: any) => r.file.includes('Sidebar')).id } }] },
    });
    await open(root, agent, tools((s) => (s.box === 'j1' ? good(s) : bad(s)), log));
    const id = await makeMap();
    expect((await get(id)).pictures).toEqual({ state: 'offered' });
    expect(agent.calls).toHaveLength(1);
    expect(agent.calls[0]!.prompt).toContain('illuminate pictures the app\'s own screens');
    expect(agent.calls[0]!.prompt).not.toContain('Show where each step happens');
    expect(log).toEqual([]);

    expect((await call('POST', `/api/maps/${id}/pictures`, { real: true })).status).toBe(202);
    const m = await settled(id);
    expect(kindsOf(m)).toEqual({ j1: 'capture', j5: 'wireframe' });
    expect(m.report.screens.j1.show).toMatchObject({ from: '/j1', sample: true, box: null });
    expect(m.pictures).toBeNull();
    expect(mayRun(root)).toBe(true);
    // Claude was told what went wrong, then asked to sketch only what was left.
    expect(agent.asked(APP_PLAN_SCHEMA)[1]!.prompt).toContain('`j5`: it ended up at /login, not /j5');
    expect(agent.asked(APP_PLAN_SCHEMA)[1]!.prompt).not.toContain('`j1`');
    expect(agent.asked(SKETCHES_SCHEMA)[0]!.prompt).toContain('`j5`');
    expect(agent.asked(SKETCHES_SCHEMA)[0]!.prompt).not.toContain('- `j1`');
    const waiting = events.flatMap((e) => (e.type === 'pictures' && e.pictures?.state === 'working' ? [e.pictures.waiting.join()] : []));
    expect([...new Set(waiting)]).toEqual(['j1,j5', 'j5']);
    expect(log).toEqual(['start', 'stop', 'closed']);
  });

  it('doesn\'t ask again on the next map, and starts once the map is shown', async () => {
    const root = copyCareApp();
    rememberMayRun(root, true);
    await open(root, claude({ plans: [{ screens: [screen('j1'), screen('j5')] }] }), tools(good));
    const id = await makeMap();
    expect(events.findIndex((e) => e.type === 'map')).toBeLessThan(events.findIndex((e) => e.type === 'pictures'));
    expect(kindsOf(await settled(id))).toEqual({ j1: 'capture', j5: 'capture' });
  });

  it('draws wireframes when they choose sketches, and the next map has them from the start', async () => {
    const root = copyCareApp();
    const log: string[] = [];
    const agent = claude({ sketches: { pages: PAGES, screens: [{ node: 'j1', screen: WIREFRAME }] }, plans: [{ screens: [screen('j1')] }] });
    await open(root, agent, tools(good, log));
    const id = await makeMap();
    await call('POST', `/api/maps/${id}/pictures`, { real: false });
    const m = await settled(id);
    expect(kindsOf(m)).toEqual({ j1: 'wireframe' });
    expect(log).toEqual([]);
    expect(mayRun(root)).toBe(false);
    events = [];
    await makeMap();
    expect(agent.asked(MAP_SCHEMA)[1]!.prompt).toContain('Show where each step happens');
    // They can change their mind from a wireframe.
    expect(m.pictures).toEqual({ state: 'available' });
    await call('POST', `/api/maps/${id}/pictures`, { real: true });
    await waitFor(async () => kindsOf(await get(id)).j1 === 'capture');
  });

  it('says why when the app can\'t run, and sketches instead', async () => {
    const root = copyCareApp();
    rememberMayRun(root, true);
    const start = async () => {
      throw new Error('The app\'s server stopped before it was ready: DATABASE_URL is not set');
    };
    const agent = claude({ plans: [{ screens: [screen('j1')] }, { env: [{ name: 'DATABASE_URL', value: 'x' }], screens: [screen('j1')] }], sketches: { pages: PAGES, screens: [{ node: 'j1', screen: WIREFRAME }] } });
    await open(root, agent, tools(good, [], start as never));
    const id = await makeMap();
    const m = await settled(id);
    expect(m.pictures).toEqual({ state: 'failed', text: 'The app\'s server stopped before it was ready: DATABASE_URL is not set' });
    expect(kindsOf(m)).toEqual({ j1: 'wireframe' });
    await call('POST', `/api/maps/${id}/pictures`, { dismiss: true });
    expect((await get(id)).pictures).toBeNull();
  });

  it('uses the right screen with some data missing when a second try doesn\'t help', async () => {
    const root = copyCareApp();
    rememberMayRun(root, true);
    const agent = claude({ plans: [{ screens: [screen('j1')] }, { screens: [screen('j1')] }], sketches: { pages: [], screens: [] } });
    await open(root, agent, tools((s) => ({ ...bad(s, 'it doesn\'t show "Ana"'), nearly: SHOT })));
    expect(kindsOf(await settled(await makeMap()))).toEqual({ j1: 'capture' });
  });

  it('keeps the pictures taken while a question was being answered', async () => {
    const root = copyCareApp();
    rememberMayRun(root, true);
    let pictured: () => void = () => {};
    let asked: () => void = () => {};
    const shot = new Promise<void>((r) => (pictured = r));
    const asking = new Promise<void>((r) => (asked = r));
    const box = { id: 'new', area: JOURNEY.nodes[0].area, kind: 'action', name: 'Reads the note', evidence: JOURNEY.nodes.find((n: any) => n.id === 'j4').evidence };
    const agent = claude({
      plans: [{ screens: [screen('j1')] }], sketches: { pages: [], screens: [] },
      other: async () => {
        asked();
        await shot;
        return { concept: 'They read it.', refs: [], add: { nodes: [box], edges: [{ id: 'enew', from: 'j4', to: 'new', kind: 'then', label: 'then', evidence: box.evidence }] } };
      },
    });
    await open(root, agent, tools(async (s) => {
      await asking;
      setTimeout(pictured, 100);
      return good(s);
    }));
    const id = await makeMap();
    await call('POST', `/api/maps/${id}/ask`, { question: 'Then what?', selection: {} });
    await waitFor(() => events.some((e) => e.type === 'answer'));
    const m = await settled(id);
    expect(m.map.nodes.some((n: any) => n.id === 'new')).toBe(true);
    expect(kindsOf(m).j1).toBe('capture');
  });

  it('stops the app when illuminate stops', async () => {
    const root = copyCareApp();
    rememberMayRun(root, true);
    const log: string[] = [];
    await open(root, claude({ plans: [{ screens: [screen('j1'), screen('j5')] }] }), tools(async (s) => {
      log.push(s.box);
      await new Promise((r) => setTimeout(r, 100));
      return good(s);
    }, log));
    await makeMap();
    await waitFor(() => log.includes('j1'));
    await server!.close();
    await waitFor(() => log.includes('closed'));
    expect(log).toEqual(['start', 'j1', 'stop', 'closed']);
  });
});

describe('in an agent\'s session', () => {
  it('keeps the turn until the screens are on the map, handing over the sample data as the next piece of work', async () => {
    const root = copyCareApp();
    rememberMayRun(root, true);
    const channel = createChannel({ root, open: () => {}, port: 0, checkUpdate: async () => null, screenTools: tools(good) } as never);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'claude-code', version: '1' });
    await Promise.all([(channel as any).mcp?.connect(a) ?? (channel as any).connect(a), client.connect(b)]);
    const use = async (name: string, args: Record<string, unknown>) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map((c) => c.text).join('\n');
    try {
      const first = await use('illuminate_map', { question: 'What do staff go through?' });
      const idOf = (t: string) => /\br\d+\b/.exec(t)![0];
      const second = await use('illuminate_submit', { request_id: idOf(first), output: JOURNEY });
      expect(second).toContain('You write the sample data');
      const last = await use('illuminate_submit', { request_id: /request_id[^r]*(r\d+)/.exec(second)?.[1] ?? 'r2', output: { screens: [screen('j1'), screen('j5')] } });
      expect(last).toContain('is ready');
      expect(last).toContain('The screens are on its boxes.');
    } finally {
      await client.close();
      await (channel as any).close?.();
    }
  });
});
