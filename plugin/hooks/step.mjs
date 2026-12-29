// Runs as Claude Code or Codex takes steps, and when a turn ends (finished, interrupted, or cut off by an error). In a
// session that uses illuminate, it passes that to illuminate on this machine, and gives the agent what comes back:
// something the person said on the page meanwhile, or that they pressed Stop (hosts/steps.ts). It passes on which tools
// ran, what a command or helper is for (in the agent's words, else the command), and the latest thing the agent wrote,
// read from the end of its conversation file; nothing else. In any other session it does nothing.
import { closeSync, fstatSync, openSync, readFileSync, readSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** What a tool call does: a command's or a helper's description, else the command itself. */
function whatOf(name, input) {
  if (!input || typeof input !== 'object') return { what: '' };
  if (name === 'Bash') return input.description ? { what: String(input.description) } : { what: String(input.command ?? ''), code: true };
  if (name === 'Agent' || name === 'Task') return { what: String(input.description ?? '') };
  return { what: '' };
}

/**
 * The agent's latest words about its work, from the end of its conversation file (Claude Code: an `assistant` entry's
 * text; Codex: an assistant `message`). Not a line that leads straight into one of illuminate's own tools ("I'll pick up
 * the request from the page"): that is about illuminate, not the work. Nothing from before the person's latest message.
 * Neither agent promises the file's format, so anything unexpected just means no words.
 */
function wordsOf(file) {
  if (!file) return '';
  let fd;
  try {
    fd = openSync(file, 'r');
    const size = fstatSync(fd).size;
    const n = Math.min(size, 256 * 1024);
    const buf = Buffer.alloc(n);
    readSync(fd, buf, 0, n, size - n);
    const lines = buf.toString('utf8').split('\n');
    /** The tool called next after what has been read so far, going backwards. */
    let next = '';
    // The first line is cut in half unless the whole file was read.
    for (let i = lines.length - 1; i >= (n === size ? 0 : 1); i--) {
      let o;
      try { o = JSON.parse(lines[i]); } catch { continue; }
      const p = o.payload;
      if (o.type === 'response_item' && (p?.type === 'function_call' || p?.type === 'custom_tool_call')) { next = `${p.namespace ?? ''} ${p.name ?? ''}`; continue; }
      if (o.type === 'response_item' && p?.type === 'message' && p.role === 'user') return '';
      if (o.type === 'user' && !o.isMeta && !(Array.isArray(o.message?.content) && o.message.content.some((c) => c?.type === 'tool_result'))) return '';
      const parts = o.type === 'assistant' ? o.message?.content : o.type === 'response_item' && p?.type === 'message' && p.role === 'assistant' ? p.content : null;
      if (!Array.isArray(parts)) continue;
      for (let j = parts.length - 1; j >= 0; j--) {
        const c = parts[j];
        if (c?.type === 'tool_use') next = String(c.name ?? '');
        else if ((c?.type === 'text' || c?.type === 'output_text') && String(c.text ?? '').trim()) return /illuminate/.test(next) ? '' : String(c.text).trim().slice(0, 600);
      }
    }
  } catch {
    // unreadable: no words
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return '';
}

try {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const e = JSON.parse(input);
  const file = join(homedir(), '.cache', 'illuminate', 'work', `${String(e.session_id ?? '').replace(/[^\w-]/g, '').slice(0, 80)}.json`);
  const { port, secret } = JSON.parse(readFileSync(file, 'utf8'));
  const body = JSON.stringify({
    event: e.hook_event_name,
    session: e.session_id,
    turn: e.turn_id,
    agent: e.agent_id,
    tools: e.tool_calls?.map((t) => t.tool_name),
    toolIds: e.tool_calls?.map((t) => t.tool_use_id),
    tool: e.tool_name,
    last: e.last_assistant_message?.slice(0, 2000),
    error: e.error,
    source: e.source,
    reason: e.reason,
    background: e.background_tasks?.map((t) => t.type),
    tasks: e.background_tasks?.filter((t) => t.status === undefined || t.status === 'running').map((t) => ({ type: t.type, what: String(t.description || t.command || '') })),
    toolId: e.tool_use_id,
    ...(() => { const w = whatOf(e.tool_name, e.tool_input); return { what: w.what, code: !!w.code }; })(),
    bg: e.tool_input?.run_in_background === true,
    words: e.agent_id ? '' : wordsOf(e.transcript_path),
  });
  await new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, method: 'POST', agent: false, timeout: 3000, headers: { 'x-illuminate-secret': secret, 'content-type': 'application/json' } }, (res) => {
      let out = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { out += d; });
      res.on('end', () => {
        if (res.statusCode === 200 && out !== '{}') process.stdout.write(out);
        resolve();
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', (err) => {
      // That illuminate is gone (its session was closed, or it crashed).
      if (err.code === 'ECONNREFUSED') rmSync(file, { force: true });
      resolve();
    });
    req.end(body);
  });
} catch {
  // This session doesn't use illuminate: not our business.
}
