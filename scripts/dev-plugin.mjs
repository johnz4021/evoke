// The Claude Code plugin, running this checkout instead of the published package, to try a branch in a real project:
//   npm run dev-plugin      then, in the project:  claude --plugin-dir <the folder it prints>
// It changes nothing about an installed illuminate: without the flag, Claude Code goes on using that one.
import { cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
const to = join(here, 'dist', 'dev-plugin');
rmSync(to, { recursive: true, force: true });
cpSync(join(here, 'plugin'), to, { recursive: true });
const file = join(to, '.claude-plugin', 'plugin.json');
const plugin = JSON.parse(readFileSync(file, 'utf8'));
plugin.mcpServers.illuminate = { command: process.execPath, args: [join(here, 'packages/server/bin/illuminate.mjs'), 'channel', '--via', 'plugin'] };
writeFileSync(file, `${JSON.stringify(plugin, null, 2)}\n`);
console.log(`\nIn the project you want to work on:\n\n  claude --plugin-dir ${to}\n\nThen: /illuminate:ux\n`);
