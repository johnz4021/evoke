// The local server over HTTP and WebSocket, with a scripted Claude: making a flow, talking about it, and who may ask.
import * as http from 'node:http';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AgentRequest } from '../src/agent';
import { FLOW_PATCH_SCHEMA, FLOW_SCHEMA } from '../src/schemas';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { careAgent, CARE_FLOW, cleanup, copyCareApp, drawn, waitFor } from './helpers';

let server: IlluminateServer;
let root: string;
let ws: WebSocket;
const events: ServerEvent[] = [];
const asked: AgentRequest[] = [];
const agent = careAgent({ asked });

const api = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}, s = server) => {
  const res = await fetch(`${s.url}${path}`, { method, headers: { 'x-illuminate-token': s.token, 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const FLOW = '/api/maps/looking-after-patient';

beforeAll(async () => {
  root = copyCareApp();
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

describe('the illuminate server', () => {
  it('makes a flow of what they typed, shows it, then draws its screens', async () => {
    expect(await api('POST', '/api/maps', { question: 'looking after a patient' })).toEqual({ status: 202, body: { id: 'looking-after-patient' } });
    await waitFor(async () => (await api('GET', FLOW)).body.ux?.drawings.screens.leads?.v);
    const order = events.map((e) => (e.type === 'job' ? `${e.type} ${e.status}` : e.type));
    expect(order.indexOf('map')).toBeLessThan(order.indexOf('job done'));
    expect(events.filter((e) => e.type === 'progress').map((e) => (e as { text: string }).text)).toContain('Reading src/ui/PatientPage.tsx');
    const got = (await api('GET', FLOW)).body;
    expect(got.report.summary).toEqual({ claims: 5, confirmed: 5, unconfirmed: 0 });
    expect(got.map.nodes[0]).toMatchObject({ id: 'patient', kind: 'screen', explain: { concept: 'Staff see who the patient is.' } });
    expect(existsSync(join(root, '.illuminate/maps/looking-after-patient.json'))).toBe(true);
    expect((await api('GET', '/api/maps')).body.maps).toMatchObject([{ id: 'looking-after-patient', title: 'Looking after a patient' }]);
  });

  it('sends back what the code doesn\'t have, with why, to be put right', async () => {
    const asks: AgentRequest[] = [];
    const wrong = structuredClone(CARE_FLOW);
    wrong.screens.push({ id: 'billing', name: 'Billing', about: 'Made up.', evidence: [{ file: 'src/ui/PatientPage.tsx', line: 3, text: '<Billing />' }] });
    const own = await startServer({ root, port: 0, viewerDir: join(root, 'no-viewer'), agent: async (req) => {
      asks.push(req);
      const output = req.schema === FLOW_SCHEMA ? wrong : req.schema === FLOW_PATCH_SCHEMA ? { remove: ['billing'] } : drawn(req.prompt);
      return { output, sessionId: 'x', cost: 0 };
    } });
    try {
      const { body } = await api('POST', '/api/maps', { question: 'paying' }, {}, own);
      const got = await waitFor(async () => { const m = (await api('GET', `/api/maps/${body.id}`, undefined, {}, own)).body; return m.map ? m : null; });
      expect(asks[1]!.prompt).toContain('"<Billing />" isn\'t on line 3 or near it');
      expect(got.map.nodes.map((n: any) => n.id)).toEqual(['patient', 'notes', 'leads']);
      expect(got.report.summary.unconfirmed).toBe(0);
    } finally {
      await own.close();
    }
  });

  it('refuses nothing said, or far too much of it, before starting', async () => {
    expect((await api('POST', '/api/maps', { question: '  ' })).status).toBe(400);
    expect((await api('POST', '/api/maps', { question: 'really '.repeat(2000) })).status).toBe(400);
    expect((await api('GET', '/api/maps')).body.making).toEqual([]);
  });

  it('keeps the conversation across a restart', async () => {
    expect((await api('POST', `${FLOW}/ux/message`, { said: 'Where do they start?' })).status).toBe(202);
    const done = async (s: IlluminateServer) => { const m = (await api('GET', FLOW, undefined, {}, s)).body; return m.ux.edits[0]?.status === 'done' ? m : null; };
    await waitFor(() => done(server));
    const again = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer') });
    try {
      expect((await done(again)).ux.edits).toMatchObject([{ said: 'Where do they start?', reply: 'It is where staff start.' }]);
    } finally {
      await again.close();
    }
  });

  it('refuses requests without the token, from other hosts or origins, and sockets without the token', async () => {
    expect((await fetch(`${server.url}/api/maps`)).status).toBe(401);
    // In the address, the token opens pictures and drawings only.
    expect((await fetch(`${server.url}/api/maps?t=${server.token}`)).status).toBe(401);
    expect((await fetch(`${server.url}/api/repo-asset?file=.env&t=${server.token}`)).status).toBe(404);
    expect((await api('POST', '/api/maps', { question: 'x' }, { origin: 'https://evil.example' })).status).toBe(403);
    const wrongHost = await new Promise<number>((resolve) => {
      http.get({ host: '127.0.0.1', port: server.port, path: '/api/maps', headers: { host: 'evil.example', 'x-illuminate-token': server.token } }, (res) => resolve(res.statusCode ?? 0));
    });
    expect(wrongHost).toBe(403);
    const refused = await new Promise<boolean>((resolve) => {
      const bad = new WebSocket(`ws://127.0.0.1:${server.port}/ws?t=wrong`);
      bad.on('open', () => resolve(false));
      bad.on('error', () => resolve(true));
    });
    expect(refused).toBe(true);
  });

  it('explains how to build the viewer when it is missing', async () => {
    expect(await (await fetch(server.pageUrl('looking-after-patient'))).text()).toContain('npm run build');
  });
});
