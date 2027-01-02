// The design page: the app's flow of real screens, changed on the page. A real server on a copy of a small booking app,
// with a stand-in for Claude that really edits its files, and stand-ins for running the app and its browser: a "picture"
// is the words the private copy's code has on that screen, so a screen only changes when the copy did.
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Agent, AgentRequest } from '../src/agent';
import { APP_PLAN_SCHEMA, DESIGN_FIX_SCHEMA, DESIGN_REPORT_SCHEMA, DRAWINGS_SCHEMA, FLOW_SCHEMA, FLOW_PATCH_SCHEMA } from '../src/schemas';
import type { RealScreensOptions } from '../src/real-screens';
import { startServer, type EvokeServer, type ServerEvent } from '../src/server';
import { bookingAgent, copyBooking, removeBooking } from './booking';
import { waitFor } from './helpers';

type Tools = NonNullable<RealScreensOptions['tools']>;
/** What a screen of the copy shows: the words between its tags. */
function shows(at: string, go: string): { tag: string; text: string }[] {
  const file = join(at, `src/screens/${go.slice(1)}.jsx`);
  if (!existsSync(file) || !readFileSync(join(at, 'src/main.jsx'), 'utf8').includes(`${go.slice(1)}.jsx`)) return [];
  return [...readFileSync(file, 'utf8').matchAll(/<(h1|button|p)[^\n]*?>([^<>{}\n]+)<\/\1>/g)].map((m) => ({ tag: m[1]!, text: m[2]!.trim() }));
}
const tools = (taken: string[]): Tools => ({
  find: () => ({ ok: true, app: { kind: 'vite', dir: '', copy: '', bin: 'x' } }),
  copy: async (root) => {
    const at = mkdtempSync(join(tmpdir(), 'evoke-copy-'));
    copies.push(at);
    cpSync(root, at, { recursive: true, filter: (f) => !/\.git$|\.evoke/.test(f) });
    return at;
  },
  start: async () => ({ origin: 'http://127.0.0.1:9', log: () => '', stop: () => {} }),
  shots: ({ at }) => ({
    answer: () => ({ status: 404, type: '', body: '' }), ready: async () => {}, close: () => {},
    take: async (_app, s) => {
      taken.push(s.box);
      const words = shows(at, s.go);
      const shot = { png: Buffer.from(JSON.stringify(words)), title: s.box, text: words.map((w) => w.text).join(' '), elements: words.map((w, i) => ({ ...w, x: 0, y: i * 40, w: 100, h: 30 })) };
      const right = s.shows.every((w) => shot.text.includes(w));
      return { box: s.box, shot: right ? shot : null, nearly: null, reworded: !right && words.length ? shot : null, problems: right ? [] : [words.length ? 'its words aren\'t there' : 'the page doesn\'t exist'], missing: [], at: s.go, text: shot.text };
    },
  }),
});

const copies: string[] = [];
let server: EvokeServer | null = null;
let sockets: WebSocket[] = [];
let events: ServerEvent[] = [];
let root = '';
let runs = '';
let asked: AgentRequest[] = [];
let taken: string[] = [];
const before = process.env.EVOKE_RUNS;
beforeEach(() => {
  runs = process.env.EVOKE_RUNS = mkdtempSync(join(tmpdir(), 'evoke-runs-'));
  root = copyBooking();
  [events, asked, taken] = [[], [], []];
});
afterEach(async () => {
  for (const ws of sockets) ws.close();
  await server?.close();
  server = null;
  sockets = [];
  for (const d of [runs, ...copies.splice(0)]) rmSync(d, { recursive: true, force: true });
  removeBooking(root);
  if (before === undefined) delete process.env.EVOKE_RUNS;
  else process.env.EVOKE_RUNS = before;
});

const call = async (method: string, path: string, body?: unknown) => {
  const r = await fetch(`${server!.url}${path}`, { method, headers: { 'x-evoke-token': server!.token, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, body: (await r.json()) as any };
};
const connect = async (query: string) => {
  const ws = new WebSocket(`${server!.url.replace('http', 'ws')}/ws?t=${server!.token}${query}`);
  sockets.push(ws);
  ws.on('message', (d) => events.push(JSON.parse(String(d)) as ServerEvent));
  await new Promise((r) => ws.once('open', r));
  return ws;
};
const get = async (id: string) => (await call('GET', `/api/maps/${id}`)).body;
const until = (id: string, ok: (m: any) => unknown) => waitFor(async () => { const m = await get(id); return (await ok(m)) ? m : null; }, 8000);
const did = (schema: unknown) => asked.filter((r) => r.schema === schema).length;
const ux = (id: string, what: string, body: object = {}) => call('POST', `/api/maps/${id}/ux/${what}`, body);
const code = (f: string) => readFileSync(join(root, f), 'utf8');
const quiet = (m: any) => m.ux.live.state === 'on' && !m.ux.live.refreshing.length && !m.job && !m.pictures;
/** The words on a screen's picture, as the page shows it now. */
const words = async (m: any, box: string) => {
  const show = m.report.screens[box]?.show;
  // Replaced since `m` was read: its picture is gone, and the page would be told of the new one.
  const got = show ? await call('GET', `/api/screens/${show.capture}.json`) : null;
  return got?.status === 200 ? got.body.elements.map((e: any) => e.text) : null;
};

/** A design page with its real screens on, open in a browser. */
async function design(agent: Agent = bookingAgent(root, { asked }), agentEdits = true, every = 20): Promise<string> {
  server = await startServer({ root, agent, agentEdits, screenTools: tools(taken), live: { every, notice: 0 } });
  const { body } = await call('POST', '/api/maps', { question: 'booking a class' });
  await connect(`&m=${body.id}`);
  // Its screens are drawn first; then they ask for the running app.
  await until(body.id, (m) => m.map && m.pictures?.state === 'available');
  await call('POST', `/api/maps/${body.id}/pictures`, { real: true });
  await until(body.id, (m) => m.ux.flow.screens.every((s: any) => m.report.screens[s.id]) && quiet(m));
  return body.id;
}

describe('a design page', () => {
  it('is the app\'s flow of screens, each with its real picture, at an address of its own', async () => {
    const id = await design();
    const m = await get(id);
    expect(server!.pageUrl(id)).toContain(`/ux/${id}?`);
    expect(asked.find((r) => r.schema === FLOW_SCHEMA)!.prompt).toContain('## What they want to work on\nbooking a class\n');
    expect(m.meta.ux).toBe(true);
    expect(m.ux.flow.screens.map((s: any) => s.id)).toEqual(['services', 'time', 'details', 'booked', 'full']);
    expect(await words(m, 'details')).toContain('Finish booking');
    expect((await call('POST', '/api/maps/nope/ux/flow')).status).toBe(404);
  });

  it('keeps the pictures up to date with whatever is written, without asking Claude', async () => {
    const id = await design();
    const calls = asked.length;
    writeFileSync(join(root, 'src/screens/details.jsx'), code('src/screens/details.jsx').replace('Finish booking', 'Save my seat'));
    const m = await until(id, async (x) => quiet(x) && (await words(x, 'details'))?.includes('Save my seat'));
    expect(m.ux.live.broken).toEqual({});
    expect(asked.length).toBe(calls);
  });

  it('knows a screen whose marking words were changed is still that screen', async () => {
    const id = await design();
    const calls = did(APP_PLAN_SCHEMA);
    writeFileSync(join(root, 'src/screens/details.jsx'), code('src/screens/details.jsx').replace('<h1>Your details', '<h1>About you'));
    await until(id, async (x) => quiet(x) && (await words(x, 'details'))?.includes('About you'));
    expect(did(APP_PLAN_SCHEMA)).toBe(calls);
  });

  it('says which screen can\'t be shown any more, and keeps its last picture', async () => {
    const id = await design();
    rmSync(join(root, 'src/screens/booked.jsx'));
    const m = await until(id, (x) => x.ux.live.broken.booked);
    expect(await words(m, 'booked')).toContain('Add to calendar');
  });

  it('stops running the app when nobody has the page open', async () => {
    const id = await design();
    sockets[0]!.close();
    await waitFor(async () => (await get(id)).ux.live.state === 'off');
    const n = taken.length;
    writeFileSync(join(root, 'src/screens/details.jsx'), code('src/screens/details.jsx').replace('Finish booking', 'Save my seat'));
    await new Promise((r) => setTimeout(r, 150));
    expect(taken.length).toBe(n);
    // Opened again, it catches up with what was written meanwhile.
    await connect(`&m=${id}`);
    await until(id, async (x) => quiet(x) && (await words(x, 'details'))?.includes('Save my seat'));
  });
});

describe('changing something on a screen', () => {
  it('is made straight away, shown, and can be undone', async () => {
    const id = await design();
    const redrawn = did(FLOW_PATCH_SCHEMA);
    expect((await ux(id, 'message', { box: 'time', on: { tag: 'h1', text: 'Pick a time' }, said: 'make this say Choose a slot' })).status).toBe(202);
    let m = await until(id, async (x) => x.ux.edits[0]?.status === 'done' && quiet(x) && (await words(x, 'time'))?.includes('Choose a slot'));
    expect(m.ux.edits[0]).toMatchObject({ name: 'Pick a time', files: ['src/screens/time.jsx'], undoable: true });
    expect(m.ux.edits[0].before).toBeTruthy();
    const prompt = asked.find((r) => r.schema === DESIGN_REPORT_SCHEMA)!.prompt;
    expect(prompt).toContain('They clicked the heading “Pick a time”');
    expect(prompt).toContain('at /time in the app');
    expect(m.report.summary.unconfirmed).toBe(0);

    expect((await ux(id, 'undo', { edit: m.ux.edits[0].id })).status).toBe(202);
    m = await until(id, async (x) => quiet(x) && (await words(x, 'time'))?.includes('Pick a time'));
    expect(m.ux.edits[0]).toMatchObject({ status: 'undone', undoable: false });
    expect(code('src/screens/time.jsx')).toContain('<h1>Pick a time</h1>');
    expect(m.report.summary.unconfirmed).toBe(0);
    expect(redrawn).toBe(0);
  });

  it('moves citations by code when only words changed, and asks Claude only when the flow quotes them', async () => {
    const id = await design();
    await ux(id, 'message', { box: 'booked', on: { tag: 'h1', text: 'You’re booked' }, said: 'make this say See you there' });
    let m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    expect(m.report.summary.unconfirmed).toBe(0);
    expect(did(FLOW_PATCH_SCHEMA)).toBe(0);
    const picture = m.report.screens.services.show.capture;
    await ux(id, 'message', { box: 'details', on: { tag: 'button', text: 'Finish booking' }, said: 'make this say Reserve' });
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && quiet(x));
    expect(did(FLOW_PATCH_SCHEMA)).toBe(1);
    expect(m.ux.flow.arrows.map((a: any) => a.label)).toContain('taps Reserve');
    // Redrawn, the other screens keep the pictures they had.
    expect(m.report.screens.services.show.capture).toBe(picture);
  });

  it('takes several, one after the other, and undoes the later one first', async () => {
    const id = await design();
    await ux(id, 'message', { box: 'details', on: { tag: 'h1', text: 'Your details' }, said: 'make this say About you' });
    await ux(id, 'message', { box: 'details', on: { tag: 'button', text: 'Finish booking' }, said: 'make this say Reserve' });
    const m = await until(id, (x) => x.ux.edits.length === 2 && x.ux.edits.every((e: any) => e.status === 'done') && !x.job);
    expect(code('src/screens/details.jsx')).toMatch(/About you[\s\S]*Reserve/);
    expect(m.ux.edits.map((e: any) => e.undoable)).toEqual([false, true]);
    expect((await ux(id, 'undo', { edit: m.ux.edits[0].id })).body.error).toContain('later change');
    await ux(id, 'undo', { edit: m.ux.edits[1].id });
    expect((await ux(id, 'undo', { edit: m.ux.edits[0].id })).status).toBe(202);
    expect(code('src/screens/details.jsx')).toBe(readFileSync(new URL('./fixtures/booking-app/src/screens/details.jsx', import.meta.url), 'utf8'));
    // Each is announced once, and the first says more is coming.
    const done = events.flatMap((e) => (e.type === 'job' && e.job === 'ask' && e.status === 'done' ? [{ more: !!e.more }] : []));
    expect(done).toEqual([{ more: true }, { more: false }]);
  });

  it('refuses to undo over work done since, and loses none of it', async () => {
    const id = await design();
    await ux(id, 'message', { box: 'details', on: { tag: 'button', text: 'Finish booking' }, said: 'make this say Reserve' });
    const m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    const mine = `${code('src/screens/details.jsx')}// mine\n`;
    writeFileSync(join(root, 'src/screens/details.jsx'), mine);
    expect((await ux(id, 'undo', { edit: m.ux.edits[0].id })).body.error).toContain('was changed again since');
    expect(code('src/screens/details.jsx')).toBe(mine);
  });

  it('makes the change itself where Claude can only read, and has it corrected once', async () => {
    let tries = 0;
    const base = bookingAgent(root, { asked });
    const agent: Agent = async (req) => {
      if (req.schema !== DESIGN_FIX_SCHEMA) return base(req);
      asked.push(req);
      const find = ++tries === 1 ? 'not in the file' : 'Finish booking';
      return { output: { concept: 'The button says Reserve.', edits: [{ file: 'src/screens/details.jsx', find, replace: 'Reserve' }], creates: [] }, sessionId: 's', cost: 0 };
    };
    const id = await design(agent, false);
    await ux(id, 'message', { box: 'details', said: 'the button should say Reserve' });
    const m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    expect(tries).toBe(2);
    expect(m.ux.edits[0]).toMatchObject({ reply: 'The button says Reserve.', undoable: true });
    expect(code('src/screens/details.jsx')).toContain('<button>Reserve</button>');
  });

  it('that stops half way says so, and what was written can still be undone', async () => {
    const base = bookingAgent(root, { asked });
    const agent: Agent = async (req) => {
      if (req.schema !== DESIGN_REPORT_SCHEMA) return base(req);
      writeFileSync(join(root, 'src/half.js'), 'half');
      throw new Error('Claude ran out of room');
    };
    const id = await design(agent);
    await ux(id, 'message', { box: 'details', said: 'make it nicer' });
    const m = await until(id, (x) => x.ux.edits[0]?.status === 'failed');
    expect(m.ux.edits[0].reply).toContain('Claude ran out of room');
    expect((await ux(id, 'undo', { edit: m.ux.edits[0].id })).status).toBe(202);
    expect(existsSync(join(root, 'src/half.js'))).toBe(false);
  });
});

describe('the conversation', () => {
  it('is only a conversation when nothing was asked to change', async () => {
    const id = await design();
    await ux(id, 'message', { box: 'details', said: 'why does this ask for a phone number?' });
    let m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    expect(m.ux.edits[0]).toMatchObject({ files: [], undoable: false, name: 'Your details' });
    // About the flow as a whole, with what was said before it.
    await ux(id, 'message', { said: 'and does the order make sense?' });
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && !x.job);
    const prompt = asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt;
    expect(prompt).toContain('They are looking at the whole flow.');
    expect(prompt).toContain('- They, about "Your details": "why does this ask for a phone number?"');
    expect(prompt).toContain(`  You: ${m.ux.edits[0].reply}`);
    expect((await ux(id, 'message', { said: ' ' })).status).toBe(400);
    expect((await ux(id, 'message', { box: 'gone', said: 'x' })).status).toBe(404);
  });

  it('passes on what is said while Claude is at work, and answers in a turn of its own what it didn\'t hear', async () => {
    const base = bookingAgent(root, { asked });
    let hear: ((also: boolean) => void) | null = null;
    const heard: string[] = [];
    const id = await design(async (req) => {
      if (req.schema === DESIGN_REPORT_SCHEMA && !heard.length) {
        await new Promise<void>((r) => { hear = () => r(); });
        heard.push(...req.said!());
        await new Promise<void>((r) => { hear = () => r(); });
      }
      return base(req);
    });
    await ux(id, 'message', { box: 'details', said: 'is this too long?' });
    await until(id, () => hear);
    await ux(id, 'message', { box: 'time', on: { tag: 'h1', text: 'Pick a time' }, said: 'this one too?' });
    const first = hear!;
    first(true);
    await until(id, () => heard.length && hear !== first);
    expect(heard).toEqual(['About "Pick a time", the heading “Pick a time”: this one too?']);
    await ux(id, 'message', { said: 'and the rest?' });
    expect((await get(id)).ux.edits).toHaveLength(1);
    hear!(true);
    const m = await until(id, (x) => x.ux.edits.length === 2 && x.ux.edits[1].status === 'done' && !x.job);
    expect(m.ux.edits[0].also.map((a: any) => a.said)).toEqual(['this one too?']);
    expect(m.ux.edits[1]).toMatchObject({ said: 'and the rest?', box: null });
  });

  it('draws the flow again when Claude says it goes another way now', async () => {
    const base = bookingAgent(root, { asked });
    const id = await design(async (req) => {
      if (req.schema !== DESIGN_REPORT_SCHEMA) return base(req);
      writeFileSync(join(root, 'src/flow.js'), code('src/flow.js').replace("  'time',\n  'details',\n", "  'details',\n  'time',\n"));
      return { output: { concept: 'They leave their details first now.', flow: true }, sessionId: 's', cost: 0 };
    });
    await ux(id, 'message', { said: 'ask for their details before the time' });
    const m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    expect(m.ux.flow.arrows.map((a: any) => `${a.from}>${a.to}`)).toContain('details>time');
  });
});

describe('versions of the flow', () => {
  /** Said on the arrow between two screens: the stand-in draws a version with a screen for it there. */
  const friend = { place: { after: 'time', before: 'details' }, said: 'Bring a friend' };
  const added = 'bring-a-friend';
  const ways = (f: any) => f.arrows.filter((a: any) => a.mark !== 'gone').map((a: any) => `${a.from}>${a.to}`);
  const marks = (f: any) => Object.fromEntries(f.screens.flatMap((s: any) => (s.mark ? [[s.id, s.mark]] : [])));
  const go = (id: string, name: string) => ux(id, 'message', { flow: name, go: true, said: `Go with “${name}”.` });

  it('are made by hand on the canvas, from one Claude drew; settled on, the app and the flow go that way, and Undo brings them back', async () => {
    const id = await design();
    expect((await ux(id, 'message', friend)).status).toBe(202);
    await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    await ux(id, 'flow', { on: friend.said, do: 'move', screen: 'details', after: 'services', before: 'time' });
    let m = await get(id);
    const mine = m.ux.yours[0];
    expect(Object.keys(mine.sketches)).toEqual([added]);
    expect(marks(mine.flow)).toEqual({ [added]: 'new', details: 'moved' });
    expect(mine.lines).toEqual(['Add "Bring a friend" between "Pick a time" and "Booked"', 'Move "Your details" between "Choose a service" and "Pick a time"']);
    // The app, and its flow, are as they were.
    expect(code('src/flow.js')).not.toContain(added);
    expect(m.ux.flow.screens.map((s: any) => s.id)).toEqual(['services', 'time', 'details', 'booked', 'full']);

    await go(id, 'Yours');
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && quiet(x) && x.report.screens[added]);
    const prompt = asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt;
    expect(prompt).toContain('On show is their own version of the flow, "Yours".');
    expect(prompt).toContain('- Move "Your details" between "Choose a service" and "Pick a time"');
    expect(prompt).toContain('<h1>Bring a friend</h1>');
    expect(code('src/flow.js')).toMatch(new RegExp(`'services',\\s+'details',\\s+'time',\\s+'${added}',\\s+'booked',`));
    // Only the flow as it is now is left.
    expect(m.ux.yours).toEqual([]);
    expect(m.report.summary.unconfirmed).toBe(0);
    expect(m.ux.flow.screens.find((s: any) => s.id === added)).toMatchObject({ name: 'Bring a friend' });
    expect(await words(m, added)).toContain('Continue');
    expect(m.map.nodes.some((n: any) => n.proposed || n.removed)).toBe(false);

    await ux(id, 'undo', { edit: m.ux.edits[1].id });
    m = await until(id, quiet);
    expect(existsSync(join(root, `src/screens/${added}.jsx`))).toBe(false);
    expect(m.ux.yours[0].lines).toEqual(mine.lines);
    expect(m.ux.flow.screens.map((s: any) => s.id)).toEqual(['services', 'time', 'details', 'booked', 'full']);
  });

  it('come from Claude too, compared by code, and one can be changed by hand without touching it', async () => {
    const id = await design();
    await ux(id, 'message', { said: 'could this be shorter' });
    let m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    const [turn] = m.ux.edits;
    expect(m.ux.offered).toBe(turn.id);
    expect(turn.files).toEqual([]);
    expect(turn.flows.map((v: any) => v.name)).toEqual(['One page', 'Details later']);
    expect(marks(turn.flows[0].flow)).toEqual({ 'when-and-who': 'new', time: 'gone', details: 'gone', full: 'gone' });
    expect(Object.keys(turn.flows[0].sketches)).toEqual(['when-and-who']);
    expect(marks(turn.flows[1].flow)).toEqual({ details: 'moved' });

    await ux(id, 'flow', { on: 'Details later', do: 'remove', screen: 'full' });
    m = await get(id);
    expect(m.ux.edits[0].flows).toEqual(turn.flows);
    expect(m.ux.yours).toMatchObject([{ name: 'Yours' }]);
    expect(marks(m.ux.yours[0].flow)).toEqual({ details: 'moved', full: 'gone' });
    // What they do to the flow as it is then is another one of theirs, and Claude is told of both.
    await ux(id, 'flow', { do: 'connect', from: 'full', to: 'services' });
    await ux(id, 'message', { flow: 'Yours 2', said: 'is this better?' });
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && !x.job);
    const prompt = asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt;
    expect(prompt).toContain('"Yours 2", which they made on the canvas, on show now:');
    expect(prompt).toContain('"Yours", which they made on the canvas:');
    expect(prompt).toContain('"One page", which you drew:');

    await go(id, 'Details later');
    m = await until(id, (x) => x.ux.edits[2]?.status === 'done' && quiet(x));
    expect([m.ux.yours, m.ux.offered]).toEqual([[], null]);
    expect(ways(m.ux.flow)).toEqual(expect.arrayContaining(['time>booked', 'booked>details']));
    expect(m.ux.edits[0].flows.map((v: any) => [v.name, v.built])).toEqual([['Details later', true]]);
    await ux(id, 'undo', { edit: m.ux.edits[2].id });
    m = await get(id);
    expect([m.ux.yours.length, m.ux.offered, m.ux.edits[0].flows.length]).toEqual([2, turn.id, 2]);
  });

  it('can start from something said at a place in the flow, which Claude is told', async () => {
    const id = await design();
    await ux(id, 'message', { place: { after: 'time', before: 'details' }, said: 'do we need this step?' });
    let m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    expect(m.ux.edits[0]).toMatchObject({ box: null, place: { after: 'time', before: 'details', text: 'between “Pick a time” and “Your details”' }, flows: [] });
    // Another way out of a screen, in the version that is on show.
    await ux(id, 'flow', { do: 'remove', screen: 'full' });
    await ux(id, 'message', { flow: 'Yours', place: { after: 'time', before: null }, said: 'Ask us' });
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && !x.job);
    const prompt = asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt;
    expect(prompt).toContain('- They said it at a place on the canvas: on another way from “Pick a time”.');
    expect(prompt).toContain('the place between “Pick a time” and “Your details”: "do we need this step?"');
    expect(marks(m.ux.edits[1].flows[0].flow)).toEqual({ 'ask-us': 'new', full: 'gone' });
  });

  it('can start from the screens they picked, which Claude gets with their drawings', async () => {
    const id = await design();
    expect((await ux(id, 'message', { picked: ['time', 'nowhere'], said: 'make these one' })).status).toBe(409);
    await ux(id, 'message', { picked: ['details', 'time'], said: 'make these one' });
    let m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    // In the flow's order, whatever they clicked first.
    expect(m.ux.edits[0]).toMatchObject({ box: null, picked: [{ id: 'time', name: 'Pick a time' }, { id: 'details', name: 'Your details' }] });
    expect(marks(m.ux.edits[0].flows[0].flow)).toEqual({ joined: 'new', time: 'gone', details: 'gone' });
    const last = () => asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt;
    expect(last()).toContain('- They picked 2 screens on the canvas: "Pick a time" (`time`), "Your details" (`details`).');
    expect(last()).toContain('`details` "Your details":\n```html');
    expect(last()).not.toContain('`booked` "Booked":\n```html');
    await ux(id, 'message', { said: 'is that better?' });
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && !x.job);
    expect(last()).toContain('- They, about "Pick a time" and "Your details": "make these one"');
  });

  it('tell Claude what it drew comes to, and what in it can\'t be', async () => {
    const base = bookingAgent(root, { asked });
    const id = await design(async (req) => {
      if (req.schema !== DESIGN_REPORT_SCHEMA || req.prompt.includes('at a place on the canvas')) return base(req);
      const draw = (flow: unknown, name = 'Short') => req.draw!([{ name, flow }]);
      expect((await draw({ arrows: [{ from: 'services', to: 'nowhere' }] })).problems[0]).toContain('no screen `nowhere`');
      expect((await draw({ arrows: [{ from: 'services', to: 'time' }], screens: [{ id: 'time', name: 'Time' }] })).problems[0]).toContain('a screen the app has');
      expect((await draw({ arrows: [{ from: 'services', to: 'booked' }] }, 'Yours')).problems[0]).toContain('a version they made');
      expect((await draw({ arrows: [{ from: 'services', to: 'time' }, { from: 'time', to: 'details' }, { from: 'details', to: 'booked' }, { from: 'services', to: 'full' }] })).problems[0]).toContain('nothing in it differs');
      // A screen that is new in another version, by its id.
      const r = await draw({ arrows: [{ from: 'services', to: added }, { from: added, to: 'booked' }] });
      expect(r).toEqual({ problems: [], shown: [expect.stringContaining('Add "Bring a friend" between "Choose a service" and "Booked"; Take out "Pick a time"')] });
      return { output: { concept: 'Like yours, without the rest.' }, sessionId: 's', cost: 0 };
    });
    await ux(id, 'message', friend);
    await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    // Has to be theirs for its name to be taken.
    await ux(id, 'flow', { do: 'remove', screen: 'full' });
    await ux(id, 'message', { said: 'like that, but only that' });
    const m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && !x.job);
    expect(m.ux.edits[1].reply).toBe('Like yours, without the rest.');
    expect(Object.keys(m.ux.edits[1].flows[0].sketches)).toEqual([added]);
  });

  it('are gone when nothing differs any more, or when they are thrown away', async () => {
    const id = await design();
    await ux(id, 'flow', { do: 'connect', from: 'full', to: 'services' });
    expect((await get(id)).ux.yours[0].lines).toEqual(['"Fully booked" leads to "Choose a service"']);
    await ux(id, 'flow', { on: 'Yours', do: 'disconnect', from: 'full', to: 'services' });
    expect((await get(id)).ux.yours).toEqual([]);
    await ux(id, 'flow', { do: 'remove', screen: 'full' });
    await ux(id, 'discard', { flow: 'Yours' });
    expect((await get(id)).ux.yours).toEqual([]);
  });

  it('draw a new screen again when Undo brings it back without its drawing', async () => {
    const base = bookingAgent(root, { asked });
    let late: (() => void) | null = null;
    const id = await design(async (req) => {
      if (req.schema === DRAWINGS_SCHEMA && req.prompt.includes('It isn\'t built') && !late) await new Promise<void>((r) => { late = r; });
      return base(req);
    });
    await ux(id, 'message', friend);
    await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    await ux(id, 'flow', { on: friend.said, do: 'remove', screen: 'full' });
    await ux(id, 'describe', { flow: 'Yours', screen: added, name: friend.said, about: 'at half price' });
    await go(id, 'Yours');
    let m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && !x.ux.yours.length && quiet(x));
    // The first drawing arrives with its version already built: there is nothing to put it on.
    late!();
    await new Promise((r) => setTimeout(r, 100));
    await ux(id, 'undo', { edit: m.ux.edits[1].id });
    m = await until(id, (x) => Object.keys(x.ux.yours[0]?.sketches ?? {}).length);
    expect(m.ux.yours[0].undrawn).toEqual({});
  });

  it('are pictured from the code just built, without waiting for the next look at the files', async () => {
    const id = await design(undefined, true, 60_000);
    await ux(id, 'message', friend);
    await until(id, (x) => x.ux.edits[0]?.status === 'done' && !x.job);
    await go(id, friend.said);
    const m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && !x.job && x.pictures?.state !== 'working' && x.ux.flow.screens.some((s: any) => s.id === added));
    expect(m.pictures).toBeNull();
    expect(await words(m, added)).toContain('Continue');
  });

  it('take a screen out, and don\'t go on about it afterwards', async () => {
    const id = await design();
    await ux(id, 'flow', { do: 'remove', screen: 'details' });
    await go(id, 'Yours');
    const m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && quiet(x));
    expect(existsSync(join(root, 'src/screens/details.jsx'))).toBe(false);
    expect(m.ux.flow.screens.map((s: any) => s.id)).toEqual(['services', 'time', 'booked', 'full']);
    expect(m.ux.live.broken).toEqual({});
  });

  it('refuse what makes no sense, and keep nothing of it', async () => {
    const id = await design();
    expect((await go(id, 'Yours')).status).toBe(404);
    expect((await ux(id, 'message', { place: { after: 'nowhere', before: null }, said: 'Something here' })).status).toBe(409);
    expect((await ux(id, 'flow', { do: 'something' })).status).toBe(400);
    expect((await ux(id, 'flow', { do: 'move', screen: 'full', after: 'booked', before: 'services' })).status).toBe(409);
    expect((await get(id)).ux.yours).toEqual([]);
  });
});

describe('screens drawn from the code', () => {
  /** A design page as it opens: nothing is run. */
  async function drawn(agent: Agent = bookingAgent(root, { asked }), agentEdits = true): Promise<string> {
    server = await startServer({ root, agent, agentEdits, screenTools: { ...tools(taken), find: () => ({ ok: false, reason: 'not a web app' }) } as Tools, live: { every: 20, notice: 0 } });
    const { body } = await call('POST', '/api/maps', { question: 'booking a class' });
    await connect(`&m=${body.id}`);
    await until(body.id, (m) => still(m) && Object.keys(m.ux.drawings?.screens ?? {}).length === 5);
    return body.id;
  }
  const still = (m: any) => m.map && !m.job && !m.pictures;
  const page = async (v: string) => {
    const r = await fetch(`${server!.url}/api/drawings/${v}?t=${server!.token}`);
    return { status: r.status, rules: r.headers.get('content-security-policy') ?? '', html: await r.text() };
  };
  const shown = async (m: any, box: string) => (await page(m.ux.drawings.screens[box].v)).html;

  it('that can\'t be shown are put right by corrections alone, though the page never had them', async () => {
    const scripted = bookingAgent(root, { asked });
    let again = '';
    const id = await drawn(async (req) => {
      if (req.schema === DRAWINGS_SCHEMA && req.prompt.startsWith('Evoke checked')) {
        again = req.prompt;
        const ids = [...new Set([...req.prompt.matchAll(/^- ([\w-]+): /gm)].map((m) => m[1]!))];
        return { output: { screens: ids.map((screen) => ({ screen, edits: [{ find: ' href="/services"', replace: '', all: true }] })) }, sessionId: 's', cost: 0 };
      }
      const r = await scripted(req);
      return req.schema === DRAWINGS_SCHEMA ? { ...r, output: JSON.parse(JSON.stringify(r.output).replaceAll('<a>', '<a href=\\"/services\\">')) } : r;
    });
    expect(again).toContain('isn\'t allowed');
    const set = JSON.parse(readFileSync(join(root, '.evoke/drawings', `${id}.json`), 'utf8')) as { screens: Record<string, { html: string; files: string[] }> };
    expect(Object.keys(set.screens).sort()).toEqual(['booked', 'details', 'full', 'services', 'time']);
    expect(set.screens.services!.html).toContain('<a>Book</a>');
    // What the first try said it was drawn from still holds.
    expect(set.screens.services!.files).toContain('src/app.css');
  });

  it('works for an app that can\'t be run here, a few screens at a time', async () => {
    const id = await drawn();
    const m = await get(id);
    expect(did(DRAWINGS_SCHEMA)).toBe(2);
    expect(taken).toEqual([]);
    expect(m.ux.drawings).toMatchObject({ frame: 'browser', width: 1280, height: 800 });
    expect(await shown(m, 'details')).toContain('Finish booking');
    for (const s of Object.values<any>(m.ux.drawings.screens)) expect(s).toMatchObject({ stale: false, notFound: [] });
    // Kept beside the flow, so opening it again draws nothing.
    expect(existsSync(join(root, `.evoke/drawings/${id}.json`))).toBe(true);
  });

  it('are served so nothing in them can run, and only with the token', async () => {
    const id = await drawn();
    const { v } = (await get(id)).ux.drawings.screens.details;
    const { rules } = await page(v);
    expect(rules).toContain('default-src \'none\'');
    expect(rules).toContain('sandbox allow-same-origin');
    expect(rules).not.toContain('script');
    expect((await fetch(`${server!.url}/api/drawings/${v}`)).status).toBe(401);
    expect((await fetch(`${server!.url}/api/repo-asset?file=src/main.jsx&t=${server!.token}`)).status).toBe(404);
  });

  it('show a change before it is built where Claude draws it, then what was built, and go back with Undo', async () => {
    const base = bookingAgent(root, { asked });
    let build: (() => void) | null = null;
    const id = await drawn(async (req) => {
      if (req.schema !== DESIGN_REPORT_SCHEMA) return base(req);
      expect((await req.draw!([{ name: 'Reserve', screen: 'nowhere', html: '<p>x</p>' }])).problems[0]).toContain('no screen `nowhere`');
      expect((await req.draw!([{ name: 'Reserve', screen: 'details', edits: [{ find: 'not there', replace: 'x' }] }])).problems[0]).toContain('not in the drawing');
      expect((await req.draw!('nonsense')).problems).not.toEqual([]);
      expect((await req.draw!([{ name: 'Reserve', screen: 'details', edits: [{ find: '>Finish booking<', replace: '>Reserve<' }] }])).problems).toEqual([]);
      await new Promise<void>((r) => { build = r; });
      const { output, ...rest } = await base({ ...req, draw: undefined });
      return { ...rest, output: { concept: (output as any).concept } };
    });
    const was = (await get(id)).ux.drawings.screens;
    await ux(id, 'message', { box: 'details', on: { tag: 'button', text: 'Finish booking' }, said: 'make this say Reserve' });
    let m = await until(id, (x) => x.ux.edits[0]?.versions.length && build);
    expect((await page(m.ux.edits[0].versions[0].v)).html).toContain('>Reserve<');
    expect(code('src/screens/details.jsx')).toContain('Finish booking');
    expect(await shown(m, 'details')).toContain('Finish booking');
    build!();
    m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && still(x));
    expect(code('src/screens/details.jsx')).toContain('Reserve');
    // It drew one version of the screen and changed that screen's code: that is how it looks now.
    expect(await shown(m, 'details')).toContain('>Reserve<');
    expect(m.ux.edits[0]).toMatchObject({ drawnBefore: was.details.v, versions: [{ name: 'Reserve', built: true }] });
    expect(m.ux.edits[0].versions[0].sketch).toBeUndefined();
    for (const s of Object.values<any>(m.ux.drawings.screens)) expect(s).toMatchObject({ stale: false, notFound: [] });
    await ux(id, 'undo', { edit: m.ux.edits[0].id });
    m = await get(id);
    expect(m.ux.drawings.screens).toEqual(was);
  });

  it('are as they were when a change couldn\'t be built', async () => {
    const base = bookingAgent(root, { asked });
    const id = await drawn(async (req) => {
      if (req.schema === DESIGN_REPORT_SCHEMA) throw new Error('Claude ran out of room');
      return base(req);
    });
    const was = (await get(id)).ux.drawings;
    await ux(id, 'message', { box: 'details', on: { tag: 'button', text: 'Finish booking' }, said: 'make this say Reserve' });
    const m = await until(id, (x) => x.ux.edits[0]?.status === 'failed' && !x.job);
    expect(m.ux.drawings).toEqual(was);
  });

  it('are drawn again when what was drawn for a change can\'t be used', async () => {
    const base = bookingAgent(root, { asked });
    const id = await drawn(async (req) => {
      const r = await base({ ...req, draw: undefined });
      return req.schema === DESIGN_REPORT_SCHEMA ? { ...r, output: { concept: 'Done.', drawings: { screens: [{ screen: 'details', from: 'a version nobody drew' }] } } } : r;
    });
    await ux(id, 'message', { box: 'details', on: { tag: 'button', text: 'Finish booking' }, said: 'make this say Reserve' });
    const m = await until(id, async (x) => x.ux.edits[0]?.status === 'done' && still(x) && (await shown(x, 'details')).includes('>Reserve<'));
    expect(m.ux.drawings.screens.details.stale).toBe(false);
  });

  it('come in versions to look at and choose from: nothing is written until one is settled on', async () => {
    const id = await drawn();
    const was = (await get(id)).ux.drawings;
    await ux(id, 'message', { box: 'details', said: 'this feels cold' });
    let m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && still(x));
    expect(m.ux.edits[0]).toMatchObject({ files: [], undoable: false, versions: [{ name: 'Warmer', screen: 'details', built: false }, { name: 'Bolder', built: false }] });
    expect(m.ux.edits[0].reply).toContain('Warmer');
    expect((await page(m.ux.edits[0].versions[1].v)).html).toContain('Your details!');
    expect(m.ux.drawings).toEqual(was);
    expect(code('src/screens/details.jsx')).toContain('<h1>Your details</h1>');

    await ux(id, 'message', { box: 'details', showing: 'Warmer', said: 'Go with “Warmer”.' });
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && still(x));
    const prompt = asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt;
    expect(prompt).toContain('On show is your version "Warmer".');
    expect(prompt).toContain('Nearly there: your details</h1>');
    expect(prompt).toContain('- They, about "Your details": "this feels cold"');
    expect(prompt).toContain('You drew "Warmer" of "Your details", "Bolder" of "Your details"');
    expect(code('src/screens/details.jsx')).toContain('Nearly there: your details');
    expect(await shown(m, 'details')).toContain('Nearly there: your details');
    expect(m.ux.edits[0].versions.map((v: any) => v.built)).toEqual([true, false]);
    // Undone, both can be chosen again.
    await ux(id, 'undo', { edit: m.ux.edits[1].id });
    expect((await get(id)).ux.edits[0].versions.map((v: any) => v.built)).toEqual([false, false]);
  });

  it('shown on the way are built once the change is, however Claude says what changed', async () => {
    const id = await drawn();
    await ux(id, 'message', { box: 'details', on: { tag: 'button', text: 'Finish booking' }, said: 'make this say Reserve' });
    const m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && still(x));
    expect(m.ux.edits[0].versions).toMatchObject([{ name: 'Reserve', built: true }]);
    expect(await shown(m, 'details')).toContain('>Reserve<');
  });

  it('that can\'t be shown are sent back once, and what the reply said is kept', async () => {
    const base = bookingAgent(root, { asked });
    let tries = 0;
    const id = await drawn(async (req) => {
      if (req.schema !== DESIGN_REPORT_SCHEMA) return base(req);
      asked.push(req);
      const html = tries++ ? '<div><h1>A new one</h1></div>' : '<script>1</script>';
      return { output: { concept: tries === 1 ? 'Here is one.' : 'Again.', versions: [{ name: 'New', html }] }, sessionId: 's', cost: 0 };
    });
    await ux(id, 'message', { said: 'what could come after this' });
    const m = await until(id, (x) => x.ux.edits[0]?.status === 'done' && still(x));
    expect(tries).toBe(2);
    expect(m.ux.edits[0]).toMatchObject({ reply: 'Here is one.', versions: [{ name: 'New', screen: null }] });
    expect((await page(m.ux.edits[0].versions[0].v)).html).toContain('A new one');
  });

  it('of a new screen change it with what is said about it, or by choosing one', async () => {
    const base = bookingAgent(root, { asked });
    let names = ['With a photo'];
    const id = await drawn(async (req) => {
      if (req.schema !== DESIGN_REPORT_SCHEMA || req.prompt.includes('at a place on the canvas')) return base(req);
      asked.push(req);
      const screen = /They have the screen "Bring a friend" \(`([\w-]+)`\)/.exec(req.prompt)![1]!;
      return { output: { concept: 'Drawn.', versions: names.map((name) => ({ name, screen, edits: [{ find: '</h1>', replace: `</h1><p>${name}</p>` }] })) }, sessionId: 's', cost: 0 };
    });
    const flow = 'Bring a friend';
    await ux(id, 'message', { place: { after: 'time', before: 'details' }, said: flow });
    const made = (x: any) => Object.entries<string>(x.ux.edits[0]?.flows[0]?.sketches ?? {})[0];
    const drawing = async (x: any) => (await page(made(x)![1])).html;
    let m = await until(id, (x) => made(x) && !x.job);
    const [screen] = made(m)!;
    await ux(id, 'message', { box: screen, flow, said: 'add a photo' });
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && !x.job);
    expect(await drawing(m)).toContain('With a photo');
    names = ['A', 'B'];
    await ux(id, 'message', { box: screen, flow, said: 'two more' });
    m = await until(id, (x) => x.ux.edits[2]?.status === 'done' && !x.job);
    expect(await drawing(m)).not.toContain('<p>B</p>');
    expect((await ux(id, 'take', { edit: m.ux.edits[2].id, name: 'B', flow })).status).toBe(202);
    expect(await drawing(await get(id))).toContain('<p>B</p>');
  });

  it('say so when their code is changed elsewhere, and are drawn again when asked', async () => {
    const id = await drawn();
    writeFileSync(join(root, 'src/screens/details.jsx'), code('src/screens/details.jsx').replace('Finish booking', 'Save my seat'));
    await waitFor(async () => events.some((e) => e.type === 'ux' && (e as any).ux.drawings?.screens.details.stale));
    expect((await get(id)).ux.drawings.screens.services.stale).toBe(false);
    expect((await call('POST', `/api/maps/${id}/pictures`, { real: false })).status).toBe(202);
    const m = await until(id, (x) => still(x) && !x.ux.drawings.screens.details.stale);
    expect(await shown(m, 'details')).toContain('Save my seat');
  });

  it('keep the drawing of a new screen once it is built', async () => {
    const id = await drawn();
    await ux(id, 'message', { place: { after: 'time', before: 'details' }, said: 'Bring a friend' });
    let m = await until(id, (x) => x.ux.edits[0]?.flows.length && !x.job);
    const [[added, v]] = Object.entries<string>(m.ux.edits[0].flows[0].sketches) as [[string, string]];
    expect((await page(v)).html).toContain('<h1>Bring a friend</h1>');
    await ux(id, 'message', { flow: 'Bring a friend', go: true, said: 'Go with “Bring a friend”.' });
    m = await until(id, (x) => x.ux.edits[1]?.status === 'done' && still(x));
    expect(asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt).toContain('<h1>Bring a friend</h1>');
    expect(await shown(m, added)).toContain('<h1>Bring a friend</h1>');
    // Undone, the drawing goes with the screen.
    await ux(id, 'undo', { edit: m.ux.edits[1].id });
    await until(id, still);
    expect(Object.keys(JSON.parse(code(`.evoke/drawings/${id}.json`)).screens).sort()).toEqual(['booked', 'details', 'full', 'services', 'time']);
  });

  it('name words that aren\'t in the code, after asking once for them to be put right', async () => {
    const base = bookingAgent(root, { asked });
    const id = await drawn(async (req) => {
      const r = await base(req);
      return req.schema === DRAWINGS_SCHEMA ? { ...r, output: JSON.parse(JSON.stringify(r.output).replace('Finish booking', 'Complete purchase')) } : r;
    });
    expect((await get(id)).ux.drawings.screens.details.notFound).toEqual(['Complete purchase']);
    expect(asked.filter((r) => r.schema === DRAWINGS_SCHEMA && r.prompt.includes('Complete purchase'))).toHaveLength(1);
  });
});

describe('a new flow', () => {
  const start = async (question: string, at = root) => {
    server ??= await startServer({ root: at, agent: bookingAgent(at, { asked }), agentEdits: true, screenTools: { ...tools(taken), find: () => ({ ok: false, reason: 'not a web app' }) } as Tools, live: { every: 20, notice: 0 } });
    const { body } = await call('POST', '/api/maps', { question });
    await connect(`&m=${body.id}`);
    return body.id as string;
  };
  const still = (m: any) => m.map && !m.job && !m.pictures && m.ux.edits.every((e: any) => e.status !== 'working' && e.status !== 'waiting');
  const answered = (m: any) => still(m) && m.ux.edits.length;
  const html = async (v: string) => (await fetch(`${server!.url}/api/drawings/${v}?t=${server!.token}`)).text();

  it('for something the app doesn\'t have is drawn on an empty canvas, in the app\'s own look, and built from there', async () => {
    const first = await start('booking a class');
    await until(first, (m) => still(m) && Object.keys(m.ux.drawings?.screens ?? {}).length === 5);
    const id = await start('Let people invite a friend');
    let m = await until(id, answered);
    expect(m.meta.title).toBe('Inviting a friend');
    // What they typed is the first thing said there, and nothing pretends to be in the code.
    expect(m.ux.edits).toMatchObject([{ said: 'Let people invite a friend', status: 'done' }]);
    expect(m.ux.flow.screens).toEqual([]);
    const [v] = m.ux.edits[0].flows;
    expect(v.flow.screens.map((s: any) => [s.id, s.mark])).toEqual([['invite', 'new'], ['shared', 'new']]);
    expect(v.size).toBeUndefined();
    expect(await html(v.sketches.invite)).toContain('.lede');
    const prompt = asked.find((r) => r.schema === DESIGN_REPORT_SCHEMA)!.prompt;
    expect(prompt).toContain('doesn\'t have yet');
    expect(prompt).not.toContain('- `look`, on a version');
    expect(prompt).toContain(`- \`${first}\` "Booking a class"`);

    await ux(id, 'message', { flow: v.name, go: true, said: `Go with “${v.name}”.` });
    m = await until(id, (x) => still(x) && x.ux.edits.length === 2);
    expect(m.ux.flow.screens.map((s: any) => s.id)).toEqual(['invite', 'shared']);
    expect(await html(m.ux.drawings.screens.invite.v)).toContain('<h1>Invite a friend</h1>');
    expect(m.ux.edits[0].flows[0].built).toBe(true);
    // Undone, it is only a drawing again.
    await ux(id, 'undo', { edit: m.ux.edits[1].id });
    m = await get(id);
    expect(m.ux.flow.screens).toEqual([]);
    expect(existsSync(join(root, 'src/screens/invite.jsx'))).toBe(false);
    expect(await html(m.ux.edits[0].flows[0].sketches.invite)).toContain('Invite a friend');
  });

  it('in an empty project comes in looks of its own, and the one that is built is the app\'s', async () => {
    const at = mkdtempSync(join(tmpdir(), 'evoke-new-'));
    copies.push(at);
    writeFileSync(join(at, 'README.md'), '# An idea\n');
    const id = await start('An app to invite a friend to things', at);
    let m = await until(id, answered);
    // Nothing to read, so nobody is asked to look for screens.
    expect(did(FLOW_SCHEMA)).toBe(0);
    expect(m.meta.title).toBe('Inviting a friend');
    const [calm, loud] = m.ux.edits[0].flows;
    expect(calm.size).toMatchObject({ frame: 'phone' });
    expect(await html(calm.sketches.invite)).toContain('#f4f1ea');
    expect(await html(loud.sketches.invite)).toContain('#ffd84d');
    expect(asked[0]!.prompt).toContain('No Undo yet');

    // Changed by hand, it keeps its look.
    await ux(id, 'flow', { on: 'Loud', do: 'move', screen: 'shared', after: null, before: 'invite' });
    m = await get(id);
    expect(await html(m.ux.yours[0].sketches.invite)).toContain('#ffd84d');

    await ux(id, 'message', { flow: 'Loud', go: true, said: 'Go with “Loud”.' });
    m = await until(id, (x) => still(x) && x.ux.edits.length === 2);
    expect(m.ux.flow.screens.map((s: any) => s.id)).toEqual(['invite', 'shared']);
    expect(m.ux.drawings.frame).toBe('phone');
    expect(await html(m.ux.drawings.screens.invite.v)).toContain('#ffd84d');
    // No git here: it still says what was written, without an Undo.
    expect(m.ux.edits[1].files.length).toBeGreaterThan(0);
    expect(m.ux.edits[1].undoable).toBe(false);
  });

  it('about a part of the app that asks for more than to see it says that first, once its screens are there', async () => {
    const id = await start('Booking should take fewer steps');
    const m = await until(id, answered);
    expect(m.ux.flow.screens).toHaveLength(5);
    expect(m.ux.edits[0]).toMatchObject({ said: 'Booking should take fewer steps', flows: [{ name: 'One page' }, { name: 'Details later' }] });
    const only = await start('Booking a class');
    expect((await until(only, still)).ux.edits).toEqual([]);
  });

  it('can be a whole idea, longer than a title', async () => {
    const idea = `Invite a friend. ${'They both get something for it. '.repeat(20)}`.trim();
    const id = await start(idea);
    const m = await until(id, answered);
    expect(m.map.question.length).toBeLessThanOrEqual(300);
    expect(m.ux.edits[0].said).toBe(idea);
    expect(asked[0]!.prompt).toContain(idea);
  });

  it('can have as many screens as it takes', async () => {
    const at = mkdtempSync(join(tmpdir(), 'evoke-new-'));
    copies.push(at);
    const ids = Array.from({ length: 30 }, (_, i) => `s${i}`);
    const agent: Agent = async () => ({ output: { concept: 'All of it.', versions: [{ name: 'The app', flow: { look: { frame: 'phone', css: '.p{padding:60px 20px}' }, arrows: ids.slice(1).map((to, i) => ({ from: ids[i], to, label: 'goes on' })), screens: ids.map((id) => ({ id, name: `Screen ${id}`, about: 'One of many', html: `<div class="p"><h1>${id}</h1></div>` })) } }] }, sessionId: 's', cost: 0 });
    server = await startServer({ root: at, agent, agentEdits: true });
    const id = await start('A whole app', at);
    const m = await until(id, answered);
    expect(m.ux.edits[0].flows[0].flow.screens).toHaveLength(30);
    expect(Object.keys(m.ux.edits[0].flows[0].sketches)).toHaveLength(30);
    expect(await html(m.ux.edits[0].flows[0].sketches.s0)).toContain('<h1>s0</h1>');
  });

  it('starts as small as one screen, and keeps the drawings that are right when another isn\'t', async () => {
    const at = mkdtempSync(join(tmpdir(), 'evoke-new-'));
    copies.push(at);
    const look = { frame: 'phone', css: '.p{padding:60px 20px}' };
    const page = (t: string) => `<div class="p"><h1>${t}</h1></div>`;
    const replies: unknown[] = [
      { concept: 'One idea.', versions: [{ name: 'Table', flow: { look, screens: [{ id: 'table', name: 'The table', html: page('Table') }] } }] },
      { concept: 'All of it.', versions: [{ name: 'Table', flow: { arrows: [{ from: 'table', to: 'claim', label: 'claims' }, { from: 'claim', to: 'done', label: 'done' }], screens: [
        { id: 'table', name: 'The table' }, { id: 'claim', name: 'Claim', about: 'Say what you bring', html: '<div class="p"><video></video></div>' },
        // Starts from another new screen of the same version.
        { id: 'done', name: 'Done', from: 'table', edits: [{ find: 'Table', replace: 'Thanks' }] },
      ] } }] },
      { concept: 'All of it, put right.', versions: [{ name: 'Table', flow: { arrows: [{ from: 'table', to: 'claim', label: 'claims' }, { from: 'claim', to: 'done', label: 'done' }], screens: [{ id: 'table', name: 'The table' }, { id: 'claim', name: 'Claim', html: page('Claim') }, { id: 'done', name: 'Done' }] } }] },
    ];
    const prompts: string[] = [];
    const between: any[] = [];
    const agent: Agent = async (req) => {
      prompts.push(req.prompt);
      // Its idea first, as a card: only what it is drawn in has to be known by then.
      if (prompts.length === 1) expect((await req.draw!([{ name: 'Table', flow: { look: { frame: 'phone' }, screens: [{ id: 'table', name: 'The table', about: 'Everything there is to bring' }] } }])).problems).toEqual([]);
      if (prompts.length === 3) between.push(...(await get(id)).ux.edits[1].flows);
      return { output: replies[prompts.length - 1], sessionId: 's', cost: 0 };
    };
    server = await startServer({ root: at, agent, agentEdits: true });
    const id: string = await start('A potluck app', at);
    let m = await until(id, answered);
    expect(m.ux.edits[0].flows[0].flow.screens.map((s: any) => s.id)).toEqual(['table']);
    expect(prompts[0]).toContain('## How it should look');
    expect(prompts[0]).toContain('stays empty until');
    await ux(id, 'message', { flow: 'Table', said: 'Draw the rest' });
    m = await until(id, (x) => still(x) && x.ux.edits.length === 2);
    expect(prompts[1]).not.toContain('stays empty until');
    expect(prompts[2]).toContain('`claim`: <video> isn\'t allowed');
    expect(prompts[2]).not.toContain('`done`');
    expect(Object.keys(between[0].sketches)).toEqual(['table', 'done']);
    const v = m.ux.edits[1].flows[0];
    expect(Object.keys(v.sketches)).toEqual(['table', 'claim', 'done']);
    expect(await html(v.sketches.table)).toContain('<h1>Table</h1>');
    expect(await html(v.sketches.done)).toContain('<h1>Thanks</h1>');
    expect(m.ux.edits[1].reply).toBe('All of it.');
  });

  it('is started from another one\'s conversation, and both are in the list', async () => {
    const id = await start('booking a class');
    await until(id, still);
    await ux(id, 'message', { said: 'Work on inviting a friend' });
    const m = await until(id, (x) => still(x) && x.ux.edits[0]?.another);
    const { another } = m.ux.edits[0];
    await until(another.id, answered);
    expect((await get(id)).ux.edits[0].another).toEqual({ id: another.id, name: 'Inviting a friend' });
    expect((await call('GET', '/api/maps')).body.maps.map((x: any) => [x.title, x.ux])).toEqual(expect.arrayContaining([['Booking a class', true], ['Inviting a friend', true]]));
  });
});

describe('pictures they attach', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const attach = async (bytes: Buffer, token = server!.token) => {
    const r = await fetch(`${server!.url}/api/images`, { method: 'POST', headers: { 'x-evoke-token': token }, body: new Uint8Array(bytes) });
    return { status: r.status, body: (await r.json()) as any };
  };

  it('are kept in the project, shown with what was said, and Claude is told where they are', async () => {
    const id = await design();
    const { status, body } = await attach(PNG);
    expect(status).toBe(201);
    expect(readFileSync(join(root, body.file))).toEqual(PNG);
    await ux(id, 'message', { said: 'what do you think of this?', images: [{ file: body.file, name: 'paper `sketch`.png' }] });
    const m = await until(id, (x) => x.ux.edits.at(-1)?.status === 'done');
    expect(m.ux.edits.at(-1).images).toEqual([{ file: body.file, name: 'paper sketch.png' }]);
    // Attaching isn't changing the code.
    expect(m.ux.edits.at(-1).files).toEqual([]);
    const shown = await fetch(`${server!.url}/api/repo-asset?file=${encodeURIComponent(body.file)}&t=${server!.token}`);
    expect(shown.headers.get('content-type')).toBe('image/png');
    const prompt = asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt;
    expect(prompt).toContain(`They attached \`${body.file}\` ("paper sketch.png")`);
    expect(prompt).toContain('src="repo:');
    // Later it can still be told which one was meant; before any were attached, nothing is said about them.
    await ux(id, 'message', { said: 'and now?' });
    await until(id, (x) => x.ux.edits.length === 2 && x.ux.edits[1].status === 'done');
    const next = asked.filter((r) => r.schema === DESIGN_REPORT_SCHEMA).at(-1)!.prompt;
    expect(next).toContain(`what do you think of this? (They attached \`${body.file}\``);
    expect(next).not.toContain('before you answer');
  });

  it('can start a flow, and are said with its first message', async () => {
    server = await startServer({ root, agent: bookingAgent(root, { asked }), agentEdits: true, screenTools: { ...tools(taken), find: () => ({ ok: false, reason: 'not a web app' }) } as Tools, live: { every: 20, notice: 0 } });
    const { body } = await attach(PNG);
    const { body: made } = await call('POST', '/api/maps', { question: 'Booking a class', images: [{ file: body.file, name: 'image.png' }] });
    const m = await until(made.id, (x) => x.ux?.edits.at(-1)?.status === 'done');
    expect(m.ux.edits).toMatchObject([{ said: 'Booking a class', images: [{ file: body.file }] }]);
    expect(asked.find((r) => r.schema === FLOW_SCHEMA)!.prompt).toContain(`They attached \`${body.file}\`.`);
  });

  it('are only pictures, only from here, and only with the token', async () => {
    const id = await design();
    expect((await attach(Buffer.from('<html><script>1</script><svg></svg>'))).status).toBe(415);
    expect((await attach(PNG, 'x'.repeat(server!.token.length))).status).toBe(401);
    expect((await attach(Buffer.concat([PNG, Buffer.alloc(10_000_000)]))).status).toBe(413);
    expect((await attach(Buffer.from('<?xml version="1.0"?>\n<!-- a logo -->\n<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).body.file).toMatch(/\.svg$/);
    for (const file of ['src/main.jsx', '.env', '.evoke/images/../../.env', '.evoke/images/0123456789abcdef.png']) {
      expect((await ux(id, 'message', { said: 'look', images: [{ file, name: 'x' }] })).status).toBe(409);
    }
    expect((await get(id)).ux.edits).toEqual([]);
  });
});
