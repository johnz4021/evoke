// The illuminate command.
//   illume                      open the page: the flows there are, and where to start a new one
//   illume "<what>"             work on a part of the app, or on something it doesn't have yet
//   illume open [<flow-id>]     open a flow there is
//   illume list                 list the flows
//   illume channel              run inside Claude Code or Codex (an MCP server over stdio; they start it)
// Options: --repo <dir> (default: current directory)  --port <n> (default 4317)  --no-open  --model <id>
import * as fs from 'node:fs';
import * as path from 'node:path';
import { openBrowser } from './browser';
import { startServer } from './server';
import { createStore } from './store';

type Args = { command: 'flow' | 'open' | 'list' | 'channel' | 'help'; rest: string; repo: string; repoGiven: boolean; port: number; open: boolean; model?: string; via?: 'plugin' };

function parseArgs(argv: string[]): Args {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--no-open') flags.open = false;
    else if (a === '-h' || a === '--help') flags.help = true;
    else if (a.startsWith('--')) flags[a.slice(2)] = argv[++i] ?? '';
    else positional.push(a);
  }
  const first = positional[0];
  const command = (flags.help ? 'help' : !first ? 'open' : ['open', 'list', 'channel', 'help'].includes(first) ? first : 'flow') as Args['command'];
  return {
    command,
    rest: command === 'flow' ? positional.join(' ') : positional[1] ?? '',
    repo: path.resolve(String(flags.repo ?? process.cwd())),
    repoGiven: typeof flags.repo === 'string',
    port: Number(flags.port ?? 4317),
    open: flags.open !== false,
    model: typeof flags.model === 'string' ? flags.model : undefined,
    // The plugins start the channel with `--via plugin`: theirs is the one set up to wait longer (hosts/codex.ts).
    via: flags.via === 'plugin' ? 'plugin' : undefined,
  };
}

const HELP = `illume: work on how your app looks and flows, with Claude.

  illume                       open the page: your flows, and where to start a new one
  illume "<what>"              work on a part of the app ("signing up"), or something it doesn't have yet
  illume open [<flow-id>]      open a flow you have
  illume list                  list your flows
  illume channel               run inside Claude Code or Codex (see the README)

Options: --repo <dir>  --port <n>  --no-open  --model <id>
Needs Claude: an Anthropic API key (ANTHROPIC_API_KEY). Inside Claude Code or Codex, it uses the session it runs in.`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  // Started by an MCP client without `channel` (stdin is a pipe): say so where its logs show it, not on stdout.
  if (!process.stdin.isTTY && !process.argv.slice(2).length) {
    console.error('illume was started with no command. To run it inside Claude Code or Codex, add `channel`.');
    process.exitCode = 1;
    return;
  }
  if (args.command === 'help') return console.log(HELP);
  if (args.command === 'channel') {
    const { runChannel } = await import('./channel');
    return runChannel({ root: args.repoGiven ? args.repo : undefined, port: args.port, via: args.via });
  }
  if (!fs.existsSync(args.repo)) throw new Error(`No such folder: ${args.repo}`);

  if (args.command === 'list') {
    const flows = createStore(args.repo).list();
    if (!flows.length) return console.log('No flows yet. Try: illume "signing up"');
    for (const f of flows) console.log(`${f.id}  ${f.title ?? f.question}`);
    return;
  }

  const server = await startServer({
    root: args.repo,
    port: args.port,
    model: args.model,
    // Stop once the last illuminate tab has been closed for a while (never while Claude is working), or from the page.
    autoStop: {},
    onStop: (reason) => {
      console.log(reason === 'requested' ? 'Stopped from the page.' : 'No illuminate tab is open, so illuminate stopped. Your flows are saved.');
      process.exit(0);
    },
  });
  if (args.command === 'flow') console.log(`Finding the screens of "${args.rest}" in ${args.repo}`);
  const url = server.pageUrl(args.command === 'flow' ? server.startFlow(args.rest) : args.rest || undefined);
  console.log(`\n  ${url}\n`);
  console.log(`${args.open ? 'Opening it in your browser.' : 'Open that link to see it.'} Stops when you close the tab, or Ctrl+C.`);
  if (args.open) openBrowser(url);
  const stop = () => void server.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
