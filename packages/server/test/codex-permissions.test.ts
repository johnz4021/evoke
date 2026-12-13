// Codex's permission prompts on the map. Codex holds its own prompt back while the hook waits, so these check both that
// the page's answer reaches it, and that it is let go whenever the map isn't the place to ask. The client plays Codex
// calling the plugin's hook; the open page is a real WebSocket.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { Asking } from '../src/agent';
import { createChannel } from '../src/channel';
import { describeCodexAsk } from '../src/hosts/codex-permissions';
import { PERMISSION_TOOL } from '../src/hosts/permissions';
import { cleanup, copyCareApp, waitFor } from './helpers';

const plugin = fileURLToPath(new URL('../../../plugin/', import.meta.url));
const CHAT = '01a262fd-abd5-73c0-840a-3df2fb728c9a';

describe('what the page is asked to approve for Codex', () => {
  const patch = (body: string, cwd = '/repo') => describeCodexAsk('apply_patch', { command: `*** Begin Patch\n${body}\n*** End Patch` }, cwd);

  it('shows the command, why, where it runs, and that it can leave the sandbox', () => {
    expect(describeCodexAsk('Bash', { command: 'npm test', description: 'Run the tests' }, '/repo')).toEqual({
      what: 'run a command', detail: 'npm test', why: 'Run the tests', where: '/repo', scope: 'If you allow it, it can run outside Codex\'s sandbox.',
    });
    expect(describeCodexAsk('mcp__db__drop', { table: 'users' }, '/repo')).toEqual({ what: 'use drop (db)', detail: '{\n  "table": "users"\n}' });
  });

  it('shows a patch as the change it makes, and the folder its paths start from', () => {
    expect(patch('*** Update File: src/a.ts\n@@\n same\n-one\n+two')).toEqual({
      what: 'edit src/a.ts', detail: '*** Update File: src/a.ts\n@@\n same\n- one\n+ two', where: '/repo', scope: 'If you allow it, it can write outside the project.',
    });
    expect(patch('*** Add File: a.ts\n+x', '/other')!.where).toBe('/other');
    expect(patch('*** Delete File: a.ts')!.what).toBe('delete a.ts');
    expect(patch('*** Add File: a.ts\n+x\n*** Delete File: b.ts')!.what).toBe('edit 2 files');
  });

  it('leaves to Codex whatever it couldn\'t show all of', () => {
    expect(describeCodexAsk('Bash', { description: 'No command' }, '/repo')).toBeNull();
    expect(describeCodexAsk('Bash', { command: 'ls', network: true }, '/repo')).toBeNull(); // something this doesn't know how to show
    expect(describeCodexAsk('Bash', { command: 'ls' }, undefined)).toBeNull();
    expect(describeCodexAsk('Bash', { command: 'ls', description: 'x'.repeat(301) }, '/repo')).toBeNull();
    expect(describeCodexAsk('Bash', { command: 'x'.repeat(20_001) }, '/repo')).toBeNull();
    expect(describeCodexAsk('Bash', 'ls', '/repo')).toBeNull();
    expect(describeCodexAsk('something_new', { command: 'ls' }, '/repo')).toBeNull();
    expect(describeCodexAsk('apply_patch', { command: 'not a patch' }, '/repo')).toBeNull();
    expect(patch('@@\n+no file')).toBeNull();
    expect(patch(`*** Add File: a.ts\n+${'x'.repeat(20_000)}`)).toBeNull();
  });
});

describe('Codex\'s permission prompts on the map', () => {
  const closers: (() => unknown)[] = [];
  afterEach(async () => {
    for (const c of closers.splice(0).reverse()) await c();
    cleanup();
  });

  async function start(o: { askWaitMs?: number; pageHiddenMs?: number } = {}) {
    const opened: string[] = [];
    const root = copyCareApp();
    const channel = createChannel({ root, workDir: join(root, '.illuminate', 'work'), port: 0, open: (u) => opened.push(u), waitMs: 3000, pageGoneMs: 150, afterLastTabMs: 60_000, queue: { findCommand: async () => null, send: async () => {} }, ...o });
    const client = new Client({ name: 'codex-mcp-client', version: '0.173.0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([channel.mcp.connect(b), client.connect(a)]);
    closers.push(() => channel.close(), () => client.close());
    const tool = (name: string, args: Record<string, unknown> = {}, from: { thread?: string; turn?: string; signal?: AbortSignal; auto?: boolean } = {}) =>
      client.callTool({ name, arguments: args, _meta: { threadId: from.thread ?? CHAT, 'x-codex-turn-metadata': { turn_id: from.turn ?? 't-1', auto_review_enabled: from.auto ?? false } } }, undefined, { signal: from.signal, timeout: 10_000 })
        .then((r) => (r as { content: { text: string }[] }).content.map((c) => c.text).join('\n'));
    const hook = (input: unknown = { command: 'npm test' }, from: { thread?: string; turn?: string; signal?: AbortSignal; tool?: string } = {}) =>
      tool(PERMISSION_TOOL, { tool: from.tool ?? 'Bash', input, cwd: '/repo', session: from.thread ?? CHAT, turn: from.turn ?? 't-1' }, from);
    const request = /illuminate request (r\d+)/.exec(await tool('illuminate_map', { question: 'What happens when a patient converts?' }))![1]!;
    const page = new URL(opened[0]!);
    const t = page.searchParams.get('t')!;
    const mapId = page.pathname.split('/').pop()!;
    const headers = { 'x-illuminate-token': t, 'content-type': 'application/json' };
    const job = async () => ((await (await fetch(`${page.origin}/api/maps/${mapId}`, { headers })).json()) as { job: { asking?: Asking[]; progress: string[] } | null }).job;
    const asking = async () => (await job())?.asking ?? [];
    const asked = () => waitFor(async () => (await asking())[0]);
    const answer = (ask: string, allow: unknown) => fetch(`${page.origin}/api/maps/${mapId}/permission`, { method: 'POST', headers, body: JSON.stringify({ ask, allow }) });
    const openPage = async (map = mapId, view = 'in view') => {
      const ws = new WebSocket(`${page.origin.replace('http', 'ws')}/ws?t=${t}&m=${map}`, { origin: page.origin });
      await new Promise((r, no) => { ws.on('open', r); ws.on('error', no); });
      ws.send(view);
      closers.push(() => ws.close());
      return ws;
    };
    const ask = (question: string) => fetch(`${page.origin}/api/maps`, { method: 'POST', headers, body: JSON.stringify({ question }) });
    return { client, tool, hook, request, job, asking, asked, answer, openPage, ask };
  }

  it('sends the page\'s answer back to Codex, and keeps the tool out of its list', async () => {
    const s = await start();
    await s.openPage();
    expect((await s.client.listTools()).tools.map((x) => x.name)).not.toContain(PERMISSION_TOOL);
    const yes = s.hook();
    const a = await s.asked();
    expect(a).toMatchObject({ what: 'run a command', detail: 'npm test', where: '/repo', handTo: 'Codex' });
    expect((await s.answer(a.id, 'yes')).status).toBe(400);
    expect((await s.answer(a.id, true)).status).toBe(200);
    expect(JSON.parse(await yes).hookSpecificOutput.decision).toEqual({ behavior: 'allow' });
    expect(await s.asking()).toEqual([]);
    const no = s.hook();
    await s.answer((await s.asked()).id, false);
    expect(JSON.parse(await no).hookSpecificOutput.decision).toMatchObject({ behavior: 'deny', message: expect.stringContaining('said no') });
  });

  it('keeps two prompts apart', async () => {
    const s = await start();
    await s.openPage();
    const first = s.hook({ command: 'one' });
    const second = s.hook({ command: 'two' });
    await waitFor(async () => (await s.asking()).length === 2);
    const two = (await s.asking()).find((a) => a.detail === 'two')!;
    await s.answer(two.id, true);
    expect(await second).toContain('allow');
    expect((await s.asking()).map((a) => a.detail)).toEqual(['one']);
    await s.answer((await s.asked()).id, false);
    expect(await first).toContain('deny');
  });

  it('hands it to Codex when the person would rather answer there, and says so on the map', async () => {
    const s = await start();
    await s.openPage();
    const call = s.hook();
    expect((await s.answer((await s.asked()).id, null)).status).toBe(200);
    expect(await call).toBe('{}');
    expect(await s.asking()).toEqual([]);
    expect((await s.job())!.progress.at(-1)).toBe('Codex asked in its own window to run a command');
  });

  it('lets Codex ask at once when no page is open on this map, and soon after it closes', async () => {
    const s = await start();
    expect(await s.hook()).toBe('{}');
    await s.openPage('another-map');
    expect(await s.hook()).toBe('{}');
    const ws = await s.openPage();
    const call = s.hook();
    await s.asked();
    ws.close();
    expect(await call).toBe('{}');
    expect(await s.asking()).toEqual([]);
  });

  it('lets Codex ask when nobody answers', async () => {
    const s = await start({ askWaitMs: 300 });
    await s.openPage();
    expect(await s.hook()).toBe('{}');
    expect(await s.asking()).toEqual([]);
  });

  it('leaves what another chat, or a later turn, asks to Codex', async () => {
    const s = await start();
    await s.openPage();
    expect(await s.hook(undefined, { thread: '01a262fd-ed09-7f31-9020-c5dd32b90b79' })).toBe('{}');
    expect(await s.hook(undefined, { turn: 't-2' })).toBe('{}');
    expect((await s.job())!.progress.join()).not.toContain('its own window');
    // Carried on with illuminate in that turn: now it is on this map's work.
    await s.tool('illuminate_next', {}, { turn: 't-2' });
    const call = s.hook(undefined, { turn: 't-2' });
    await s.answer((await s.asked()).id, true);
    expect(await call).toContain('allow');
  });

  it('leaves it to Codex when two requests are in hand in the same turn, since the hook doesn\'t say which it is for', async () => {
    const s = await start();
    await s.openPage();
    expect((await s.ask('Who sends the nightly email?')).ok).toBe(true);
    await waitFor(async () => /illuminate request r2/.test(await s.tool('illuminate_next')));
    expect(await s.hook()).toBe('{}');
    await s.tool('illuminate_fail', { request_id: 'r2', reason: 'not now' });
    const call = s.hook();
    await s.answer((await s.asked()).id, true);
    expect(await call).toContain('allow');
  });

  it('only moves to a later turn when the request is handed over again, and never to another chat', async () => {
    const s = await start();
    await s.openPage();
    await s.tool('illuminate_more', { request_id: 'r99' }, { turn: 't-2' });
    await s.tool('illuminate_open', {}, { turn: 't-2' });
    expect(await s.hook(undefined, { turn: 't-2' })).toBe('{}');
    const other = { thread: '01a262fd-ed09-7f31-9020-c5dd32b90b79', turn: 't-9' };
    expect(await s.tool('illuminate_next', {}, other)).toContain(`illuminate request ${s.request}`);
    expect(await s.hook(undefined, other)).toBe('{}');
  });

  it('stays out of it when Codex reviews its own prompts (auto review)', async () => {
    const s = await start();
    await s.openPage();
    await s.tool('illuminate_next', {}, { turn: 't-2', auto: true });
    expect(await s.hook(undefined, { turn: 't-2' })).toBe('{}');
    expect(await s.asking()).toEqual([]);
    expect((await s.job())!.progress.join()).not.toContain('own window');
    // Turned off again: the next turn's prompts are the person's.
    await s.tool('illuminate_next', {}, { turn: 't-3' });
    const call = s.hook(undefined, { turn: 't-3' });
    await s.answer((await s.asked()).id, true);
    expect(await call).toContain('allow');
  });

  it('lets Codex ask when the map stays out of view', async () => {
    const s = await start({ pageHiddenMs: 400 });
    const ws = await s.openPage(undefined, 'out of view');
    const call = s.hook();
    await s.asked(); // there for someone who comes straight back
    expect(await call).toBe('{}');
    ws.send('in view');
    const again = s.hook();
    const a = await s.asked();
    await new Promise((r) => setTimeout(r, 700));
    expect((await s.answer(a.id, true)).status).toBe(200);
    expect(await again).toContain('allow');
  });

  it('never asks the page to approve what it can\'t show whole', async () => {
    const s = await start();
    await s.openPage();
    expect(await s.hook({ command: 'x'.repeat(20_001) })).toBe('{}');
    expect(await s.hook('not an object')).toBe('{}');
    expect(await s.asking()).toEqual([]);
  });

  it('stops asking when Codex is interrupted, or the work is handed in', async () => {
    const s = await start();
    await s.openPage();
    const ac = new AbortController();
    const stopped = s.hook(undefined, { signal: ac.signal }).catch(() => 'cancelled');
    await s.asked();
    ac.abort();
    expect(await stopped).toBe('cancelled');
    await waitFor(async () => !(await s.asking()).length);
    const call = s.hook();
    await s.asked();
    await s.tool('illuminate_fail', { request_id: s.request, reason: 'stopping here' });
    expect(await call).toBe('{}');
    expect(await s.hook()).toBe('{}');
  });
});

describe('the Codex plugin\'s hook', () => {
  it('calls the tool illuminate answers, and Codex waits for it longer than the map does', () => {
    const read = (f: string) => JSON.parse(readFileSync(join(plugin, f), 'utf8'));
    const manifest = read('.codex-plugin/plugin.json');
    const servers = read(manifest.mcpServers).mcpServers;
    const { hooks } = read(manifest.hooks);
    expect(Object.keys(hooks)).toEqual(['PermissionRequest', 'PreToolUse', 'PostToolUse', 'Stop', 'Interrupt', 'SubagentStart', 'SubagentStop']);
    const [hook] = hooks.PermissionRequest[0].hooks;
    expect(hook).toMatchObject({ type: 'mcp_tool', tool: PERMISSION_TOOL });
    // Codex wants the server's own name here, and stops at the shorter of the two limits.
    expect(Object.keys(servers)).toContain(hook.server);
    expect(Math.min(hook.timeout, servers[hook.server].tool_timeout_sec)).toBeGreaterThan(5 * 60);
    // Codex gives neither of these to this hook, and one missing value fails it.
    expect(JSON.stringify(hook.input)).not.toMatch(/agent_id|tool_use_id/);
  });
});
