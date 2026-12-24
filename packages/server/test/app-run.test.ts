// The private copy of the person's app: what is copied, what the sample data answers, and that the app can't reach the
// network, something already running on this machine, or the project itself. The "app" is a stand-in for Next.js that
// tries those things and reports what happened; no browser and no model.
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { replyFor, type SampleReply } from '../src/app-plan';
import { mayRun, rememberMayRun } from '../src/app-consent';
import { copyApp, findWebApp, startApp, type RunningApp } from '../src/app-run';

const dirs: string[] = [];
const temp = (name: string) => {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), name)));
  dirs.push(d);
  return d;
};
const write = (root: string, files: Record<string, string>) => {
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true });
    fs.writeFileSync(path.join(root, f), text);
  }
};
let app: RunningApp | null = null;
const runs = process.env.ILLUMINATE_RUNS;
afterEach(() => {
  app?.stop();
  app = null;
  if (runs === undefined) delete process.env.ILLUMINATE_RUNS;
  else process.env.ILLUMINATE_RUNS = runs;
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** Stands in for `next dev`: GET /try/<what> tries something and says what happened. */
const NEXT = `
const http = require('http'), fs = require('fs'), net = require('net');
const at = (flag) => process.argv[process.argv.indexOf(flag) + 1];
const dial = (port, host) => new Promise((r) => { const s = net.connect(port, host); s.on('connect', () => { s.destroy(); r('reached'); }); s.on('error', (e) => r('refused: ' + e.message)); });
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), arg = u.searchParams.get('a');
  const tries = {
    fetch: async () => { const r = await fetch(arg, u.searchParams.get('b') ? { method: 'POST', body: u.searchParams.get('b') } : {}); return r.status + ' ' + (await r.text()); },
    dial: () => dial(Number(arg), '127.0.0.1'),
    outside: () => dial(80, 'example.com'),
    env: () => JSON.stringify(process.env),
    write: () => { try { fs.writeFileSync(arg, 'x'); return 'written'; } catch (e) { return 'refused: ' + e.code; } },
  };
  res.end(String(await tries[u.pathname.slice(5)]()));
}).listen(Number(at('-p')), at('-H'));
`;
function project(): string {
  const root = temp('illuminate-app-');
  write(root, {
    'web/package.json': JSON.stringify({ dependencies: { next: '1.0.0' } }),
    'web/node_modules/next/dist/bin/next': NEXT,
    'web/app/page.tsx': 'export default function Page() {}',
    'web/.env.local': 'KEY=real-secret',
    'web/dev.db': 'real data',
    'web/.git/HEAD': 'ref',
    'api/main.py': 'print(1)',
  });
  process.env.ILLUMINATE_RUNS = temp('illuminate-runs-');
  return root;
}
const start = async (root: string, replies: SampleReply[] = [], env: { name: string; value: string }[] = []) => {
  const found = findWebApp(root, ['web/app/page.tsx']);
  if (!found.ok) throw new Error(found.reason);
  const at = await copyApp(root, found.app);
  app = await startApp({ app: found.app, at, env, answer: (a) => replyFor(a, [], replies) ?? { status: 404, type: 'text/plain', body: 'no sample' } });
  return { at, tries: async (what: string, a = '', b = '') => (await fetch(`${app!.origin}/try/${what}?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`)).text() };
};

describe('finding an app to run', () => {
  it('is the Next.js or Vite app the files belong to, with its packages installed', () => {
    const root = project();
    expect(findWebApp(root, ['web/app/page.tsx'])).toMatchObject({ ok: true, app: { kind: 'next', dir: 'web', copy: 'web' } });
    expect(findWebApp(root, ['api/main.py'])).toEqual({ ok: false, reason: 'this isn\'t a Next.js or Vite app' });
    fs.rmSync(path.join(root, 'web/node_modules'), { recursive: true });
    expect(findWebApp(root, ['web/app/page.tsx'])).toEqual({ ok: false, reason: 'its packages aren\'t installed' });
  });

  it('copies the whole repo when the app is part of a workspace', () => {
    const root = project();
    write(root, { 'package.json': JSON.stringify({ workspaces: ['web'] }) });
    expect(findWebApp(root, ['web/app/page.tsx'])).toMatchObject({ ok: true, app: { dir: 'web', copy: '' } });
  });
});

describe('the private copy', () => {
  it('leaves out secrets, databases and git history, and follows the project as it changes', async () => {
    const root = project();
    const found = findWebApp(root, ['web/app/page.tsx']);
    if (!found.ok) throw new Error(found.reason);
    const at = await copyApp(root, found.app);
    expect(at.startsWith(root)).toBe(false);
    expect(fs.readdirSync(at).sort()).toEqual(['app', 'node_modules', 'package.json']);
    write(root, { 'web/app/new.tsx': 'x' });
    fs.rmSync(path.join(root, 'web/app/page.tsx'));
    await copyApp(root, found.app);
    expect(fs.readdirSync(path.join(at, 'app'))).toEqual(['new.tsx']);
  });

  it('is kept from the network, what is already running here, and the project; sample data answers instead', async () => {
    const root = project();
    process.env.ILLUMINATE_TEST_SECRET = 'mine';
    const database = net.createServer((s) => s.destroy());
    await new Promise<void>((r) => database.listen(0, '127.0.0.1', r));
    const { port } = database.address() as net.AddressInfo;
    try {
      const { tries } = await start(root, [{ call: 'GET /api/runs', json: [{ id: 'run-1' }] }], [{ name: 'API_URL', value: 'http://sample' }, { name: 'NODE_OPTIONS', value: '--inspect' }, { name: 'PATH', value: '/evil' }]);
      expect(await tries('fetch', 'https://api.example.com/api/runs')).toBe('200 [{"id":"run-1"}]');
      expect(await tries('fetch', 'https://api.example.com/api/other')).toBe('404 no sample');
      expect(await tries('outside')).toMatch(/^refused/);
      expect(await tries('dial', String(port))).toMatch(/^refused/);
      const env = JSON.parse(await tries('env')) as Record<string, string>;
      expect(env.API_URL).toBe('http://sample');
      expect(env.NODE_OPTIONS).not.toContain('--inspect');
      expect(env.PATH).not.toContain('/evil');
      expect(env.ILLUMINATE_TEST_SECRET).toBeUndefined();
    } finally {
      delete process.env.ILLUMINATE_TEST_SECRET;
      database.close();
    }
  });

  it.runIf(process.platform === 'darwin')('can\'t write outside its copy on a Mac', async () => {
    const home = fs.mkdtempSync(path.join(os.homedir(), '.illuminate-test-'));
    dirs.push(home);
    const { at, tries } = await start(project());
    expect(await tries('write', path.join(home, 'x'))).toMatch(/^refused/);
    expect(await tries('write', path.join(fs.realpathSync(at), 'x'))).toBe('written');
  });

  it('stops when asked, and says why an app didn\'t start', async () => {
    const root = project();
    const { tries } = await start(root);
    app!.stop();
    await expect((async () => { for (let i = 0; i < 40; i++) { await tries('env'); await new Promise((r) => setTimeout(r, 50)); } })()).rejects.toThrow();
    write(root, { 'web/node_modules/next/dist/bin/next': 'console.error("DATABASE_URL is not set"); process.exit(1);' });
    fs.utimesSync(path.join(root, 'web/node_modules'), new Date(), new Date(Date.now() + 5000));
    await expect(start(root)).rejects.toThrow('DATABASE_URL is not set');
  });
});

describe('sample replies', () => {
  const ask = (method: string, url: string, body = '') => ({ method, url, body });
  it('match by method and path, the closest one first', () => {
    const shared: SampleReply[] = [{ call: 'GET /api/runs/*', json: 'any' }, { call: 'GET /api/runs/7', json: 'seven' }, { call: 'GET /api/runs?page=2', json: 'two' }, { call: 'GET /api/runs', json: 'all' }];
    const body = (a: ReturnType<typeof ask>, own: SampleReply[] = []) => replyFor(a, own, shared)?.body;
    expect(body(ask('GET', 'http://localhost:8000/api/runs/7'))).toBe('"seven"');
    expect(body(ask('GET', '/api/runs/8'))).toBe('"any"');
    expect(body(ask('GET', '/api/runs?page=2'))).toBe('"two"');
    expect(body(ask('GET', '/api/runs?page=3'))).toBe('"all"');
    expect(body(ask('POST', '/api/runs'))).toBeUndefined();
    expect(body(ask('GET', '/api/runs/7'), [{ call: 'GET /api/runs/7', status: 500, json: 'broken' }])).toBe('"broken"');
  });

  it('tell questions to one address apart by what is asked, and carry a JSON-RPC question\'s id', () => {
    const shared: SampleReply[] = [{ call: 'POST /', when: 'getBalance', json: { value: 5 } }, { call: 'POST /graphql', when: 'Me', json: { data: { me: 1 } } }];
    expect(JSON.parse(replyFor(ask('POST', 'https://rpc.example.com', '{"jsonrpc":"2.0","id":"a1","method":"getBalance"}'), [], shared)!.body)).toEqual({ jsonrpc: '2.0', id: 'a1', result: { value: 5 } });
    expect(JSON.parse(replyFor(ask('POST', '/graphql', '{"operationName":"Me"}'), [], shared)!.body)).toEqual({ data: { me: 1 } });
    expect(replyFor(ask('POST', '/graphql', '{"operationName":"Other"}'), [], shared)).toBeNull();
  });
});

describe('asking once for each project', () => {
  it('keeps the answer outside the project', () => {
    const root = project();
    expect(mayRun(root)).toBeNull();
    rememberMayRun(root, true);
    expect(mayRun(root)).toBe(true);
    rememberMayRun(root, false);
    expect(mayRun(root)).toBe(false);
    expect(fs.readdirSync(root).sort()).toEqual(['api', 'web']);
    expect(mayRun(temp('illuminate-other-'))).toBeNull();
  });
});
