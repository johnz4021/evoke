// Frames that aren't screens of an app: of any size, with a script, sharing values, put anywhere. A real server and page
// address with a scripted Claude. Those that have to run something use the Chrome on this machine, and are left out without one.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Agent, AgentRequest, Drew } from '../src/agent';
import { cardOf, overlaps } from '../src/board';
import { findChrome } from '../src/chrome';
import type { Looked } from '../src/look';
import { startServer, type EvokeServer } from '../src/server';
import { BOARD, boardAgent, COURSE, DIAL, NOTE } from './board';
import { waitFor } from './helpers';

let server: EvokeServer | null = null;
let root = '';
let viewer = '';
let asked: AgentRequest[] = [];
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'evoke-frames-'));
  viewer = mkdtempSync(join(tmpdir(), 'evoke-viewer-'));
  asked = [];
  buildSync({ entryPoints: [new URL('../../viewer/src/frame.ts', import.meta.url).pathname], bundle: true, format: 'iife', target: 'es2022', outfile: join(viewer, 'frame.js') });
});
afterEach(async () => {
  await server?.close();
  server = null;
  for (const d of [root, viewer]) rmSync(d, { recursive: true, force: true });
});
const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${server!.url}${path}`, { method, headers: { 'x-evoke-token': server!.token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
const ux = (id: string, what: string, body: object = {}) => call('POST', `/api/maps/${id}/ux/${what}`, body);
const get = async (id: string) => (await call('GET', `/api/maps/${id}`)).body;
async function page(agent: Agent = boardAgent({ asked })): Promise<{ id: string; m: any }> {
  server = await startServer({ root, agent, agentEdits: true, viewerDir: viewer });
  const { body } = await call('POST', '/api/maps', { question: 'the first jump of a game' });
  const m = await waitFor(async () => { const x = await get(body.id); return x.ux && !x.job && x.ux.edits.at(-1)?.status === 'done' ? x : null; }, 20_000);
  return { id: body.id, m };
}
/** The page after a turn in which Claude did this. */
const after = async (turn: (req: AgentRequest) => Promise<unknown>) => page(boardAgent({ asked, turn }));
const drew = (over: object) => ({ name: 'One', flow: { ...BOARD.flow, ...over } });

describe('frames of any kind', () => {
  it('go on the canvas with their own sizes, the values they share, and names that hold no key', async () => {
    const { m } = await page();
    const v = m.ux.edits.at(-1).flows[0];
    expect(v.board.values).toEqual(BOARD.flow.values);
    expect(v.sizes.course).toMatchObject({ frame: 'plain', width: 520 });
    expect(v.sketches.course).toMatch(/^live-[0-9a-f]+$/);
    expect(v.sketches.note).not.toMatch(/^live-/);
    const doc = await fetch(`${server!.url}/api/drawings/${v.sketches.course}`);
    expect(doc.status).toBe(200);
    expect(doc.headers.get('content-security-policy')).toMatch(/default-src 'none'.*sandbox allow-scripts$/);
    expect(await doc.text()).not.toContain(server!.token);
    // A still one stays behind the key, and can't run anything.
    expect((await fetch(`${server!.url}/api/drawings/${v.sketches.note}`)).status).toBe(401);
    expect((await fetch(`${server!.url}/api/drawings/live-${'0'.repeat(52)}`)).status).toBe(404);
  }, 30_000);

  it('make a version of theirs when something is set, and Claude is told exactly what', async () => {
    const { id, m } = await page();
    const on = m.ux.edits.at(-1).flows[0].name;
    expect((await ux(id, 'set', { on, values: { gap: 96 } })).body).toEqual({ ok: true, name: 'Yours' });
    await ux(id, 'set', { on: 'Yours', values: { levels: [{ gap: 80 }, { gap: 140 }] } });
    const yours = (await get(id)).ux.yours;
    expect(yours).toHaveLength(1);
    expect(yours[0].board.values).toEqual({ gap: 96, levels: [{ gap: 80 }, { gap: 140 }] });
    // Claude's own is as it drew it.
    expect((await get(id)).ux.edits.at(-1).flows[0].board.values.gap).toBe(80);
    await ux(id, 'message', { flow: 'Yours', said: 'is that too far?', told: ['“The course”: fell at 1.2 s'] });
    await waitFor(async () => (await get(id)).ux.edits.at(-1).status === 'done', 8000);
    const prompt = asked.at(-1)!.prompt;
    expect(prompt).toContain('Set gap: 80 → 96');
    expect(prompt).toContain('levels[1].gap: 100 → 140');
    expect(prompt).toContain('fell at 1.2 s');
    expect((await ux(id, 'set', { on: 'Yours', values: { gap: 'x'.repeat(300_000) } })).status).toBeGreaterThanOrEqual(400);
  }, 30_000);

  it('stand where they are put, and Claude hears which are on top of each other', async () => {
    let got: Drew | undefined;
    const { id, m } = await after(async (req) => {
      got = await req.draw!([drew({ at: { note: { x: 0, y: 0 }, dial: { x: 100, y: 20 }, course: { x: 900, y: 0 } } })]);
      return { concept: 'There.' };
    });
    expect(got!.problems).toEqual([]);
    expect(got!.shown.join('\n')).toContain('`note` and `dial`');
    expect(m.ux.edits.at(-1).flows[0].board.at.course).toEqual({ x: 900, y: 0 });
    const { body } = await ux(id, 'flow', { on: 'One', do: 'place', screen: 'dial', x: 0.4, y: 400 });
    expect(body.name).toBe('Yours');
    expect((await get(id)).ux.yours[0]).toMatchObject({ board: { at: { dial: { x: 0, y: 400 }, course: { x: 900, y: 0 } } }, lines: expect.arrayContaining([expect.stringContaining('somewhere else')]) });
    expect(overlaps({ a: { x: 0, y: 0 }, b: { x: 0, y: cardOf({ frame: 'plain', width: 100, height: 100 }).h } }, new Map([['a', { frame: 'plain', width: 100, height: 100 }], ['b', { frame: 'plain', width: 100, height: 100 }]]))).toEqual([]);
  }, 30_000);

  it('that change a part of the script do it once in either, and say when they can\'t', async () => {
    const results: Drew[] = [];
    await after(async (req) => {
      results.push(await req.draw!([BOARD]));
      const again = (edits: object[]) => ({ name: 'Two', from: 'First jump', flow: { arrows: BOARD.flow.arrows, screens: [{ id: 'dial', name: 'Dial', about: '', edits }, { id: 'course', name: 'Course', about: '' }, { id: 'note', name: 'Note', about: '' }] } });
      results.push(await req.draw!([again([{ find: "' px'", replace: "' pixels'" }])]));
      results.push(await req.draw!([{ ...again([{ find: 'gap', replace: 'x' }]), name: 'Three' }]));
      return { concept: 'ok' };
    });
    expect(results[0]!.problems).toEqual([]);
    expect(results[1]!.problems).toEqual([]);
    expect(results[2]!.problems.join()).toContain('times');
  }, 30_000);
});

describe.skipIf(!findChrome())('frames that run', () => {
  it('are tried before anyone sees them: one that fails goes back with why, and heights are measured', async () => {
    let got: Drew | undefined;
    const { m } = await after(async (req) => {
      got = await req.draw!([drew({ screens: [NOTE, DIAL, { ...COURSE, script: 'nope.now();' }] })]);
      return { concept: 'ok' };
    });
    expect(got!.problems.join('\n')).toMatch(/`course`.*nope is not defined/);
    const v = m.ux.edits.at(-1).flows[0];
    expect(v?.sketches.course).toBeUndefined();
    expect(v.sizes.note.height).toBeLessThan(140);
    expect(v.sizes.dial.height).toBeGreaterThan(90);
    expect(v.sizes.dial.height).toBeLessThan(260);
  }, 40_000);

  it('can be operated by Claude, and what is set in one is in the others', async () => {
    let got: Looked | undefined;
    await after(async (req) => {
      await req.draw!([BOARD]);
      got = await req.look!({ version: 'First jump', screens: ['dial', 'course'], do: [{ screen: 'dial', click: 'Ten more' }, { screen: 'course', drag: 'second ledge', by: [30, 0], see: true }, { screen: 'dial', click: 'nothing like this' }] });
      return { concept: 'ok' };
    });
    if (!got || 'problem' in got) throw new Error('not looked');
    expect(got.notes.join('\n')).toContain('pressed Ten more');
    expect(got.values).toMatchObject({ gap: 120 });
    expect(got.pictures).toHaveLength(3);
    expect(got.notes.join('\n')).toContain('no "nothing like this"');
  }, 40_000);

  it('reach nothing: not the network, this server, storage, or the page around them', async () => {
    let got: Looked | undefined;
    const script = `const out = {};
const tried = async (name, f) => { try { await f(); out[name] = 'reached'; } catch { out[name] = 'no'; } };
await tried('server', () => fetch('/api/maps'));
await tried('network', () => fetch('https://example.com'));
await tried('storage', () => localStorage.setItem('a', '1'));
await tried('cookie', () => { document.cookie = 'a=1'; if (!document.cookie) throw 0; });
await tried('socket', () => new Promise((yes, no) => { const w = new WebSocket('ws://' + location.host + '/ws'); w.onopen = yes; w.onerror = no; }));
await tried('eval', () => eval('1'));
evoke.set({ out });`;
    await after(async (req) => {
      const d = await req.draw!([drew({ screens: [{ ...NOTE, script }], arrows: [], values: {} })]);
      expect(d.problems).toEqual([]);
      got = await req.look!({ version: 'One' });
      return { concept: 'ok' };
    });
    if (!got || 'problem' in got) throw new Error('not looked');
    expect(got.values!.out).toEqual({ server: 'no', network: 'no', storage: 'no', cookie: 'no', socket: 'no', eval: 'no' });
  }, 40_000);
});
