// Evoke as a Claude Code channel, driven the way Claude Code drives it: an MCP client calls the tools, and the
// test plays Claude by submitting output. No model is called.
import { once } from 'node:events';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createBridge, NEVER_PICKED_UP, NOT_PICKED_UP } from '../src/bridge';
import { createChannel, partsOf } from '../src/channel';
import { CODEX, CODEX_CLIENT } from '../src/host';
import { FLOW_SCHEMA } from '../src/schemas';
import { bookingFlow, copyBooking, removeBooking } from './booking';
import { findChrome } from '../src/chrome';
import { CARE_FLOW, cleanup, copyCareApp, drawn, requestIn, waitFor } from './helpers';

describe('the bridge', () => {
  it('announces a request when nothing is waiting, and hands back output once it reads', async () => {
    const announced: string[] = [];
    const bridge = createBridge({ announce: (r) => announced.push(r.id) });
    const reply = bridge.agent({ prompt: 'Draw it', label: 'Finding the screens', schema: FLOW_SCHEMA, cwd: '/' });
    expect(announced).toEqual(['r1']);
    expect(bridge.next()).toMatchObject({ id: 'r1', label: 'Finding the screens', continues: false });

    const bad = bridge.submit('r1', { screens: 1 });
    expect(bad.ok).toBe(false);
    expect(bridge.submit('r1', JSON.stringify(CARE_FLOW))).toEqual({ ok: true });
    await expect(reply).resolves.toMatchObject({ output: CARE_FLOW, sessionId: 'claude-code', cost: null });
    expect(bridge.outstanding()).toEqual([]);
    expect(bridge.submit('r1', CARE_FLOW).ok).toBe(false);
  });

  it('hands a request to a waiting tool call instead of announcing it, and lets Claude give up', async () => {
    const announced: string[] = [];
    const bridge = createBridge({ announce: (r) => announced.push(r.id) });
    const ac = new AbortController();
    const waiting = bridge.waitForNext(ac.signal);
    const reply = bridge.agent({ prompt: 'Answer', schema: FLOW_SCHEMA, cwd: '/', tools: [], resume: 'claude-code' });
    await expect(waiting).resolves.toMatchObject({ id: 'r1', tools: [], continues: true });
    expect(announced).toEqual([]);
    expect(bridge.fail('r1', 'the code is not there')).toBe(true);
    await expect(reply).rejects.toThrow('the code is not there');
  });

  it('says on the page when no one picks a request up, then gives up instead of waiting forever', async () => {
    const said: string[] = [];
    const bridge = createBridge({ announce: () => {}, nudgeMs: 20, giveUpMs: 60 });
    const reply = bridge.agent({ prompt: 'x', schema: FLOW_SCHEMA, cwd: '/', onProgress: (p) => said.push(p.text) });
    expect(said).toEqual(['Waiting for Claude Code to pick this up']);
    await waitFor(() => said.length === 2);
    expect(said[1]).toBe(NOT_PICKED_UP);
    await expect(reply).rejects.toMatchObject({ message: NEVER_PICKED_UP, unheard: true });
    expect(bridge.outstanding()).toEqual([]);
  });

  it('a request made while the agent is on another says it is next, and waits as usual only once that is done', async () => {
    const said: string[] = [];
    const bridge = createBridge({ announce: () => {}, nudgeMs: 20, giveUpMs: 60 });
    const first = bridge.agent({ prompt: 'x', schema: FLOW_SCHEMA, cwd: '/' });
    expect(bridge.next()).toMatchObject({ id: 'r1' });
    const second = bridge.agent({ prompt: 'y', schema: FLOW_SCHEMA, cwd: '/', onProgress: (p) => said.push(p.text) });
    expect(said).toEqual(['Claude Code is finishing something else first. This is next.']);
    await new Promise((r) => setTimeout(r, 100)); // past both the nudge and giving up
    expect(said).toHaveLength(1);
    expect(bridge.submit('r1', CARE_FLOW)).toEqual({ ok: true });
    await first;
    expect(said[1]).toBe('Waiting for Claude Code to pick this up');
    expect(bridge.next()).toMatchObject({ id: 'r2' });
    await new Promise((r) => setTimeout(r, 80));
    expect(said).toEqual(['Claude Code is finishing something else first. This is next.', 'Waiting for Claude Code to pick this up', 'Claude Code is working on this in your terminal']);
    expect(bridge.submit('r2', CARE_FLOW)).toEqual({ ok: true });
    await expect(second).resolves.toMatchObject({ output: CARE_FLOW });
  });

  it('keeps waiting once Claude has picked a request up', async () => {
    const said: string[] = [];
    const bridge = createBridge({ announce: () => {}, nudgeMs: 20, giveUpMs: 40 });
    const reply = bridge.agent({ prompt: 'x', schema: FLOW_SCHEMA, cwd: '/', onProgress: (p) => said.push(p.text) });
    expect(bridge.next()).toMatchObject({ id: 'r1' });
    expect(said).toEqual(['Waiting for Claude Code to pick this up', 'Claude Code is working on this in your terminal']);
    await new Promise((r) => setTimeout(r, 80));
    expect(said).toHaveLength(2);
    expect(bridge.submit('r1', CARE_FLOW)).toEqual({ ok: true });
    await expect(reply).resolves.toMatchObject({ output: CARE_FLOW });
  });

  it('hands a request to the newest waiting call, leaving an older listener waiting', async () => {
    const bridge = createBridge({ announce: () => {} });
    const older = new AbortController();
    const newer = new AbortController();
    const listener = bridge.waitForNext(older.signal);
    const current = bridge.waitForNext(newer.signal);
    void bridge.agent({ prompt: 'x', schema: FLOW_SCHEMA, cwd: '/' }).catch(() => {});
    await expect(current).resolves.toMatchObject({ id: 'r1' });
    void bridge.agent({ prompt: 'y', schema: FLOW_SCHEMA, cwd: '/' }).catch(() => {});
    await expect(listener).resolves.toMatchObject({ id: 'r2' });
  });

  it('drops a waiting tool call once it stops listening', async () => {
    const announced: string[] = [];
    const bridge = createBridge({ announce: (r) => announced.push(r.id) });
    const ac = new AbortController();
    const waiting = bridge.waitForNext(ac.signal);
    ac.abort();
    await expect(waiting).resolves.toBeNull();
    void bridge.agent({ prompt: 'x', schema: FLOW_SCHEMA, cwd: '/' }).catch(() => {});
    expect(announced).toEqual(['r1']);
  });
});

describe('the channel', () => {
  let root: string;
  let client: Client;
  let channel: ReturnType<typeof createChannel>;
  const opened: string[] = [];
  const pushed: { content: string; meta: Record<string, string> }[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };

  beforeAll(async () => {
    root = copyCareApp();
    channel = createChannel({ root, port: 0, open: (u) => opened.push(u), waitMs: 5000,
      heartbeatMs: 20 });
    client = new Client({ name: 'claude-code-stand-in', version: '0' });
    client.fallbackNotificationHandler = async (n) => {
      if (n.method === 'notifications/claude/channel') pushed.push(n.params as (typeof pushed)[number]);
    };
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([channel.mcp.connect(b), client.connect(a)]);
  });
  afterAll(async () => {
    await client.close();
    await channel.close();
    cleanup();
  });

  it('tells Claude Code it is a channel with tools, and how to use them', async () => {
    expect(client.getServerCapabilities()?.experimental).toHaveProperty('claude/channel');
    expect(client.getInstructions()).toContain('evoke_submit');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['evoke_flow', 'evoke_next', 'evoke_submit', 'evoke_fail', 'evoke_listen', 'evoke_draw', 'evoke_look']);
  });

  let pageUrl = '';
  it('makes a flow in one turn: the first request comes back from evoke_flow, each next one from evoke_submit', async () => {
    const first = await call('evoke_flow', { what: 'looking after a patient' });
    expect(first.isError).toBe(false);
    expect(opened).toHaveLength(1);
    pageUrl = opened[0]!;
    expect(new URL(pageUrl).pathname).toBe('/ux/looking-after-patient');
    expect(first.text).toContain(pageUrl);
    expect(first.text).toContain('## What they want to work on\nlooking after a patient\n');
    expect(first.text).toContain('## Output schema');
    const id = requestIn(first.text);

    const wrong = await call('evoke_submit', { request_id: id, output: { title: 'x' } });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain('Fix these');

    // The flow is on the page now; its screens are drawn next, in the same turn.
    const screens = await call('evoke_submit', { request_id: id, output: CARE_FLOW });
    expect(screens.text).toContain('- `patient` "Patient page"');
    const done = await call('evoke_submit', { request_id: requestIn(screens.text), output: drawn(screens.text) });
    expect(done.text).toContain('The flow for "looking after a patient" is ready');
    expect(done.text).toContain(pageUrl.split('?')[0]);
    expect(done.text).toContain('Its screens are there.');
    expect(done.text).toContain('call evoke_listen');
    expect(pushed).toEqual([]);
  });

  const headers = () => ({ 'x-evoke-token': new URL(pageUrl).searchParams.get('t')!, 'content-type': 'application/json' });
  const api = () => pageUrl.split('?')[0]!.replace('/ux/', '/api/maps/');
  const edits = async () => ((await (await fetch(api(), { headers: headers() })).json()) as { ux: { edits: { said: string; status: string; reply: string }[] } }).ux.edits;
  const answered = async () => (await edits()).filter((e) => e.status === 'done').length;
  const ask = async (said: string) => expect((await fetch(`${api()}/ux/message`, { method: 'POST', headers: headers(), body: JSON.stringify({ said }) })).status).toBe(202);
  /** Hands in an answer and, once it is on the page, cancels the call, which would stay open for what they say next. */
  const handIn = async (req: string, concept: string) => {
    const ac = new AbortController();
    const before = await answered();
    const over = expect(client.callTool({ name: 'evoke_submit', arguments: { request_id: requestIn(req), output: { concept } } }, undefined, { signal: ac.signal })).rejects.toThrow();
    await waitFor(async () => (await answered()) === before + 1);
    await new Promise((r) => setTimeout(r, 50));
    ac.abort();
    await over;
  };

  it('hands what is said on the page to the listening call, keeping it alive meanwhile, and the reply goes back', async () => {
    const progress: number[] = [];
    const listening = client.callTool({ name: 'evoke_listen', arguments: {} }, undefined, {
      onprogress: (p) => progress.push(p.progress),
      timeout: 10_000,
    }) as Promise<{ content: { text: string }[] }>;
    await waitFor(() => progress.length >= 2);
    await ask('Where do they start?');
    const req = (await listening).content.map((c) => c.text).join('\n');
    expect(req).toContain('They said: "Where do they start?"');
    expect(req).toContain('stays open for what they say next');
    expect(pushed).toEqual([]);

    // Handed in, that call stays open, and brings what they say next: no other call just to listen.
    let back = false;
    const submitted = call('evoke_submit', { request_id: requestIn(req), output: { concept: 'On the patient page.' } }).finally(() => { back = true; });
    await waitFor(async () => (await answered()) === 1);
    await new Promise((r) => setTimeout(r, 300));
    expect(back).toBe(false);
    await ask('And after that?');
    const next = await submitted;
    expect(next.text).toContain('They said: "And after that?"');
    expect(next.text).toContain('stays open for what they say next');
    expect(pushed).toEqual([]);
    // What can't be used comes back at once, to be put right.
    expect(await call('evoke_submit', { request_id: requestIn(next.text), output: 'not json' })).toMatchObject({ isError: true });
    await call('evoke_fail', { request_id: requestIn(next.text), reason: 'enough' });
    expect(await waitFor(async () => { const e = await edits(); return e[1]?.status === 'failed' ? e : null; })).toMatchObject([{ reply: 'On the patient page.' }, { reply: 'Claude Code couldn\'t finish this: enough' }]);
  });

  it('returns from a quiet listening call before Claude Code drops it, and stops after enough quiet ones', async () => {
    const quietChannel = createChannel({ root, port: 0, open: () => {}, listenMs: 20, quietListens: 3 });
    const quietClient = new Client({ name: 'claude-code-stand-in', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([quietChannel.mcp.connect(b), quietClient.connect(a)]);
    const listen = async () => ((await quietClient.callTool({ name: 'evoke_listen', arguments: {} })) as { content: { text: string }[] }).content[0]!.text;
    try {
      await quietClient.callTool({ name: 'evoke_flow', arguments: {} });
      expect(await listen()).toContain('Nothing was said on the page yet. Call evoke_listen again');
      expect(await listen()).toContain('Call evoke_listen again');
      expect(await listen()).toContain('stopped listening');
      // Asked to listen again after that, it listens afresh.
      expect(await listen()).toContain('Call evoke_listen again');
    } finally {
      await quietClient.close();
      await quietChannel.close();
    }
  });

  it('ends listening when the person stops Evoke, and doesn\'t listen while it is closed', async () => {
    const own = createChannel({ root, port: 0, open: () => {} });
    const c = new Client({ name: 'claude-code-stand-in', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([own.mcp.connect(b), c.connect(a)]);
    const textOf = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;
    try {
      expect(textOf(await c.callTool({ name: 'evoke_listen', arguments: {} }))).toContain('closed Evoke');
      const opened = new URL(/(http:\S+)/.exec(textOf(await c.callTool({ name: 'evoke_flow', arguments: {} })))![1]!);
      const listening = c.callTool({ name: 'evoke_listen', arguments: {} });
      await new Promise((r) => setTimeout(r, 30));
      const res = await fetch(`${opened.origin}/api/stop`, { method: 'POST', headers: { 'x-evoke-token': opened.searchParams.get('t')!, 'content-type': 'application/json' }, body: '{}' });
      expect(res.status).toBe(200);
      expect(textOf(await listening)).toContain('Don\'t call evoke_listen again');
      expect(textOf(await c.callTool({ name: 'evoke_listen', arguments: {} }))).toContain('closed Evoke');
    } finally {
      await c.close();
      await own.close();
    }
  });

  it('stops listening when Claude Code cancels the call', async () => {
    const ac = new AbortController();
    const listening = client.callTool({ name: 'evoke_listen', arguments: {} }, undefined, { signal: ac.signal });
    await new Promise((r) => setTimeout(r, 30));
    ac.abort();
    await expect(listening).rejects.toThrow();
    // Nothing is listening any more, so what is said now is announced instead of vanishing into the cancelled call.
    await ask('Who writes the notes?');
    await waitFor(() => pushed.length > 0);
    expect(pushed[0]).toMatchObject({ content: expect.stringContaining('Who writes the notes?'), meta: { request_id: expect.stringMatching(/^r\d+$/) } });
    await handIn((await call('evoke_next')).text, 'Staff do.');
    expect((await edits()).at(-1)!.reply).toBe('Staff do.');
    expect((await call('evoke_next')).text).toBe('Nothing is waiting right now.');
  });

  it('lists the flows there are, and opens one', async () => {
    const list = await call('evoke_flow');
    expect(new URL(opened.at(-1)!).pathname).toBe('/');
    expect(list.text).toContain('looking-after-patient  Looking after a patient');
    await call('evoke_flow', { flow: 'looking-after-patient' });
    expect(opened.at(-1)).toBe(pageUrl);
    expect(await call('evoke_flow', { flow: 'nope' })).toMatchObject({ isError: true, text: expect.stringContaining('looking-after-patient ("Looking after a patient")') });
  });
});

describe('the channel in Codex', () => {
  let root: string;
  let client: Client;
  let channel: ReturnType<typeof createChannel>;
  const opened: string[] = [];
  const queued: { thread: string; ticket: string }[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content.map((c) => c.text).join('\n'), isError: !!r.isError };
  };
  let pageUrl = '';

  beforeAll(async () => {
    root = copyCareApp();
    // Parts kept small, so the map's request comes in several.
    channel = createChannel({ root: '/', port: 0,
      queue: { findCommand: async () => 'fake', send: async (_command, thread, ticket) => { queued.push({ thread, ticket }); } },
      open: (u) => opened.push(u), partChars: 3000 });
    client = new Client({ name: CODEX_CLIENT, version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([channel.mcp.connect(b), client.connect(a)]);
  });
  afterAll(async () => {
    await client.close();
    await channel.close();
    cleanup();
  });

  it('gives Codex its tools: no listening, asking from the chat, nothing that needs approval', async () => {
    expect(client.getInstructions()).toContain('In Codex');
    expect(client.getInstructions()).toContain('evoke_say');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(['evoke_flow', 'evoke_next', 'evoke_submit', 'evoke_fail', 'evoke_say', 'evoke_more', 'evoke_question', 'evoke_draw', 'evoke_look']);
    for (const t of tools) expect(t.annotations).toMatchObject({ destructiveHint: false, openWorldHint: false });
    expect(tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name)).toEqual(['evoke_next', 'evoke_more']);
    // Every call returns well inside Codex's tool timeout.
    expect(CODEX.waitMs).toBeLessThanOrEqual(45_000);
  });

  const state = async () => (await (await fetch(pageUrl.split('?')[0]!.replace('/ux/', '/api/maps/'), { headers: { 'x-evoke-token': new URL(pageUrl).searchParams.get('t')! } })).json()) as { agent: { asks: string }; job: { progress: string[] } | null; ux: { edits: { said: string; status: string; reply: string }[] } };

  it('opens the page in the browser, gives a fallback link and splits long requests', async () => {
    const first = await call('evoke_flow', { what: 'looking after a patient', repo: root });
    expect(opened).toHaveLength(1);
    pageUrl = opened[0]!;
    expect(first.text).toContain(pageUrl);
    expect(pageUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/ux\/looking-after-patient\?t=/);
    const id = requestIn(first.text);
    const whole = async (text: string) => {
      const total = Number(/part 1 of (\d+)/.exec(text)?.[1] ?? 1);
      const pages = [text];
      for (let i = 2; i <= total; i++) pages.push((await call('evoke_more', { request_id: requestIn(text) })).text);
      return pages;
    };
    const pages = await whole(first.text);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.at(-1)).toContain('This is the last part.');
    expect(pages.join('\n')).toContain('## Output schema');
    expect(pages.at(-1)!.trimEnd().endsWith('}')).toBe(true);
    for (const p of pages.slice(1)) expect(p.length).toBeLessThan(3200);
    expect((await call('evoke_more', { request_id: id, part: pages.length + 1 })).isError).toBe(true);

    const screens = await call('evoke_submit', { request_id: id, output: CARE_FLOW });
    const done = await call('evoke_submit', { request_id: requestIn(screens.text), output: drawn((await whole(screens.text)).join('\n')) });
    expect(done.text).toContain('is ready');
    expect(done.text).not.toContain('evoke_listen');
    expect((await state()).agent).toEqual({ name: 'Codex', asks: 'chat' });
  });

  it('takes what is said in the Codex chat to the page, in the same turn', async () => {
    // No URL given: the flow whose page was opened last, or the last one worked on.
    const req = await call('evoke_say', { said: 'Where do the notes go?' });
    expect(req.text).toContain('They said: "Where do the notes go?"');
    const done = await call('evoke_submit', { request_id: requestIn(req.text), output: { concept: 'Under the patient.' } });
    expect(done.text).toContain('the page shows it');
    expect(done.text).not.toContain('evoke_listen');
    expect((await state()).ux.edits.at(-1)).toMatchObject({ said: 'Where do the notes go?', status: 'done', reply: 'Under the patient.' });
    // With the page's URL, the flow it shows.
    const again = await call('evoke_say', { said: 'And the leads?', url: pageUrl });
    expect(again.text).toContain('They said: "And the leads?"');
    await call('evoke_fail', { request_id: requestIn(again.text), reason: 'test' });
  });

  it('never listens, and says when nothing is waiting', async () => {
    expect((await call('evoke_listen')).isError).toBe(true);
    await waitFor(async () => (await call('evoke_next')).text === 'Nothing is waiting right now.');
  });

  it('pairs an open page, and delivers what is said there once by ticket', async () => {
    const thread = 'bbbbbbbb-1234-4321-abcd-123456789abc';
    const url = new URL(pageUrl);
    const headers = { 'x-evoke-token': url.searchParams.get('t')!, 'content-type': 'application/json' };
    const ws = new WebSocket(`ws://${url.host}/ws${url.search}`);
    try {
      await once(ws, 'open');
      const changed = once(ws, 'message');
      await call('evoke_flow', { repo: root, flow: 'looking-after-patient', thread_id: thread });
      expect(opened).toEqual([pageUrl, pageUrl]);
      expect(JSON.parse(String((await changed)[0]))).toEqual({ type: 'agent', agent: { name: 'Codex', asks: 'page' } });
      expect((await state()).agent.asks).toBe('page');
      // Opened from another chat since: that one gets it.
      const latestThread = 'aaaaaaaa-1234-4321-abcd-123456789abc';
      expect((await call('evoke_flow', { repo: root, thread_id: latestThread })).isError).toBe(false);
      const said = 'Make the notes bigger';
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        expect((await fetch(`${url.origin}/api/maps/looking-after-patient/ux/message`, { method: 'POST', headers, body: JSON.stringify({ said }) })).status).toBe(202);
        await vi.advanceTimersByTimeAsync(30_000);
        expect((await state()).job!.progress.at(-1)).toBe('Waiting for Codex. If the chat is idle, say “carry on with Evoke” there.');
      } finally {
        vi.useRealTimers();
      }
      const { ticket } = await waitFor(() => queued[0]);
      expect(queued).toEqual([{ thread: latestThread, ticket }]);
      expect((await call('evoke_next', { ticket: 'another-session/r1' })).text).toContain('already been handled or expired');
      const work = await call('evoke_next', { ticket });
      expect(work.text).toContain(said);
      expect((await call('evoke_next', { ticket })).text).toContain('already been handled or expired');
      await call('evoke_submit', { request_id: requestIn(work.text), output: { concept: 'They are bigger.' } });
      expect((await state()).ux.edits.at(-1)!.reply).toBe('They are bigger.');
      // Said in the paired chat instead, it is that chat's turn already: nothing is queued.
      const typed = await call('evoke_say', { url: pageUrl, said: 'Thanks' });
      await call('evoke_submit', { request_id: requestIn(typed.text), output: { concept: 'Sure.' } });
      expect(queued).toHaveLength(1);
    } finally {
      ws.close();
    }
  });

  it('directs a chat with a thread ID but no compatible CLI to talk in the chat', async () => {
    const send = vi.fn();
    const fallback = createChannel({ root, port: 0, open: () => {}, queue: { findCommand: async () => null, send } });
    const c = new Client({ name: CODEX_CLIENT, version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
      await Promise.all([fallback.mcp.connect(b), c.connect(a)]);
      const r = await c.callTool({ name: 'evoke_flow', arguments: { thread_id: 'aaaaaaaa-1234-4321-abcd-123456789abc' } });
      const message = (r.content as { text: string }[])[0]!.text;
      expect(message).toContain('pass each on with evoke_say');
      expect(message).not.toMatch(/queue/i);
      const url = new URL(message.match(/http:\/\/\S+/)![0]);
      const page = await (await fetch(url.origin + '/api/maps', { headers: { 'x-evoke-token': url.searchParams.get('t')! } })).json() as { agent: { asks: string; whyChat?: string } };
      expect(page.agent.asks).toBe('chat');
      expect(page.agent.whyChat).toContain('couldn\'t find Codex 0.149.0 or later');
      expect(message).toContain('couldn\'t find Codex 0.149.0 or later');
      expect(send).not.toHaveBeenCalled();
    } finally {
      await c.close();
      await fallback.close();
    }
  });

  it('never pairs a Codex too old to take queued turns, and says which version it needs', async () => {
    const findCommand = vi.fn(async () => 'fake');
    const old = createChannel({ root, port: 0, open: () => {}, queue: { findCommand, send: vi.fn() } });
    const c = new Client({ name: CODEX_CLIENT, version: '0.139.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    try {
      await Promise.all([old.mcp.connect(b), c.connect(a)]);
      const r = await c.callTool({ name: 'evoke_flow', arguments: { thread_id: 'aaaaaaaa-1234-4321-abcd-123456789abc' } });
      const message = (r.content as { text: string }[]).map((x) => x.text).join('\n');
      expect(message).toContain('pass each on with evoke_say');
      expect(message).toContain('Their Codex is 0.139.0, and talking on the page needs Codex 0.149.0 or later');
      expect(findCommand).not.toHaveBeenCalled();
      const url = new URL(message.match(/http:\/\/\S+/)![0]);
      const page = await (await fetch(url.origin + '/api/maps', { headers: { 'x-evoke-token': url.searchParams.get('t')! } })).json() as { agent: { asks: string; whyChat?: string } };
      expect(page.agent.asks).toBe('chat');
      expect(page.agent.whyChat).toBe('Talking to Codex here needs Codex 0.149.0 or later, and this is Codex 0.139.0. Update Codex and restart it to do that.');
    } finally {
      await c.close();
      await old.close();
    }
  });

  it('tells the person to carry on in the chat when work started on the page has nobody to pick it up', async () => {
    const said: string[] = [];
    const bridge = createBridge({ announce: () => {}, host: () => CODEX, nudgeMs: 10 });
    void bridge.agent({ prompt: 'x', schema: FLOW_SCHEMA, cwd: '/', onProgress: (p) => said.push(p.text) }).catch(() => {});
    await waitFor(() => said.length === 2);
    expect(said).toEqual([CODEX.waiting, CODEX.notPickedUp]);
    expect(said[1]).toContain('carry on with Evoke');
    bridge.fail('r1', 'done');
  });
});

describe('cutting a request into parts', () => {
  it('cuts at line ends, and cuts a line only when it is longer than a part', () => {
    const t = ['a'.repeat(5), 'b'.repeat(5), 'c'.repeat(12), 'd'].join('\n');
    const parts = partsOf(t, 11);
    expect(parts).toEqual(['aaaaa\nbbbbb', 'ccccccccccc', 'c\nd']);
    expect(parts.every((p) => p.length <= 11)).toBe(true);
    expect(partsOf('short', 100)).toEqual(['short']);
  });
});

describe('a flow from the chat', () => {
  it('opens at its own address, takes changes as requests, and says little when they are done', async () => {
    const root = copyBooking();
    const opened: string[] = [];
    const channel = createChannel({ root, port: 0, open: (u) => opened.push(u), waitMs: 5000, heartbeatMs: 20 });
    const client = new Client({ name: 'claude-code-stand-in', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([channel.mcp.connect(b), client.connect(a)]);
    const call = async (name: string, args: Record<string, unknown> = {}) => ((await client.callTool({ name, arguments: args })) as { content: { text: string }[] }).content.map((c) => c.text).join('\n');
    try {
      const first = await call('evoke_flow', { what: 'booking a class' });
      expect(first).toContain('booking a class');
      const ready = await call('evoke_submit', { request_id: requestIn(first), output: bookingFlow(root) });
      expect(ready).toContain('design page');
      expect(opened[0]).toMatch(/\/ux\/[a-z0-9-]+\?t=/);

      const url = new URL(opened[0]!);
      const post = (what: string, body: object) => fetch(`${url.origin}/api/maps/${url.pathname.split('/')[2]}/ux/${what}`, { method: 'POST', headers: { 'x-evoke-token': url.searchParams.get('t')!, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const drawn = (id: string) => ({ screen: id, html: `<div class="p"><h1 data-sample>${id}</h1><button data-sample>Add</button></div>`, files: ['src/main.jsx'] });
      const ids = (text: string) => [...text.matchAll(/^- `([\w-]+)` "/gm)].map((m) => m[1]!);
      // Nothing to draw on for a request that isn't about one of the page's messages.
      expect(await call('evoke_draw', { request_id: requestIn(ready), versions: [{ name: 'x', html: '<p>x</p>' }] })).toContain('no canvas');
      const more = await call('evoke_submit', { request_id: requestIn(ready), output: { look: { frame: 'browser', css: '.p{padding:20px}' }, screens: ids(ready).slice(0, 3).map(drawn) } });
      await call('evoke_submit', { request_id: requestIn(more), output: { screens: ids(more).map(drawn) } });

      const listening = call('evoke_listen');
      await post('message', { box: 'details', on: { tag: 'button', text: 'Add' }, said: 'make it bigger' });
      const work = await listening;
      expect(work).toContain('They said: "make it bigger"');
      expect(work).toContain('evoke_draw');
      const draw = (versions: unknown) => call('evoke_draw', { request_id: requestIn(work), versions });
      expect(await draw([{ name: 'Bigger', screen: 'details', edits: [{ find: 'nope', replace: 'x' }] }])).toContain('not in the drawing');
      expect(await draw([{ name: 'Bigger', screen: 'details', edits: [{ find: '<button data-sample>', replace: '<button data-sample style="font-size:30px">' }] }])).toContain('on the canvas');
      // What it drew, as a picture (with no browser on the machine, it is told so and goes on without).
      const see = async (args: object) => ((await client.callTool({ name: 'evoke_look', arguments: { request_id: requestIn(work), ...args } })) as { content: { type: string; text?: string; data?: string }[] }).content;
      expect((await see({ version: 'Smaller' }))[0]!.text).toContain('Versions there are: "Bigger"');
      const seen = await see({ version: 'Bigger' });
      if (findChrome()) {
        expect(seen.map((c) => c.type)).toEqual(['text', 'image']);
        const png = Buffer.from(seen[1]!.data!, 'base64');
        expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1280, 800]);
        expect((await see({ screens: ['details'] })).map((c) => c.type)).toEqual(['text', 'image']);
      } else expect(seen[0]!.text).toContain('no Chrome');
      const page = await (await fetch(`${url.origin}/api/maps/${url.pathname.split('/')[2]}`, { headers: { 'x-evoke-token': url.searchParams.get('t')! } })).json() as { ux: { edits: { status: string; versions: { name: string; v: string }[] }[] } };
      expect(page.ux.edits[0]).toMatchObject({ status: 'working', versions: [{ name: 'Bigger' }] });
      const done = call('evoke_submit', { request_id: requestIn(work), output: { concept: 'It is bigger.' } });
      await new Promise((r) => setTimeout(r, 300));
      await post('message', { said: 'and the title?' });
      const next = await done;
      expect(next).toContain('They said: "and the title?"');
      await call('evoke_fail', { request_id: requestIn(next), reason: 'enough' });
      expect(await draw([{ name: 'Late', screen: 'details', html: '<p>x</p>' }])).toContain('answered already');

      // Without a part of the app: the page asks. What isn't in the app comes straight back as the first thing said.
      const asks = await call('evoke_flow');
      expect(asks).toContain('asks what they want to work on');
      expect(asks).toContain('evoke_listen');
      expect(new URL(opened.at(-1)!).pathname).toBe('/');
      const look = await call('evoke_flow', { what: 'gift cards' });
      const flow = { screens: [], arrows: [], title: 'Gift cards' };
      expect(await call('evoke_submit', { request_id: requestIn(look), output: flow })).toContain('They said: "gift cards"');
    } finally {
      await client.close();
      await channel.close();
      removeBooking(root);
    }
  });
});
