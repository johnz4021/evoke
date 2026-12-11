// Runs in the background after each step Claude Code takes. If illuminate is showing a permission prompt from this
// session on a map, the step is over, so the prompt was answered (perhaps in the terminal): remove the marker illuminate
// left for it (hosts/permissions.ts), and the map stops asking. Says nothing and does nothing otherwise.
import { readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

try {
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const dir = join(homedir(), '.cache', 'illuminate', 'asking');
  if (readdirSync(dir).length) {
    const { session_id: session, agent_id: agent } = JSON.parse(input);
    const word = (v) => String(v ?? '').replace(/[^\w-]/g, '').slice(0, 80);
    rmSync(join(dir, `${word(session) || 'session'}.${word(agent) || 'main'}`), { force: true });
  }
} catch {
  // No markers, or nothing to read: not our business.
}
