// The map keeps up with the code while it's open: re-checked while Claude works on a question (which may change the
// code), when the question is done, and when the page asks (coming back to the tab). Pages hear only when the result
// changed. Code only: no model call.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import type { Agent, AgentRequest, AgentResponse } from '../src/agent';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import { CARE_MAP, LISTENER_FIX, cleanup, copyCareApp, waitFor } from './helpers';

const ANSWER = { concept: 'Added a listener.', refs: ['miss'] };
const listener = LISTENER_FIX.creates[0]!;
const writeListener = (root: string) => {
  const file = join(root, listener.file);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, listener.content);
};

let server: IlluminateServer | null = null;
let ws: WebSocket | null = null;
afterEach(async () => {
  ws?.close();
  await server?.close();
  server = ws = null;
  cleanup();
});

async function start(answer: (req: AgentRequest, root: string, events: ServerEvent[]) => Promise<unknown>, recheckEvery?: number) {
  const root = copyCareApp();
  const events: ServerEvent[] = [];
  let calls = 0;
  const agent: Agent = async (req) => {
    calls++;
    const output = calls === 1 ? CARE_MAP : await answer(req, root, events);
    return { output, sessionId: `session-${calls}`, cost: 0 } satisfies AgentResponse;
  };
  server = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer'), ...(recheckEvery ? { recheckEvery } : {}) });
  const s = server;
  ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?t=${s.token}`);
  ws.on('message', (d) => events.push(JSON.parse(String(d))));
  await new Promise((r) => ws!.once('open', r));
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${s.url}${path}`, {
      method,
      headers: { 'x-illuminate-token': s.token, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const { body } = await api('POST', '/api/maps', { question: 'What happens when a patient converts?' });
  await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.status === 'done'));
  return { root, events, api, mapId: body.id as string };
}

const maps = (events: ServerEvent[]) => events.filter((e): e is Extract<ServerEvent, { type: 'map' }> => e.type === 'map');

describe('re-checking an open map', () => {
  it('when the page asks: the page gets the result, other pages hear only if it changed', async () => {
    const { root, events, api, mapId } = await start(async () => ANSWER);
    await api('GET', `/api/maps/${mapId}`);
    const before = maps(events).length;

    const same = await api('POST', `/api/maps/${mapId}/recheck`);
    expect(same.status).toBe(200);
    expect(same.body).toMatchObject({ meta: { id: mapId }, map: { question: expect.any(String) } });
    expect(same.body.report.absences.miss.status).toBe('confirmed');
    await new Promise((r) => setTimeout(r, 50));
    expect(maps(events)).toHaveLength(before); // nothing changed, nothing sent

    writeListener(root); // someone adds the missing listener: "nothing listens" no longer holds
    const changed = await api('POST', `/api/maps/${mapId}/recheck`);
    expect(changed.body.report.absences.miss.status).not.toBe('confirmed');
    const sent = await waitFor(() => maps(events)[before]);
    expect(sent.report.absences.miss!.status).toBe(changed.body.report.absences.miss.status);

    await api('POST', `/api/maps/${mapId}/recheck`);
    await new Promise((r) => setTimeout(r, 50));
    expect(maps(events)).toHaveLength(before + 1); // sent once

    rmSync(join(root, listener.file));
    await api('POST', `/api/maps/${mapId}/recheck`);
    const back = await waitFor(() => maps(events)[before + 1]);
    expect(back.report.absences.miss!.status).toBe('confirmed');
    expect((await api('POST', '/api/maps/nope/recheck')).status).toBe(404);
  });

  it('while Claude works on a question that changes the code, before the answer comes', async () => {
    const { events, api, mapId } = await start(async (_req, root, events) => {
      writeListener(root); // Claude edits the code as part of the turn
      // and is still working when the map shows the change
      await waitFor(() => maps(events).find((e) => e.report.absences.miss!.status !== 'confirmed'));
      return ANSWER;
    }, 20);
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'Add the missing listener', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'answer'));
    const live = maps(events).findIndex((e) => e.report.absences.miss!.status !== 'confirmed');
    expect(live).toBeGreaterThanOrEqual(0);
    expect(live).toBeLessThan(events.indexOf(events.find((e) => e.type === 'answer')!));
  });

  it('when the question is done, even if no re-check ran during it', async () => {
    const { events, api, mapId } = await start(async (_req, root) => {
      writeListener(root);
      return ANSWER;
    }, 60_000);
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'Add the missing listener', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'answer'));
    const after = maps(events).find((e) => e.report.absences.miss!.status !== 'confirmed');
    expect(after).toBeDefined();
    expect(events.indexOf(after!)).toBeLessThan(events.indexOf(events.find((e) => e.type === 'answer')!)); // the answer reads against it
  });

  it('stops re-checking once the question is done', async () => {
    const { root, events, api, mapId } = await start(async () => ANSWER, 20);
    await api('POST', `/api/maps/${mapId}/ask`, { question: 'What does this do?', selection: {} });
    await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done'));
    const before = maps(events).length;
    writeListener(root);
    await new Promise((r) => setTimeout(r, 150));
    expect(maps(events)).toHaveLength(before);
  });
});
