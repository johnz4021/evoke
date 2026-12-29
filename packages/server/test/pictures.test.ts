// Running the app to picture its own screens, in place of the drawings made from its code: only when they ask, once they
// allowed it for the project. The app, the browser and Claude are stand-ins.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Agent, AgentRequest } from '../src/agent';
import { mayRun } from '../src/app-consent';
import type { ScreenPlan } from '../src/app-plan';
import type { ScreenResult } from '../src/app-shots';
import { createChannel } from '../src/channel';
import type { RealScreensOptions } from '../src/real-screens';
import { APP_PLAN_SCHEMA } from '../src/schemas';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { careAgent, cleanup, copyCareApp, makeCareFlow, requestIn, waitFor } from './helpers';

const IDS = ['patient', 'notes', 'leads'];
const screen = (box: string, more: Partial<ScreenPlan> = {}) => ({ box, go: `/${box}`, shows: ['Patient'], ...more });
const SHOT = { png: Buffer.from('a picture'), title: 'Patients', text: 'Patient', elements: [] };
const good = (s: ScreenPlan): ScreenResult => ({ box: s.box, shot: SHOT, nearly: null, problems: [], missing: [], at: s.go, text: 'Patient' });
const bad = (s: ScreenPlan, problem = 'it ended up at /login'): ScreenResult => ({ ...good(s), shot: null, problems: [problem], at: '/login', text: 'Sign in' });

type Tools = NonNullable<RealScreensOptions['tools']>;
const tools = (take: (s: ScreenPlan, n: number) => ScreenResult | Promise<ScreenResult>, log: string[] = [], start?: Tools['start']): Tools => {
  let n = 0;
  return {
    find: () => ({ ok: true, app: { kind: 'next', dir: 'web', copy: 'web', bin: 'x' } }),
    copy: async () => '/copy',
    start: start ?? (async () => {
      log.push('start');
      return { origin: 'http://127.0.0.1:9', log: () => '', stop: () => log.push('stop') };
    }),
    shots: () => ({ answer: () => ({ status: 404, type: '', body: '' }), ready: async () => {}, close: () => log.push('closed'), take: async (_app, s) => take(s, ++n) }),
  };
};

/** A scripted Claude that writes the sample data the app is run with, one plan after the other. */
function claude(...plans: unknown[]): Agent & { asked: AgentRequest[] } {
  const asked: AgentRequest[] = [];
  const care = careAgent();
  return Object.assign(async (req: AgentRequest) => {
    if (req.schema !== APP_PLAN_SCHEMA) return care(req);
    asked.push(req);
    const output = plans[asked.length - 1];
    if (!output) throw new Error('no scripted reply');
    return { output: structuredClone(output), sessionId: 's', cost: 0 };
  }, { asked });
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
const get = async (id: string) => (await call('GET', `/api/maps/${id}`)).body;
const settled = (id: string) => waitFor(async () => {
  const m = await get(id);
  return m.map && !['working', 'offered'].includes(m.pictures?.state) ? m : null;
});
/** The care app's flow, drawn from its code and open in a browser; nothing has been run. */
const open = async (agent: Agent, screenTools: Tools) => {
  const root = copyCareApp();
  server = await startServer({ root, agent, screenTools, live: { every: 60_000 } });
  const id = server.startFlow('looking after a patient');
  ws = new WebSocket(`${server.url.replace('http', 'ws')}/ws?t=${server.token}&m=${id}`);
  ws.on('message', (d) => events.push(JSON.parse(String(d)) as ServerEvent));
  await new Promise((r) => ws!.once('open', r));
  const m = await settled(id);
  return { root, id, m, real: async () => { expect((await call('POST', `/api/maps/${id}/pictures`, { real: true })).status).toBe(202); return settled(id); } };
};
const pictured = (m: any) => Object.keys(m.report.screens).filter((id) => m.report.screens[id].show);

describe('the app\'s own screens', () => {
  it('are on offer once all are drawn, and taken when asked for; one it can\'t get keeps its drawing', async () => {
    const log: string[] = [];
    const agent = claude({ replies: [{ call: 'GET /api/patients', json: [] }], screens: IDS.map((id) => screen(id)) }, { screens: [] });
    const s = await open(agent, tools((x) => (x.box === 'leads' ? bad(x) : good(x)), log));
    expect(s.m.pictures).toEqual({ state: 'available' });
    expect(Object.keys(s.m.ux.drawings.screens).sort()).toEqual([...IDS].sort());
    expect([agent.asked, log, mayRun(s.root)]).toEqual([[], [], null]);

    const m = await s.real();
    expect(pictured(m)).toEqual(['patient', 'notes']);
    expect(m.report.screens.patient.show).toMatchObject({ kind: 'capture', from: '/patient' });
    expect(m.ux.drawings.screens.leads).toBeTruthy();
    expect(mayRun(s.root)).toBe(true);
    // Claude was told what went wrong, and only about that one.
    expect(agent.asked[1]!.prompt).toContain('`leads`: it ended up at /login');
    expect(agent.asked[1]!.prompt).not.toContain('`patient`:');
    const waiting = events.flatMap((e) => (e.type === 'pictures' && e.pictures?.state === 'working' && log.length ? [e.pictures.waiting.join()] : []));
    expect(waiting).toContain('leads');
  });

  it('say why when the app can\'t run, and leave the drawings', async () => {
    const start = async () => { throw new Error('The app\'s server stopped before it was ready: DATABASE_URL is not set'); };
    const s = await open(claude({ screens: [screen('patient')] }, { env: [{ name: 'DATABASE_URL', value: 'x' }], screens: [screen('patient')] }), tools(good, [], start as never));
    const m = await s.real();
    expect(m.pictures).toEqual({ state: 'failed', text: 'The app\'s server stopped before it was ready: DATABASE_URL is not set', real: true });
    expect(pictured(m)).toEqual([]);
    expect(Object.keys(m.ux.drawings.screens)).toHaveLength(3);
    await call('POST', `/api/maps/${s.id}/pictures`, { dismiss: true });
    expect((await get(s.id)).pictures).toEqual({ state: 'available' });
  });

  it('show the right screen with some data missing when a second try doesn\'t help', async () => {
    const s = await open(claude({ screens: [screen('patient')] }, { screens: [screen('patient')] }), tools((x) => ({ ...bad(x, 'it doesn\'t show "Ana"'), nearly: SHOT })));
    expect(pictured(await s.real())).toEqual(['patient']);
  });

  it('stop the app when illuminate stops', async () => {
    const log: string[] = [];
    const s = await open(claude({ screens: [screen('patient'), screen('notes')] }), tools(async (x) => {
      log.push(x.box);
      await new Promise((r) => setTimeout(r, 100));
      return good(x);
    }, log));
    await call('POST', `/api/maps/${s.id}/pictures`, { real: true });
    await waitFor(() => log.includes('patient'));
    await server!.close();
    await waitFor(() => log.includes('closed'));
    expect(log).toEqual(['start', 'patient', 'stop', 'closed']);
  });
});

describe('in an agent\'s session', () => {
  it('come as a request for the sample data, and the call ends once they are on the page', async () => {
    const opened: string[] = [];
    const channel = createChannel({ root: copyCareApp(), open: (u) => opened.push(u), port: 0, screenTools: tools(good) });
    const client = new Client({ name: 'claude-code', version: '1' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([channel.mcp.connect(a), client.connect(b)]);
    const use = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map((c) => c.text).join('\n');
    try {
      await makeCareFlow(use);
      const listening = use('illuminate_listen');
      const url = new URL(opened[0]!);
      await fetch(`${url.origin}${url.pathname.replace('/ux/', '/api/maps/')}/pictures`, { method: 'POST', headers: { 'x-illuminate-token': url.searchParams.get('t')!, 'content-type': 'application/json' }, body: '{"real":true}' });
      const work = await listening;
      expect(work).toContain('sample data');
      expect(await use('illuminate_submit', { request_id: requestIn(work), output: { screens: IDS.map((id) => screen(id)) } })).toContain('Its screens are there.');
    } finally {
      await client.close();
      await channel.close();
    }
  });
});
