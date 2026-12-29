// While an agent builds something asked for on the map: what the person says reaches it in the middle of its work, Stop
// stops it, and the map hears when it stopped without finishing, so nobody is left looking at "working". The client
// plays each agent calling the plugin's hooks; Claude Code's go through the plugin's real script.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createChannel, type ChannelOptions } from '../src/channel';
import type { Answer } from '../src/explainer';
import type { Failure, JobState } from '../src/server';
import { SESSION_TOOL } from '../src/hosts/claude-code';
import { OWN_QUESTION_TOOL } from '../src/hosts/codex';
import { createNow } from '../src/hosts/now';
import type { Step } from '../src/hosts/steps';
import { CARE_MAP, cleanup, copyCareApp, runHook, waitFor } from './helpers';

const CHAT = '01a262fd-abd5-73c0-840a-3df2fb728c9a';
const ACK = { concept: 'On it.', focus: 's4', highlight: [], changesCode: true, readCode: false };
const closers: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0).reverse()) await c();
  cleanup();
});

async function open(name: string, o: Partial<ChannelOptions> = {}) {
  const home = mkdtempSync(join(tmpdir(), 'illuminate-home-'));
  const opened: string[] = [];
  const root = copyCareApp();
  const channel = createChannel({ root, port: 0, open: (u) => opened.push(u), waitMs: 2500, pageGoneMs: 150, afterLastTabMs: 60_000, haltMs: 1500, workDir: join(home, '.cache', 'illuminate', 'work'), queue: { findCommand: async () => null, send: async () => {} }, ...o });
  const client = new Client({ name, version: '0.173.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([channel.mcp.connect(b), client.connect(a)]);
  closers.push(() => rmSync(home, { recursive: true, force: true }), () => channel.close(), () => client.close());
  let turn = 't-1';
  const tool = (tool: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name: tool, arguments: args, _meta: { threadId: CHAT, 'x-codex-turn-metadata': { turn_id: turn, auto_review_enabled: true } } }, undefined, { timeout: 10_000 })
      .then((r) => (r as { content: { text: string }[] }).content.map((c) => c.text).join('\n'));
  /** Hands in what finishes the work: in Claude Code that call then stays open for what they say next. */
  const handIn = (request_id: string, output: object) => void tool('illuminate_submit', { request_id, output }).catch(() => {});
  const idIn = (t: string) => /illuminate request (r\d+)/.exec(t)?.[1] ?? (() => { throw new Error(`no request in: ${t.slice(0, 300)}`); })();
  if (name !== 'codex-mcp-client') await tool(SESSION_TOOL, { session: 's-1' });
  const first = idIn(await tool('illuminate_map', { question: 'What happens when a patient converts?' }));
  await tool('illuminate_submit', { request_id: first, output: CARE_MAP });
  const page = new URL(opened[0]!);
  const mapId = page.pathname.split('/').pop()!;
  const headers = { 'x-illuminate-token': page.searchParams.get('t')!, 'content-type': 'application/json' };
  const post = (path: string, body: object = {}, map = mapId) => fetch(`${page.origin}/api/maps/${map}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const newMap = async (question: string) => ((await (await fetch(`${page.origin}/api/maps`, { method: 'POST', headers, body: JSON.stringify({ question }) })).json()) as { id: string }).id;
  const look = async (map = mapId) => (await (await fetch(`${page.origin}/api/maps/${map}`, { headers })).json()) as { job: JobState | null; failure: Failure | null; answers: Answer[] };
  const ended = (map = mapId) => waitFor(async () => { const p = await look(map); return p.job ? null : p; });
  /** Their question on the map, as the agent gets it. */
  const ask = async (question: string) => {
    expect((await post('ask', { question, selection: {} })).status).toBe(202);
    return idIn(await tool('illuminate_next'));
  };
  /** Asks for a change and answers the acknowledgement: the request to make it. */
  const build = async (question = 'Build it') => idIn(await tool('illuminate_submit', { request_id: await ask(question), output: ACK }));
  const openPage = async () => {
    const ws = new WebSocket(`${page.origin.replace('http', 'ws')}/ws?t=${headers['x-illuminate-token']}&m=${mapId}`, { origin: page.origin });
    await new Promise((r, no) => { ws.on('open', r); ws.on('error', no); });
    ws.send('in view');
    closers.push(() => ws.close());
    return ws;
  };
  return { root, home, channel, tool, handIn, post, newMap, look, ended, ask, build, openPage, idIn, nextTurn: () => { turn = `t-${Number(turn.slice(2)) + 1}`; return turn; }, turn: () => turn };
}

async function claude(o: Partial<ChannelOptions> = {}) {
  const s = await open('claude-code-stand-in', o);
  const hook = async (event: string, more: object = {}) => {
    const out = await runHook(s.home, { hook_event_name: event, session_id: 's-1', ...more });
    return out ? JSON.parse(out) : {};
  };
  const step = (name = 'Bash', more: object = {}) => hook('PostToolBatch', { tool_calls: [{ tool_name: name }], ...more });
  return { ...s, hook, step };
}
async function codex(o: Partial<ChannelOptions> = {}) {
  const s = await open('codex-mcp-client', o);
  const hook = async (event: string, more: object = {}) => {
    if (event === 'Question') return JSON.parse(await s.tool(OWN_QUESTION_TOOL, { session: CHAT, turn: s.turn(), ...more }));
    const out = await runHook(s.home, { hook_event_name: event, session_id: CHAT, turn_id: s.turn(), ...more });
    return out ? JSON.parse(out) : {};
  };
  return { ...s, hook };
}

describe('saying something while Claude Code builds', () => {
  it('reaches it after its current step, once, and is kept with the answer', async () => {
    const s = await claude();
    const id = await s.build();
    expect(await s.step()).toEqual({});
    expect((await s.post('say', { text: 'Use the queue', selection: { nodes: ['s4'] } })).status).toBe(202);
    const name = CARE_MAP.nodes.find((n: { id: string }) => n.id === 's4').name;
    expect((await s.look()).job!.said).toEqual([{ text: `About "${name}": Use the queue`, passed: false }]);
    // A subagent isn't who they are talking to.
    expect(await s.step('Read', { agent_id: 'helper' })).toEqual({});
    expect((await s.step()).hookSpecificOutput).toMatchObject({ hookEventName: 'PostToolBatch', additionalContext: expect.stringContaining('Use the queue') });
    expect((await s.look()).job!.said![0]!.passed).toBe(true);
    expect(await s.step()).toEqual({});
    s.handIn(id, { concept: 'Done, with the queue.' });
    const { answers } = await s.ended();
    expect(answers.at(-1)).toMatchObject({ said: [`About "${name}": Use the queue`], changed: { concept: 'Done, with the queue.' } });
  });

  it('becomes the next question when the work was done first', async () => {
    const s = await claude();
    const id = await s.build();
    await s.post('say', { text: 'And tell the doctor', selection: {} });
    expect(await s.tool('illuminate_submit', { request_id: id, output: { concept: 'Done.' } })).toContain('And tell the doctor');
    expect((await waitFor(async () => { const j = (await s.look()).job; return j?.question === 'And tell the doctor' ? j : null; })).said).toBeUndefined();
  });
});

describe('Stop on the map', () => {
  it('stops Claude Code after the step it is on, keeps what was changed, and can carry on', async () => {
    const s = await claude();
    const id = await s.build();
    expect((await s.post('stop')).status).toBe(202);
    expect((await s.look()).job).toMatchObject({ stopping: true });
    expect((await s.step()).hookSpecificOutput.additionalContext).toContain('pressed Stop');
    const { failure, answers } = await s.ended();
    expect(failure).toEqual({ question: 'Build it', error: 'You stopped this.', answerId: answers.at(-1)!.id });
    expect(answers.at(-1)!.changed).toMatchObject({ concept: 'You stopped this.', failed: true });
    // Going on regardless ends its turn; listening for their next question doesn't.
    expect(await s.step('mcp__plugin_illuminate_illuminate__illuminate_listen')).toEqual({});
    expect(await s.step('Edit')).toMatchObject({ continue: false });
    // Only that turn: what it does next is none of our business.
    expect(await s.step('Edit')).toEqual({});
    expect(await s.tool('illuminate_submit', { request_id: id, output: { concept: 'Done.' } })).toContain('No request');

    // Try again carries on with the change in the same turn of the conversation, not with the question.
    expect((await s.post('again')).status).toBe(202);
    const more = await s.tool('illuminate_next');
    expect(more).toContain('it was stopped before it was done');
    s.handIn(s.idIn(more), { concept: 'All done.' });
    const after = await s.ended();
    expect(after.failure).toBeNull();
    expect(after.answers).toHaveLength(answers.length);
    expect(after.answers.at(-1)!.changed).toMatchObject({ concept: 'All done.' });
    expect(after.answers.at(-1)!.changed!.failed).toBeUndefined();
  });

  it('doesn\'t wait for ever for an agent it can\'t reach, and says so', async () => {
    const s = await claude();
    await s.build();
    await s.post('stop'); // no step comes
    expect((await s.ended()).failure!.error).toBe('You stopped this. Claude Code may still finish the step it was on.');
    expect((await s.post('stop')).status).toBe(409);
    // It is still told once that step ends.
    expect((await s.step()).hookSpecificOutput.additionalContext).toContain('pressed Stop');
  });

  it('stops work nobody picked up at once, and making a map too, which starts again under the same address', async () => {
    const s = await claude();
    await s.post('ask', { question: 'Why?', selection: {} });
    await s.post('stop');
    expect((await s.ended()).failure).toEqual({ question: 'Why?', error: 'You stopped this.' });
    await s.post('again');
    expect((await s.look()).job).toMatchObject({ kind: 'ask', question: 'Why?' });

    const made = await s.newMap('How do emails get sent?');
    await s.post('stop', {}, made);
    expect((await s.ended(made)).failure).toEqual({ question: 'How do emails get sent?', error: 'You stopped this.' });
    expect((await s.post('again', {}, made)).status).toBe(202);
    expect((await s.look(made)).job).toMatchObject({ kind: 'make', question: 'How do emails get sent?' });
  });

  it('refuses Codex every further step of that turn, and only of that turn', async () => {
    const s = await codex();
    await s.build();
    await s.hook('PreToolUse');
    await s.post('stop');
    expect((await s.hook('PostToolUse')).hookSpecificOutput.additionalContext).toContain('pressed Stop');
    expect((await s.ended()).failure!.error).toBe('You stopped this.');
    for (let i = 0; i < 2; i++) expect((await s.hook('PreToolUse')).hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('pressed Stop') });
    expect(await s.hook('Stop')).toEqual({});
    s.nextTurn();
    expect(await s.hook('PreToolUse')).toEqual({});
  });
});

describe('an agent that stops before finishing', () => {
  it('Claude Code is reminded once, then the map says it stopped and the last thing it said', async () => {
    const s = await claude();
    const id = await s.build();
    expect(await s.hook('Stop')).toMatchObject({ decision: 'block', reason: expect.stringContaining(id) });
    expect(await s.hook('Stop', { last_assistant_message: 'Which database\nshould I use?' })).toEqual({});
    expect((await s.ended()).failure!.error).toBe('Claude Code stopped before finishing. The last thing it said: “Which database should I use?”');
    expect(await s.hook('Stop')).toEqual({});
  });

  it('is not taken to have stopped while something it started still runs', async () => {
    const s = await claude();
    await s.build();
    await s.hook('Stop');
    expect(await s.hook('Stop', { background_tasks: [{ type: 'subagent' }] })).toEqual({});
    expect((await s.look()).job).not.toBeNull();
    await s.hook('Stop', { background_tasks: [{ type: 'MCP task' }] }); // only illuminate's own listening
    await s.ended();
  });

  it.each([
    ['Interrupt', { source: 'user', reason: 'stop', via: 'terminal' }, 'it was interrupted in its window'],
    ['StopFailure', { error: 'rate_limit' }, 'it hit its usage limit'],
    ['StopFailure', { error: 'something_new' }, 'something went wrong on its side'],
  ])('says why at once: %s %j', async (event, more, why) => {
    const s = await claude();
    writeFileSync(join(s.root, 'before.ts'), '');
    await s.build();
    expect(await s.hook(event, more)).toEqual({});
    expect((await s.ended()).failure!.error).toBe(`Claude Code stopped before finishing: ${why}.`);
  });

  it('Codex: reminded once, interrupted, or quiet for a while, which clears when it goes on', async () => {
    const s = await codex({ quietMs: 200 });
    const id = await s.build();
    expect(await s.hook('Stop')).toMatchObject({ decision: 'block', reason: expect.stringContaining(id) });
    await waitFor(async () => (await s.look()).job?.quiet?.includes('check its window'));
    await s.hook('PreToolUse');
    expect((await s.look()).job!.quiet).toBeNull();
    await s.hook('PostToolUse');
    // Quiet again: Try again doesn't wait for it.
    await waitFor(async () => (await s.look()).job?.quiet);
    const before = (await s.look()).answers.length;
    expect((await s.post('again')).status).toBe(202);
    const again = await s.tool('illuminate_next');
    expect(again).toContain('it was stopped before it was done');
    s.nextTurn();
    expect(await s.hook('Interrupt')).toEqual({}); // another turn
    expect((await s.look()).job).not.toBeNull();
  });

  it('Codex: an interruption ends it', async () => {
    const s = await codex();
    await s.build();
    await s.hook('PreToolUse');
    await s.hook('Interrupt');
    expect((await s.ended()).failure!.error).toBe('Codex stopped before finishing: it was interrupted in its window.');
  });
});

describe('Codex asks the person something', () => {
  const questions = [{ question: 'Run it when?', options: [{ label: 'Right away', description: 'As they convert' }, { label: 'At night' }] }];
  const asked = (s: Awaited<ReturnType<typeof codex>>) => waitFor(async () => (await s.look()).job?.asking?.[0]);

  it('on the map, also when it reviews its own steps, and gets their answer', async () => {
    const s = await codex();
    await s.openPage();
    await s.build();
    const call = s.tool('illuminate_question', { questions });
    const a = await asked(s);
    expect(a).toMatchObject({ what: 'ask you something', questions, handTo: 'Codex' });
    expect((await s.post('permission', { ask: a.id, answers: { 'Run it when?': '  At noon ' } })).status).toBe(200);
    expect(await call).toContain('Run it when? → At noon');
    expect((await s.look()).job!.asking).toEqual([]);
  });

  it('in its chat when no page is open, and that isn\'t taken as having stopped', async () => {
    const s = await codex();
    const id = await s.build();
    expect(await s.tool('illuminate_question', { questions })).toContain('ask them in this chat');
    expect(await s.hook('Stop')).toEqual({});
    expect((await s.look()).job).not.toBeNull();
    // Their answer starts another turn, which the work now belongs to.
    s.nextTurn();
    await s.hook('PreToolUse');
    expect(await s.hook('Stop')).toMatchObject({ decision: 'block', reason: expect.stringContaining(id) });
  });

  it('its own question tool is answered on the map too, so its window doesn\'t ask', async () => {
    const s = await codex();
    await s.openPage();
    await s.build();
    const call = s.hook('Question', { input: { questions: [{ id: 'q1', header: 'When', ...questions[0] }] } });
    await s.post('permission', { ask: (await asked(s)).id, answers: { 'Run it when?': 'At night' } });
    expect((await call).hookSpecificOutput).toMatchObject({ permissionDecision: 'deny', permissionDecisionReason: expect.stringContaining('At night') });
    const handed = s.hook('Question', { input: { questions } });
    await s.post('permission', { ask: (await asked(s)).id, allow: null });
    expect(await handed).toEqual({});
  });
});

describe('the plugins\' hooks', () => {
  const plugin = fileURLToPath(new URL('../../../plugin/', import.meta.url));
  const read = (f: string) => JSON.parse(readFileSync(join(plugin, f), 'utf8'));
  const of = (hooks: Record<string, { matcher?: string; hooks: object[] }[]>, event: string) => hooks[event]!.flatMap((h) => h.hooks);

  it('Claude Code: only a script runs after each step, and illuminate\'s own tools say which session this is', () => {
    const manifest = read('.claude-plugin/plugin.json');
    const { hooks } = read(manifest.hooks);
    const server = `plugin:${manifest.name}:${Object.keys(manifest.mcpServers)[0]}`;
    expect(Object.keys(hooks).sort()).toEqual(['Interrupt', 'Notification', 'PermissionRequest', 'PostToolBatch', 'PostToolUse', 'PostToolUseFailure', 'PreToolUse', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop']);
    expect(of(hooks, 'PermissionRequest')).toEqual([expect.objectContaining({ type: 'mcp_tool', server, tool: 'illuminate_hook_permission' })]);
    expect(of(hooks, 'Notification')).toEqual([expect.objectContaining({ type: 'mcp_tool', server, tool: 'illuminate_hook_waiting' })]);
    expect(hooks.PreToolUse[0]).toEqual({ matcher: 'mcp__plugin_illuminate_illuminate__.*', hooks: [expect.objectContaining({ type: 'mcp_tool', server, tool: SESSION_TOOL })] });
    // What it is on (hosts/now.ts): told as it goes, in the background, since nothing it prints is read.
    expect(hooks.PreToolUse).toHaveLength(2);
    for (const event of ['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'SubagentStart', 'SubagentStop']) {
      expect(hooks[event].at(-1)).toEqual({ hooks: [expect.objectContaining({ type: 'command', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/step.mjs'], async: true })] });
    }
    for (const event of ['PostToolBatch', 'Stop', 'StopFailure', 'Interrupt']) {
      expect(of(hooks, event)).toEqual([expect.objectContaining({ type: 'command', args: ['${CLAUDE_PLUGIN_ROOT}/hooks/step.mjs'] })]);
      expect(of(hooks, event)[0]).not.toHaveProperty('async'); // what it prints is read
    }
  });

  it('Codex: the script too, silent even when it can\'t run', () => {
    const { hooks } = read('hooks/codex.json');
    for (const event of ['PreToolUse', 'PostToolUse', 'Stop', 'Interrupt', 'SubagentStart', 'SubagentStop']) expect(of(hooks, event)[0]).toMatchObject({ type: 'command', command: 'node "${PLUGIN_ROOT}/hooks/step.mjs" 2>/dev/null || true' });
    expect(hooks.PreToolUse[1]).toMatchObject({ matcher: 'request_user_input', hooks: [{ tool: OWN_QUESTION_TOOL }] });
  });

  it('the script says nothing in a session that doesn\'t use illuminate, and cleans up after one that is gone', async () => {
    const s = await claude();
    expect(await runHook(s.home, { hook_event_name: 'Stop', session_id: 'another' })).toBe('');
    const dir = join(s.home, '.cache', 'illuminate', 'work');
    expect(readdirSync(dir)).toEqual(['s-1.json']);
    writeFileSync(join(dir, 'gone.json'), JSON.stringify({ port: 1, secret: 'x' }));
    expect(await runHook(s.home, { hook_event_name: 'Stop', session_id: 'gone' })).toBe('');
    expect(readdirSync(dir)).toEqual(['s-1.json']);
    await s.channel.close();
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('what it is on, on the map', () => {
  /** A conversation file in Claude Code's shape, or Codex's, ending with these words. */
  const transcript = (dir: string, agent: 'claude' | 'codex', words: string) => {
    const file = join(dir, `${agent}.jsonl`);
    const line = agent === 'claude'
      ? { type: 'assistant', message: { content: [{ type: 'text', text: words }, { type: 'tool_use', name: 'Bash' }] } }
      : { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: words }] } };
    writeFileSync(file, `${JSON.stringify({ type: 'user', message: { content: 'go' } })}\n${JSON.stringify(line)}\n${JSON.stringify({ type: 'progress' })}\n`);
    return file;
  };
  const now = async (s: { look: () => Promise<{ job: JobState | null }> }) => (await s.look()).job?.now;

  it('Claude Code: its latest words, a command and how long, what it left running, and its helpers', async () => {
    const s = await claude();
    await s.build();
    // What it wrote before the work reached it isn't about the work.
    await s.hook('PostToolUse', { tool_name: 'mcp__plugin_illuminate_illuminate__illuminate_next', tool_use_id: 'tu0', transcript_path: transcript(s.home, 'claude', 'Sure.') });
    expect(await now(s)).toEqual({ running: [] });
    const transcript_path = transcript(s.home, 'claude', 'Running the eval with the new prompt.');
    await s.hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'tu1', transcript_path, tool_input: { command: 'npm run onboarding', description: 'Run the onboarding eval', run_in_background: true } });
    expect(await now(s)).toEqual({ words: 'Running the eval with the new prompt.', running: [{ kind: 'command', what: 'Run the onboarding eval', since: expect.any(Number) }] });
    const since = (await now(s))!.running[0]!.since;
    // Started in the background, so it goes on after the call returns, and the end of the turn lists it.
    await s.hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'tu1', tool_input: { run_in_background: true } });
    await s.hook('Stop', { background_tasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'Run the onboarding eval', command: 'npm run onboarding' }] });
    expect((await now(s))!.running).toEqual([{ kind: 'left', what: 'Run the onboarding eval', since }]);
    // A helper, named by what it was asked to do; quick commands that end first are never shown.
    await s.hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'tu2' });
    await s.hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'tu2', tool_input: { command: 'ls' } });
    await s.hook('PreToolUse', { tool_name: 'Agent', tool_use_id: 'tu3', tool_input: { description: 'Read the readme', subagent_type: 'general-purpose' } });
    await s.hook('SubagentStart', { agent_id: 'a1', agent_type: 'general-purpose' });
    await s.hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'tu4', agent_id: 'a1', tool_input: { command: 'cat README.md' } });
    expect((await now(s))!.running.map((r) => [r.kind, r.what])).toEqual([['helper', 'Read the readme'], ['left', 'Run the onboarding eval']]);
    await s.hook('SubagentStop', { agent_id: 'a1' });
    expect((await now(s))!.running.map((r) => r.kind)).toEqual(['left']);
    // Interrupted: nothing it was on is shown any more.
    await s.hook('Interrupt', { source: 'user' });
    expect((await s.ended()).failure!.error).toContain('interrupted');
  });

  it('Codex: its commentary, and the command itself, since it gives no description', async () => {
    const s = await codex();
    await s.build();
    await s.hook('PostToolUse', { tool_name: 'illuminate_next', tool_use_id: 'c0', transcript_path: transcript(s.home, 'codex', 'Done.') });
    const transcript_path = transcript(s.home, 'codex', 'I\'ll run the tests next.');
    await s.hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'c1', transcript_path, tool_input: { command: 'npm test' } });
    expect(await now(s)).toEqual({ words: 'I\'ll run the tests next.', running: [{ kind: 'command', what: 'npm test', code: true, since: expect.any(Number) }] });
    await s.hook('PostToolUse', { tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: 'npm test' } });
    expect((await now(s))!.running).toEqual([]);
  });

  it('leaves out lines about illuminate itself, and anything from before their latest message', async () => {
    const s = await codex();
    await s.build();
    const file = join(s.home, 'lines.jsonl');
    const words = async (...lines: object[]) => {
      writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
      await s.hook('PreToolUse', { tool_name: 'Bash', tool_use_id: `w${Math.random()}`, transcript_path: file, tool_input: { command: 'true' } });
      return (await now(s))?.words;
    };
    const said = (text: string) => ({ type: 'response_item', payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] } });
    await s.hook('PostToolUse', { tool_name: 'illuminate_next', tool_use_id: 'w0' });
    const call = (name: string, namespace?: string) => ({ type: 'response_item', payload: { type: 'function_call', name, ...(namespace ? { namespace } : {}) } });
    expect(await words(said('Adding the confirmation to the form.'), call('exec_command'))).toBe('Adding the confirmation to the form.');
    expect(await words(said('I\'ll pick up the request from the map.'), call('illuminate_next', 'mcp__illuminate'))).toBeUndefined();
    expect(await words(said('Earlier.'), { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Illuminate has a request' }] } })).toBeUndefined();
    // Claude Code's shape: the text and the call in one entry, and tool results don't count as the person's.
    const claude = (...content: object[]) => ({ type: 'assistant', message: { content } });
    expect(await words(claude({ type: 'text', text: 'Submitting it.' }, { type: 'tool_use', name: 'mcp__plugin_illuminate_illuminate__illuminate_submit' }))).toBeUndefined();
    expect(await words(claude({ type: 'text', text: 'Checking the form.' }, { type: 'tool_use', name: 'Read' }), { type: 'user', message: { content: [{ type: 'tool_result' }] } })).toBe('Checking the form.');
  });

  it('starts new work without the words written for the last, and says nothing it can\'t read', async () => {
    const t = createNow();
    const step = (more: Partial<Step>): Step => ({ event: 'PreToolUse', session: 's', turn: '', agent: '', tools: [], toolIds: [], last: '', error: '', source: '', reason: '', background: [], tool: 'Bash', toolId: '', what: '', code: false, bg: false, words: '', tasks: [], ...more });
    expect(t.step('s', step({ words: 'Sure, picking it up.' }), '')).toEqual({ words: 'Sure, picking it up.', running: [] });
    expect(t.step('s', step({ words: 'Sure, picking it up.' }), 'r1')).toEqual({ running: [] }); // written before the work came
    expect(t.step('s', step({ words: 'Reading the judge.' }), 'r1')).toEqual({ words: 'Reading the judge.', running: [] });
    expect(t.step('s', step({ words: 'Reading the judge.' }), 'r1')).toBeNull(); // nothing new to tell
    expect(t.step('s', step({}), 'r2')).toEqual({ running: [] });
    expect(t.step('s', step({ words: 'The page is open: http://127.0.0.1:4317/ux/booking?t=abc' }), 'r2')).toBeNull(); // they are on it
    expect(t.step('s', step({ event: 'PreToolUse', tool: 'mcp__plugin_illuminate_illuminate__illuminate_submit', toolId: 'x', what: 'submit' }), 'r2')).toBeNull();
  });
});
