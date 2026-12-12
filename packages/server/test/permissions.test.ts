// Claude Code's permission prompts on the map: what the page is shown, that its answer reaches the hook, and that it
// stops asking once the prompt was answered in the terminal. The client plays Claude Code calling the plugin's hooks.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Asking } from '../src/agent';
import { createChannel } from '../src/channel';
import { describeAsk, PERMISSION_TOOL, WAITING_TOOL } from '../src/hosts/permissions';
import { cleanup, copyCareApp, waitFor } from './helpers';

const plugin = fileURLToPath(new URL('../../../plugin/', import.meta.url));

describe('what the page is asked to approve', () => {
  it('shows the command or the change itself', () => {
    expect(describeAsk('Bash', { command: 'npm test', description: 'Run the tests' }, '/repo')).toEqual({ what: 'run a command', detail: 'npm test', why: 'Run the tests' });
    expect(describeAsk('Bash', { command: 'ls', dangerouslyDisableSandbox: true }, '/repo').what).toBe('run a command outside its sandbox');
    expect(describeAsk('Edit', { file_path: '/repo/src/a.ts', old_string: 'one', new_string: 'two\nthree' }, '/repo')).toEqual({ what: 'edit src/a.ts', detail: '- one\n+ two\n+ three' });
    expect(describeAsk('Write', { file_path: '/elsewhere/a.ts', content: 'x' }, '/repo').what).toBe('write /elsewhere/a.ts');
    expect(describeAsk('mcp__db__drop_table', { table: 'users' }, '/repo')).toEqual({ what: 'use drop_table (db)', detail: '{\n  "table": "users"\n}' });
  });

  it('writes out characters that hide or reorder text', () => {
    expect(describeAsk('Bash', { command: 'echo ok‮​ # fine\tthen\r\x1b[2K' }, '/repo').detail).toBe('echo ok⟨U+202E⟩⟨U+200B⟩ # fine\tthen⟨U+000D⟩⟨U+001B⟩[2K');
  });

  it('leaves questions, and anything too long to show whole, to the terminal', () => {
    expect(describeAsk('AskUserQuestion', { questions: [] }, '/repo')).toEqual({ what: 'ask you something', inTerminal: true });
    expect(describeAsk('Bash', { command: 'x'.repeat(20_001) }, '/repo')).toEqual({ what: 'run a command', inTerminal: true });
  });
});

describe('permission prompts on the map', () => {
  let client: Client;
  let channel: ReturnType<typeof createChannel>;
  let home: string;
  let dir: string;
  let page: URL;
  let mapId: string;
  let request: string;

  const tool = (name: string, args: Record<string, unknown> = {}, signal?: AbortSignal) =>
    client.callTool({ name, arguments: args }, undefined, { signal, timeout: 10_000 }).then((r) => (r as { content: { text: string }[] }).content.map((c) => c.text).join('\n'));
  const hook = (toolName: string, input: unknown, agent = '', signal?: AbortSignal) =>
    tool(PERMISSION_TOOL, { tool: toolName, input: JSON.stringify(input), cwd: '/repo', session: 's-1', agent }, signal);
  const headers = () => ({ 'x-illuminate-token': page.searchParams.get('t')!, 'content-type': 'application/json' });
  const asking = async (): Promise<Asking[]> =>
    ((await (await fetch(`${page.origin}/api/maps/${mapId}`, { headers: headers() })).json()) as { job: { asking?: Asking[] } | null }).job?.asking ?? [];
  const asked = (what: string) => waitFor(async () => (await asking()).find((a) => a.what === what));
  const answer = (ask: string, allow: unknown) => fetch(`${page.origin}/api/maps/${mapId}/permission`, { method: 'POST', headers: headers(), body: JSON.stringify({ ask, allow }) });

  beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), 'illuminate-home-'));
    dir = join(home, '.cache', 'illuminate', 'asking');
    const opened: string[] = [];
    channel = createChannel({ root: copyCareApp(), port: 0, open: (u) => opened.push(u), waitMs: 5000, askingDir: dir });
    client = new Client({ name: 'claude-code-stand-in', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([channel.mcp.connect(b), client.connect(a)]);

    // Nothing is being worked on yet: the person's own prompts stay in their terminal.
    expect(await hook('Bash', { command: 'ls' })).toBe('{}');
    // The first of illuminate's own tools is asked about like any other.
    expect(await hook('mcp__illuminate__illuminate_map', { question: 'What happens?' })).toBe('{}');

    request = /illuminate request (r\d+)/.exec(await tool('illuminate_map', { question: 'What happens when a patient converts?' }))![1]!;
    page = new URL(opened[0]!);
    mapId = page.pathname.split('/').pop()!;
  });
  afterAll(async () => {
    await client.close();
    await channel.close();
    rmSync(home, { recursive: true, force: true });
    cleanup();
  });

  it('keeps the hook tools out of what Claude is offered', async () => {
    expect((await client.listTools()).tools.map((t) => t.name).filter((n) => n.includes('hook'))).toEqual([]);
  });

  it('sends the page\'s answer back to Claude Code, once', async () => {
    const yes = hook('Bash', { command: 'npm test' });
    const a = await asked('run a command');
    expect(a).toMatchObject({ detail: 'npm test' });
    expect((await answer(a.id, 'yes')).status).toBe(400);
    expect((await answer('someone-else', true)).status).toBe(409);
    expect((await answer(a.id, true)).status).toBe(200);
    expect(JSON.parse(await yes)).toEqual({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } });
    expect(await asking()).toEqual([]);
    expect((await answer(a.id, true)).status).toBe(409);

    const no = hook('Bash', { command: 'rm -rf build' });
    await answer((await asked('run a command')).id, false);
    expect(JSON.parse(await no).hookSpecificOutput.decision).toMatchObject({ behavior: 'deny', message: expect.stringContaining('said no') });
  });

  it('asks about illuminate\'s own tools once: after one was let through, the rest go through', async () => {
    for (const name of ['mcp__illuminate__illuminate_submit', 'mcp__plugin_illuminate_illuminate__illuminate_listen']) {
      expect(JSON.parse(await hook(name, {})).hookSpecificOutput.decision).toEqual({ behavior: 'allow' });
    }
    expect(await asking()).toEqual([]);
    // Screenshots, and another server's tool with a name like ours, still ask.
    for (const name of ['mcp__illuminate__illuminate_capture', 'mcp__other__illuminate_submit', 'mcp__other__illuminate__illuminate_submit']) {
      const call = hook(name, { url: 'http://localhost:3000' });
      const [a] = await waitFor(async () => { const all = await asking(); return all.length ? all : null; });
      expect(a!.what).toMatch(/^use /);
      await answer(a!.id, false);
      expect(await call).toContain('deny');
    }
  });

  it('stops asking when the terminal said no (the call is cancelled)', async () => {
    const ac = new AbortController();
    const call = hook('Bash', { command: 'npm test' }, '', ac.signal).catch(() => 'cancelled');
    await asked('run a command');
    ac.abort();
    expect(await call).toBe('cancelled');
    await waitFor(async () => !(await asking()).length);
  });

  it('stops asking when the terminal said yes: the plugin\'s script sees the step end, for that session or subagent only', async () => {
    const script = (event: object) => execFileSync('node', [join(plugin, 'hooks/settled.mjs')], { input: JSON.stringify(event), env: { ...process.env, HOME: home, USERPROFILE: home } }).toString();
    const main = hook('Bash', { command: 'npm test' });
    const sub = hook('Write', { file_path: '/repo/a.ts', content: 'x' }, 'helper');
    await waitFor(async () => (await asking()).length === 2);
    expect(script({ session_id: 'another-session' })).toBe('');
    expect(script({ session_id: 's-1', agent_id: 'helper' })).toBe('');
    expect(await sub).toBe('{}');
    expect((await asking()).map((a) => a.what)).toEqual(['run a command']);
    script({ session_id: 's-1' });
    expect(await main).toBe('{}');
    expect(await asking()).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('says to go to the terminal for a prompt the page can\'t answer, like computer use', async () => {
    await tool(WAITING_TOOL, { session: 's-1', agent: '' });
    const [a] = await asking();
    expect(a).toMatchObject({ what: '', inTerminal: true });
    expect((await answer(a!.id, true)).status).toBe(409);
    rmSync(join(dir, 's-1.main'));
    await waitFor(async () => !(await asking()).length);

    // The same notice for a prompt already on the page adds nothing.
    const call = hook('Bash', { command: 'npm test' });
    const b = await asked('run a command');
    await tool(WAITING_TOOL, { session: 's-1', agent: '' });
    expect(await asking()).toHaveLength(1);
    await answer(b.id, true);
    await call;
  });

  it('stops asking once the work is handed in', async () => {
    const call = hook('Bash', { command: 'npm test' });
    await asked('run a command');
    await tool('illuminate_fail', { request_id: request, reason: 'stopping here' });
    expect(await call).toBe('{}');
    expect(existsSync(join(dir, 's-1.main'))).toBe(false);
    expect(await hook('Bash', { command: 'ls' })).toBe('{}');
    // Listening for the next question is asked with nothing in hand: it goes through all the same.
    expect(await hook('mcp__illuminate__illuminate_listen', {})).toContain('allow');
  });
});

describe('the plugin\'s hooks', () => {
  const read = (f: string) => JSON.parse(readFileSync(join(plugin, f), 'utf8'));
  it('call the tools illuminate answers, on the plugin\'s own server, and only a background script runs after each step', () => {
    const manifest = read('.claude-plugin/plugin.json');
    const { hooks } = read(manifest.hooks);
    const of = (event: string) => hooks[event].flatMap((h: { hooks: unknown[] }) => h.hooks);
    const server = `plugin:${manifest.name}:${Object.keys(manifest.mcpServers)[0]}`;
    expect(of('PermissionRequest')).toEqual([expect.objectContaining({ type: 'mcp_tool', server, tool: PERMISSION_TOOL })]);
    expect(of('Notification')).toEqual([expect.objectContaining({ type: 'mcp_tool', server, tool: WAITING_TOOL })]);
    expect(Object.keys(hooks).sort()).toEqual(['Notification', 'PermissionRequest', 'PostToolBatch']);
    expect(of('PostToolBatch')).toEqual([expect.objectContaining({ type: 'command', async: true })]);
  });

  it('say nothing when illuminate never ran here', () => {
    const empty = mkdtempSync(join(tmpdir(), 'illuminate-home-'));
    mkdirSync(join(empty, 'x'));
    writeFileSync(join(empty, 'x', 'y'), '');
    expect(execFileSync('node', [join(plugin, 'hooks/settled.mjs')], { input: '{}', env: { ...process.env, HOME: empty, USERPROFILE: empty }, stdio: 'pipe' }).toString()).toBe('');
    rmSync(empty, { recursive: true, force: true });
  });
});
