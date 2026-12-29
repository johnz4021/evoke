// How illuminate follows an agent's session while it works, and speaks to it between steps. The plugin runs a small
// script (plugin/hooks/step.mjs) as the agent takes steps and when a turn ends, however it ends; the script passes that
// to this listener and gives the agent whatever comes back.
//
// A script, not a hook that calls our MCP server: with the server not running, both Claude Code and Codex show an error
// for such a hook after every step, in every project. The script finds the listener through a small file named after
// the session, so in a session that never used illuminate it does nothing. Each agent's file says how the session's id is
// learnt. Local only: 127.0.0.1, with a secret that is only in that file (readable by this user).
// Hooks: https://code.claude.com/docs/en/hooks, https://learn.chatgpt.com/docs/hooks
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';

/** Where the session files go. `plugin/hooks/step.mjs` uses the same folder and names. */
export const WORK_DIR = path.join(os.homedir(), '.cache', 'illuminate', 'work');

/** What the script passes on. */
export type Step = {
  event: string;
  session: string;
  /** Codex: the turn. Claude Code doesn't name its turns. */
  turn: string;
  /** Empty for the session itself, else the subagent. */
  agent: string;
  /** The tools of the batch that just ended, and their calls. */
  tools: string[];
  toolIds: string[];
  /** The last thing the agent said, when its turn ends. */
  last: string;
  error: string;
  source: string;
  reason: string;
  /** The kinds of work still running in the background when the turn ends. */
  background: string[];
  /** The tool this step is about (before and after a tool runs). */
  tool: string;
  /** The tool call this step is about (before and after a tool runs), to pair the two. */
  toolId: string;
  /** What that tool call does, in the agent's words (its description), or else its command (`code`). */
  what: string;
  code: boolean;
  /** It was started to run in the background. */
  bg: boolean;
  /** The agent's latest words between steps, from its conversation file. */
  words: string;
  /** What is still running when the turn ends, each as `what`. */
  tasks: { type: string; what: string }[];
};

/** An id as it goes in a file name. */
export const word = (v: unknown): string => String(v ?? '').replace(/[^\w-]/g, '').slice(0, 80);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export function createSteps(o: { onStep: (s: Step) => object; dir?: string }) {
  const dir = o.dir ?? WORK_DIR;
  const secret = crypto.randomBytes(18).toString('base64url');
  const known = new Set<string>();
  let listening: Promise<{ server: http.Server; port: number }> | null = null;
  const fileOf = (session: string) => path.join(dir, `${session}.json`);

  const listen = () => (listening ??= new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const done = (status: number, body: object) => {
        res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
        res.end(JSON.stringify(body));
      };
      if (req.method !== 'POST' || req.headers['x-illuminate-secret'] !== secret) return done(403, {});
      let body = '';
      req.setEncoding('utf8');
      req.on('data', (d: string) => {
        body += d;
        if (body.length > 1_000_000) req.destroy();
      });
      req.on('end', () => {
        try {
          const s = JSON.parse(body) as Record<string, unknown>;
          done(200, o.onStep({
            event: str(s.event), session: word(s.session), turn: word(s.turn), agent: word(s.agent), tools: list(s.tools), toolIds: list(s.toolIds), last: str(s.last),
            error: str(s.error), source: str(s.source), reason: str(s.reason), background: list(s.background),
            tool: str(s.tool).slice(0, 200), toolId: str(s.toolId).slice(0, 200), what: str(s.what).slice(0, 300), code: s.code === true, bg: s.bg === true, words: str(s.words).slice(0, 600),
            tasks: (Array.isArray(s.tasks) ? s.tasks : []).flatMap((t) => (t && typeof t === 'object' ? [{ type: str((t as Record<string, unknown>).type), what: str((t as Record<string, unknown>).what).slice(0, 300) }] : [])),
          }));
        } catch {
          done(400, {});
        }
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: (server.address() as AddressInfo).port }));
    server.unref();
  }));

  return {
    /** A session uses this illuminate: its steps are passed on from now. */
    async know(id: unknown): Promise<void> {
      const session = word(id);
      if (!session || known.has(session)) return;
      try {
        const { port } = await listen();
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(fileOf(session), JSON.stringify({ port, secret }), { mode: 0o600 });
        known.add(session);
      } catch { /* without it, the agent hears nothing between steps, and the page says so when it matters */ }
    },
    /** Whether any session's steps reach us. */
    following: () => known.size > 0,
    end() {
      for (const s of known) fs.rmSync(fileOf(s), { force: true });
      known.clear();
      void listening?.then(({ server }) => server.close(), () => {});
    },
  };
}
