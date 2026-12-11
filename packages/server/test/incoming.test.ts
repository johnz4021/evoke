// Related maps catch up when the person goes to them. A proposal on one map that would change a related map names it
// (`elsewhere`); that map records it (`meta.incoming`) and offers to bring it in. Claude is told of what is waiting
// with every question there, draws it only when asked, and says which it drew (`broughtIn`), which then stop waiting.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { parseMap } from '@illuminate/core';
import { answer, type RelatedMap } from '../src/explainer';
import { startServer, type IlluminateServer, type ServerEvent } from '../src/server';
import type { Incoming } from '../src/store';
import { CARE_MAP, cleanup, copyCareApp, scriptedAgent, waitFor } from './helpers';

const AREA = CARE_MAP.nodes.find((n: any) => n.id === 'u1').area;
const LISTENER_BOX = { id: 'pl', area: AREA, name: 'Listen for conversions', symbol: 'src/automations/listeners.ts#onConverted', proposed: { kind: 'add', note: 'Run the rules right away.' } };
const LISTENER_ARROW = { id: 'p2', from: 'pl', to: 'u1', kind: 'calls', label: 'runs the rules', proposed: { kind: 'add' } };
const careMap = () => {
  const r = parseMap(CARE_MAP);
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
};
const RELATED: RelatedMap[] = [{ id: 'journey', title: 'What staff go through', boxes: [{ id: 'convert', name: 'Convert a patient' }, { id: 'welcome', name: 'Welcome email arrives' }] }];
/** An answer proposing the listener, plus whatever else it says. */
const proposing = (more: Record<string, unknown> = {}) => ({ concept: 'Listen for the announcement.', refs: ['pl'], add: { nodes: [LISTENER_BOX], edges: [LISTENER_ARROW] }, ...more });
const WAITING: Incoming = { id: 'journey:ans-1', mapId: 'journey', title: 'What staff go through', answerId: 'ans-1', question: 'Could the email go out right away?', note: 'A listener sends it as soon as they convert.', boxes: ['s4'], at: '' };

let server: IlluminateServer | null = null;
let ws: WebSocket | null = null;
afterEach(async () => {
  ws?.close();
  await server?.close();
  server = ws = null;
  cleanup();
});

describe('a proposal that would change a related map', () => {
  it('names the map, keeping only boxes it has; only with a proposal, only a related map', async () => {
    const root = copyCareApp();
    const agent = scriptedAgent([() => proposing({ elsewhere: [
      { map: 'journey', note: 'The email arrives right away, not the next morning.', boxes: ['welcome', 'gone'] },
      { map: 'unrelated', note: 'n' },
    ] })]);
    const r = await answer({ root, map: careMap(), selection: {}, question: 'How would we send it right away?', agent, session: null, related: RELATED });
    expect(r.answer.elsewhere).toEqual([{ mapId: 'journey', title: 'What staff go through', note: 'The email arrives right away, not the next morning.', boxes: [{ id: 'welcome', name: 'Welcome email arrives' }] }]);
    expect(r.answer.problems).toContain('Not passed on to "unrelated": it isn\'t a map related to this one');
    expect(agent.calls[0]!.prompt).toContain('## Related maps');
    expect(agent.calls[0]!.prompt).toContain('- journey ("What staff go through"): convert "Convert a patient", welcome "Welcome email arrives"');
  });

  it('passes nothing on when nothing is proposed, and isn\'t asked to when there are no related maps', async () => {
    const root = copyCareApp();
    const words = scriptedAgent([() => ({ concept: 'It goes out overnight.', refs: [], elsewhere: [{ map: 'journey', note: 'n' }] })]);
    expect((await answer({ root, map: careMap(), selection: {}, question: 'When?', agent: words, session: null, related: RELATED })).answer.elsewhere).toBeUndefined();
    const alone = scriptedAgent([() => proposing()]);
    await answer({ root, map: careMap(), selection: {}, question: 'q', agent: alone, session: null });
    expect(alone.calls[0]!.prompt).not.toContain('## Related maps');
  });
});

describe('changes waiting on a map', () => {
  it('are told to Claude with every question, drawn only when asked, and counted as brought in only when drawn', async () => {
    const root = copyCareApp();
    const agent = scriptedAgent([() => proposing({ broughtIn: [WAITING.id, 'not-waiting'] })]);
    const r = await answer({ root, map: careMap(), selection: {}, question: 'Bring in the change proposed on "What staff go through"', agent, session: null, incoming: [WAITING] });
    expect(r.answer.broughtIn).toEqual([WAITING.id]);
    const prompt = agent.calls[0]!.prompt;
    expect(prompt).toContain('## Changes proposed on related maps, not drawn here yet');
    expect(prompt).toContain(`- ${WAITING.id}: on "What staff go through", asked "Could the email go out right away?": A listener sends it as soon as they convert. (touches s4 here)`);
    expect(prompt).toContain('8 when bringing in changes');

    const words = scriptedAgent([() => ({ concept: 'Not yet.', refs: [], broughtIn: [WAITING.id] })]);
    expect((await answer({ root, map: careMap(), selection: {}, question: 'q', agent: words, session: null, incoming: [WAITING] })).answer.broughtIn).toBeUndefined();
  });
});

describe('across two related maps', () => {
  it('records the change on the other map, brings it in when asked there, and can be dismissed', async () => {
    const root = copyCareApp();
    let childId = ''; // known once it is made; the scripted answers read it when they are asked
    const agent = scriptedAgent([
      () => structuredClone(CARE_MAP), // the plan's map
      () => ({ ...structuredClone(CARE_MAP), question: 'What staff go through' }), // a map made from it
      () => proposing({ elsewhere: [{ map: childId, note: 'Rules run right away.', boxes: ['u1'] }] }), // asked on the plan
      () => ({ concept: 'Drop the nightly job.', refs: ['j1'], propose: [{ id: 'j1', proposed: { kind: 'remove' } }], elsewhere: [{ map: childId, note: 'No nightly run.' }] }),
      (req) => proposing({ broughtIn: [...req.prompt.matchAll(/^- (\S+:ans-\S+): on/gm)].map((m) => m[1]!).slice(0, 1) }), // asked on the other map: brings in the first
    ]);
    server = await startServer({ root, port: 0, agent, viewerDir: join(root, 'no-viewer'), recheckEvery: 60_000 });
    const s = server;
    const events: ServerEvent[] = [];
    ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws?t=${s.token}`);
    ws.on('message', (d) => events.push(JSON.parse(String(d))));
    await new Promise((r) => ws!.once('open', r));
    const api = async (method: string, path: string, body?: unknown) =>
      (await (await fetch(`${s.url}${path}`, { method, headers: { 'x-illuminate-token': s.token, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json()) as any;
    const made = async (question: string) => {
      const { id } = await api('POST', '/api/maps', { question });
      await waitFor(() => events.find((e) => e.type === 'job' && e.job === 'make' && e.status === 'done' && e.mapId === id));
      return id as string;
    };
    const ask = async (mapId: string, question: string) => {
      const n = events.filter((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done').length;
      await api('POST', `/api/maps/${mapId}/ask`, { question, selection: {} });
      await waitFor(() => events.filter((e) => e.type === 'job' && e.job === 'ask' && e.status === 'done').length > n);
    };
    const planId = await made('How do conversions work?');
    childId = await made('What staff go through');
    const file = join(root, '.illuminate/maps', `${childId}.json`);
    const child = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...child, meta: { ...child.meta, parent: { mapId: planId, question: 'How do conversions work?', title: 'What staff go through' } } }));

    await ask(planId, 'How would we run the rules right away?');
    await ask(planId, 'Could we drop the nightly job?');
    const plan = await api('GET', `/api/maps/${planId}`);
    let waiting = (await api('GET', `/api/maps/${childId}`)).meta.incoming;
    expect(waiting).toEqual([
      expect.objectContaining({ id: `${planId}:${plan.answers[0].id}`, mapId: planId, title: 'How do conversions work?', question: 'How would we run the rules right away?', note: 'Rules run right away.', boxes: ['u1'] }),
      expect.objectContaining({ id: `${planId}:${plan.answers[1].id}`, note: 'No nightly run.', boxes: [] }),
    ]);
    expect(events.some((e) => e.type === 'map' && e.mapId === childId && (e.meta.incoming?.length ?? 0) > 0)).toBe(true); // its open pages hear
    expect((await api('GET', `/api/maps/${childId}`)).map.nodes.some((n: any) => n.id === 'pl')).toBe(false); // nothing drawn there yet

    // Brought in on the other map: drawn there, and no longer waiting.
    await ask(childId, 'Bring in the changes proposed on "How do conversions work?"');
    expect(agent.calls[4]!.prompt).toContain('## Changes proposed on related maps, not drawn here yet');
    waiting = (await api('GET', `/api/maps/${childId}`)).meta.incoming;
    expect(waiting.map((c: any) => c.note)).toEqual(['No nightly run.']);
    const there = await api('GET', `/api/maps/${childId}`);
    expect(there.answers[0].broughtIn).toEqual([`${planId}:${plan.answers[0].id}`]);
    expect(there.report.nodes.pl).toMatchObject({ status: 'proposed' });

    await api('POST', `/api/maps/${childId}/incoming/dismiss`);
    expect((await api('GET', `/api/maps/${childId}`)).meta.incoming).toEqual([]);
  });
});
