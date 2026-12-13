// Runs as Claude Code or Codex takes steps, and when a turn ends (finished, interrupted, or cut off by an error). In a
// session that uses illuminate, it passes that to illuminate on this machine, and gives the agent what comes back:
// something the person said on the map meanwhile, or that they pressed Stop (hosts/steps.ts). It passes on which tools
// ran and the last thing the agent said, nothing else. In any other session it does nothing.
import { readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';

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
    last: e.last_assistant_message?.slice(0, 2000),
    error: e.error,
    source: e.source,
    reason: e.reason,
    background: e.background_tasks?.map((t) => t.type),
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
