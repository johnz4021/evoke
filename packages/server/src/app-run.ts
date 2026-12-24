// Running the person's web app privately, so its real screens can be pictured: a copy of it, in a folder of
// illuminate's own, served by its own dev server (Next.js or Vite) on this machine only. Nothing is written to the
// project. The copy leaves out secrets (`.env` and the like), git history and local databases, and the app gets none of
// the person's environment. What it asks for over the network is answered by `answer` (the sample replies) and nothing
// else: a small file loaded before the app's server turns its requests over to illuminate and refuses every other
// connection, and on a Mac the system's own sandbox also keeps it from the network, the person's files, and writing
// anywhere but its copy.
//
// Only ever called once the person has said yes for this project (app-consent.ts): it runs the project's code.
import { spawn, type ChildProcess } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { isSecretPath } from '@illuminate/core';
import type { Asked, Reply } from './app-plan';

export type WebApp = {
  kind: 'next' | 'vite';
  /** The app's folder, relative to the repo ('' for the repo itself). */
  dir: string;
  /** What has to be copied for it to run: the app's folder, or the whole repo when it is part of a workspace. */
  copy: string;
  /** The framework's command, relative to the repo. */
  bin: string;
};

const readJson = (file: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
};
const rel = (root: string, p: string) => path.relative(root, p).split(path.sep).join('/');

/** The folders from `dir` up to the repo's own, innermost first. */
function upFrom(root: string, dir: string): string[] {
  const out: string[] = [];
  for (let d = path.resolve(root, dir); d === root || d.startsWith(root + path.sep); d = path.dirname(d)) {
    out.push(d);
    if (d === root) break;
  }
  return out;
}

/**
 * The web app these files belong to, if illuminate can run it: Next.js or Vite, with its packages installed. The one
 * most of the files are in, when there are several.
 */
export function findWebApp(rootGiven: string, files: readonly string[]): { ok: true; app: WebApp } | { ok: false; reason: string } {
  const root = fs.realpathSync(rootGiven);
  const votes = new Map<string, { n: number; kind: WebApp['kind'] }>();
  for (const f of files) {
    for (const dir of upFrom(root, path.dirname(f))) {
      const pkg = readJson(path.join(dir, 'package.json'));
      if (!pkg) continue;
      const deps = { ...(pkg.dependencies as object | undefined), ...(pkg.devDependencies as object | undefined) } as Record<string, string>;
      const kind = deps.next ? 'next' : deps.vite ? 'vite' : null;
      if (!kind) continue;
      const v = votes.get(dir) ?? { n: 0, kind };
      votes.set(dir, { ...v, n: v.n + 1 });
      break;
    }
  }
  const best = [...votes].sort((a, b) => b[1].n - a[1].n)[0];
  if (!best) return { ok: false, reason: 'this isn\'t a Next.js or Vite app' };
  const [dir, { kind }] = best;
  const bin = upFrom(root, dir).map((d) => path.join(d, 'node_modules', kind, kind === 'next' ? 'dist/bin/next' : 'bin/vite.js')).find((p) => fs.existsSync(p));
  if (!bin) return { ok: false, reason: 'its packages aren\'t installed' };
  const workspace = upFrom(root, dir).slice(1).find((d) => readJson(path.join(d, 'package.json'))?.workspaces || fs.existsSync(path.join(d, 'pnpm-workspace.yaml')));
  return { ok: true, app: { kind, dir: rel(root, dir), copy: rel(root, workspace ?? dir), bin: rel(root, bin) } };
}

/** Never copied: git, build output, editors' and tools' folders. Secrets and databases are left out as well. */
const SKIP = new Set(['.git', '.next', '.turbo', '.vercel', '.netlify', '.illuminate', '.codemap', '.cache', '.venv', 'venv', '__pycache__', 'coverage', '.DS_Store', '.claude', '.cursor', '.specstory']);
const DATABASE = /\.(db|sqlite3?|db-wal|db-shm|sqlite-wal|sqlite-shm)$/i;
export const copied = (relPath: string): boolean => !SKIP.has(path.posix.basename(relPath)) && !DATABASE.test(relPath) && !isSecretPath(relPath);

/** Where private copies live: illuminate's cache, never the project. */
export const runsDir = () => path.join(process.env.ILLUMINATE_RUNS ?? path.join(os.homedir(), '.cache', 'illuminate', 'apps'));

const run = (cmd: string, args: string[]) =>
  new Promise<boolean>((resolve) => {
    const p = spawn(cmd, args, { stdio: 'ignore' });
    p.on('error', () => resolve(false));
    p.on('exit', (code) => resolve(code === 0));
  });
/** A folder of packages, copied as clones where the disk can (a Mac's, some Linux ones): quick, and takes no space. */
async function copyPackages(from: string, to: string): Promise<void> {
  await fs.promises.rm(to, { recursive: true, force: true });
  const ok = process.platform === 'darwin' ? await run('/bin/cp', ['-cR', from, to]) : process.platform === 'linux' ? await run('cp', ['-R', '--reflink=auto', from, to]) : false;
  if (ok) return;
  await fs.promises.rm(to, { recursive: true, force: true });
  await fs.promises.cp(from, to, { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
}

/** Copies nobody has used for a month go: one can be as big as the project's packages. */
async function dropOldCopies(keep: string): Promise<void> {
  const month = 30 * 24 * 3600_000;
  for (const name of await fs.promises.readdir(runsDir()).catch(() => [])) {
    const dir = path.join(runsDir(), name);
    if (dir === keep || !/^[0-9a-f]{16}$/.test(name)) continue;
    const used = await fs.promises.stat(path.join(dir, 'used')).catch(() => null);
    if (used && Date.now() - used.mtimeMs > month) await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The private copy, brought up to date: the source afresh each time, the installed packages only when they changed, and
 * what the app's own tools built there last time kept, so the next run starts quickly.
 */
export async function copyApp(rootGiven: string, app: WebApp): Promise<string> {
  const root = fs.realpathSync(rootGiven);
  const home = path.join(runsDir(), crypto.createHash('sha256').update(`${root}\0${app.copy}`).digest('hex').slice(0, 16));
  const to = path.join(home, 'app');
  await fs.promises.mkdir(to, { recursive: true, mode: 0o700 });
  await fs.promises.writeFile(path.join(home, 'used'), '');
  void dropOldCopies(home);
  const stampFile = path.join(home, 'packages.json');
  const stamps = (readJson(stampFile) ?? {}) as Record<string, string>;
  const packages: string[] = [];
  const sync = async (dir: string): Promise<void> => {
    const from = path.join(root, dir);
    const into = path.join(root === from ? to : path.join(to, path.relative(path.join(root, app.copy), from)));
    await fs.promises.mkdir(into, { recursive: true });
    const here = await fs.promises.readdir(from, { withFileTypes: true });
    const keep = new Set(['node_modules', '.next']);
    for (const e of here) {
      const r = dir ? `${dir}/${e.name}` : e.name;
      if (e.name === 'node_modules') {
        if (e.isDirectory()) packages.push(r);
        continue;
      }
      if (!copied(r)) continue;
      keep.add(e.name);
      const target = path.join(into, e.name);
      if (e.isDirectory()) await sync(r);
      else if (e.isFile()) await fs.promises.copyFile(path.join(from, e.name), target, fs.constants.COPYFILE_FICLONE);
      else if (e.isSymbolicLink()) {
        // A link to something inside the project still works in the copy; one that leaves it is left out.
        const real = await fs.promises.realpath(path.join(from, e.name)).catch(() => null);
        if (!real || !(real + path.sep).startsWith(root + path.sep) || !copied(rel(root, real))) continue;
        await fs.promises.rm(target, { recursive: true, force: true });
        await fs.promises.symlink(await fs.promises.readlink(path.join(from, e.name)), target);
      }
    }
    for (const name of await fs.promises.readdir(into)) if (!keep.has(name)) await fs.promises.rm(path.join(into, name), { recursive: true, force: true });
  };
  await sync(app.copy);
  for (const p of packages) {
    const from = path.join(root, p);
    const lock = path.join(from, '.package-lock.json');
    const stamp = [fs.statSync(from).mtimeMs, fs.existsSync(lock) ? fs.statSync(lock).mtimeMs : 0].join(':');
    const into = path.join(to, path.relative(path.join(root, app.copy), from));
    if (stamps[p] === stamp && fs.existsSync(into)) continue;
    await copyPackages(from, into);
    stamps[p] = stamp;
    await fs.promises.writeFile(stampFile, JSON.stringify(stamps));
  }
  return to;
}

/** What the app is made of right now: each file that is in the copy, with its size and when it was written. */
export type AppFiles = ReadonlyMap<string, string>;

/** Looks over the files `copyApp` copies (not the installed packages). Names, sizes and times only: nothing is read. */
export async function appFiles(rootGiven: string, app: WebApp): Promise<AppFiles> {
  const root = fs.realpathSync(rootGiven);
  const out = new Map<string, string>();
  const look = async (dir: string): Promise<void> => {
    for (const e of await fs.promises.readdir(path.join(root, dir), { withFileTypes: true }).catch(() => [])) {
      const r = dir ? `${dir}/${e.name}` : e.name;
      if (e.name === 'node_modules' || !copied(r)) continue;
      if (e.isDirectory()) await look(r);
      else if (e.isFile()) {
        const st = await fs.promises.stat(path.join(root, r)).catch(() => null);
        if (st) out.set(r, `${st.size}:${st.mtimeMs}`);
      }
    }
  };
  await look(app.copy);
  return out;
}

/** The files written, made or deleted between two looks, sorted. */
export const filesBetween = (before: AppFiles, after: AppFiles): string[] =>
  [...new Set([...before.keys(), ...after.keys()])].filter((f) => before.get(f) !== after.get(f)).sort();

/**
 * Brings only these files of a copy up to date, so its running app sees just what changed (`copyApp` writes every file,
 * which makes a dev server build everything again). The same files are left out as there.
 */
export async function syncFiles(rootGiven: string, app: WebApp, at: string, files: readonly string[]): Promise<void> {
  const root = fs.realpathSync(rootGiven);
  for (const f of files) {
    const under = path.posix.relative(app.copy || '.', f);
    if (!under || under.startsWith('..') || !f.split('/').every((_, i, all) => copied(all.slice(0, i + 1).join('/')))) continue;
    const from = path.join(root, f);
    const to = path.join(at, under);
    const st = await fs.promises.lstat(from).catch(() => null);
    if (!st) await fs.promises.rm(to, { force: true });
    else if (st.isFile()) {
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.copyFile(from, to);
    }
  }
}

/**
 * Loaded into the app's server before its own code. Its `fetch` asks illuminate instead of the network; a connection is
 * refused if it leaves this machine, or goes to something that was already running on it (a database, another server):
 * only what the app itself starts (its own workers) can be reached. Plain JavaScript in a string, so the published
 * package needs no extra file.
 */
const PRELOAD = `'use strict';
const net = require('net'), dns = require('dns'), http = require('http');
const ASK = process.env.ILLUMINATE_ASK, TAKEN = new Set(process.env.ILLUMINATE_TAKEN.split(','));
const local = /^(localhost|127\\.0\\.0\\.1|::1|0\\.0\\.0\\.0|::)$/;
const refused = (what) => Object.assign(new Error('illuminate runs this app with no network: ' + what), { code: 'ECONNREFUSED' });
const lookup = dns.lookup;
dns.lookup = function (host, ...a) {
  if (!host || local.test(host)) return lookup.call(dns, host, ...a);
  const cb = a[a.length - 1];
  process.nextTick(() => cb(refused(host)));
};
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  const o = Array.isArray(a[0]) ? a[0][0] : a[0] && typeof a[0] === 'object' ? a[0] : typeof a[0] === 'string' && isNaN(a[0]) ? { path: a[0] } : { port: a[0], host: typeof a[1] === 'string' ? a[1] : undefined };
  const port = String(o.port || '');
  const ok = o.path ? !/docker|postgres|mysql|redis|mongo/i.test(o.path) : (!o.host || local.test(o.host)) && !TAKEN.has(port);
  if (ok) return connect.apply(this, a);
  process.nextTick(() => this.destroy(refused((o.host || 'localhost') + ':' + port)));
  return this;
};
// Stops with illuminate, however illuminate went.
const mine = Number(process.env.ILLUMINATE_PID);
setInterval(() => { try { process.kill(mine, 0); } catch { process.exit(); } }, 2000).unref();
const ask = (body) => new Promise((resolve, reject) => {
  const req = http.request(ASK, { method: 'POST', agent: false }, (res) => { let s = ''; res.on('data', (d) => (s += d)); res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } }); });
  req.on('error', reject);
  req.end(JSON.stringify(body));
});
globalThis.fetch = async function (input, init) {
  const req = new Request(input, init);
  const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
  const r = await ask({ method: req.method, url: req.url, body });
  return new Response([204, 205, 304].includes(r.status) ? null : r.body, { status: r.status, headers: { 'content-type': r.type } });
};
`;

/** A Mac's sandbox for the app: no network but this machine, no reading the person's files, no writing but its copy. */
const sandboxProfile = (home: string) => {
  const q = JSON.stringify;
  const me = fs.realpathSync(os.homedir());
  const node = path.dirname(path.dirname(fs.realpathSync(process.execPath)));
  const tmp = fs.realpathSync(os.tmpdir());
  return [
    '(version 1)', '(allow default)',
    '(deny network-outbound)', '(allow network-outbound (remote ip "localhost:*"))', `(allow network-outbound (remote unix-socket (subpath ${q(home)})))`, `(allow network-outbound (remote unix-socket (subpath ${q(tmp)})))`,
    `(deny file-read-data (subpath ${q(me)}))`, `(allow file-read-data (subpath ${q(home)}) (subpath ${q(node)}))`,
    '(deny file-write*)', `(allow file-write* (subpath ${q(home)}) (subpath ${q(tmp)}) (subpath "/dev"))`,
  ].join('\n');
};

/** Where databases and the like usually listen: never reachable, even if one starts later. */
const DATABASE_PORTS = [1433, 3306, 5432, 5433, 6379, 8123, 9042, 9200, 11211, 26257, 27017, 54321, 54322];
/** The ports something on this machine already answers on, so the app can be kept from them. */
async function takenPorts(): Promise<number[]> {
  const said = await new Promise<string>((resolve) => {
    const [cmd, args] = process.platform === 'darwin' ? ['/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fn']] as const
      : process.platform === 'win32' ? ['netstat', ['-ano', '-p', 'TCP']] as const : ['cat', ['/proc/net/tcp', '/proc/net/tcp6']] as const;
    let out = '';
    const p = spawn(cmd, [...args], { stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => p.kill(), 5000);
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.on('error', () => resolve(''));
    p.on('close', () => {
      clearTimeout(timer);
      resolve(out);
    });
  });
  const ports = process.platform === 'linux'
    ? [...said.matchAll(/^\s*\d+: [0-9A-F]+:([0-9A-F]{4}) \S+ 0A/gm)].map((m) => parseInt(m[1]!, 16))
    : [...said.matchAll(process.platform === 'darwin' ? /^n\S*:(\d+)$/gm : /:(\d+)\s+\S+\s+LISTENING/g)].map((m) => Number(m[1]));
  return [...new Set([...DATABASE_PORTS, ...ports])];
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

export type RunningApp = { origin: string; /** What the app's server printed, the end of it. */ log(): string; stop(): void };

/** Names a made-up setting may not use: they change how the server itself runs, not what the app sees. */
const RESERVED = /^(NODE_|npm_|LD_|DYLD_|ILLUMINATE_|PATH$|HOME$|TMPDIR$|SHELL$|__)/i;

/** Starts the app's dev server in its copy, and waits for it to take requests. */
export async function startApp(o: {
  app: WebApp;
  /** The copy (`copyApp`). */
  at: string;
  env?: readonly { name: string; value: string }[];
  answer: (asked: Asked) => Reply;
  signal?: AbortSignal;
}): Promise<RunningApp> {
  const home = fs.realpathSync(path.dirname(o.at));
  const taken = await takenPorts();
  const preload = path.join(home, 'preload.cjs');
  fs.writeFileSync(preload, PRELOAD);

  const key = crypto.randomBytes(12).toString('hex');
  const answers = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on('data', (d: Buffer) => parts.push(d));
    req.on('end', () => {
      if (req.url !== `/${key}`) return void res.writeHead(404).end();
      let reply: Reply;
      try {
        reply = o.answer(JSON.parse(Buffer.concat(parts).toString('utf8')) as Asked);
      } catch {
        reply = { status: 500, type: 'text/plain', body: '' };
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
    });
  });
  await new Promise<void>((resolve) => answers.listen(0, '127.0.0.1', resolve));
  const askPort = (answers.address() as net.AddressInfo).port;

  const port = await freePort();
  const inCopy = (p: string) => path.join(fs.realpathSync(o.at), path.posix.relative(o.app.copy || '.', p || '.'));
  const cwd = inCopy(o.app.dir);
  const args = [inCopy(o.app.bin), ...(o.app.kind === 'next' ? ['dev', '-H', '127.0.0.1', '-p', String(port)] : ['--host', '127.0.0.1', '--port', String(port), '--strictPort'])];
  // The copy's own home and nothing of the person's environment: settings there may hold keys.
  const own = path.join(home, 'home');
  fs.mkdirSync(own, { recursive: true });
  const env: Record<string, string> = {
    ...Object.fromEntries((o.env ?? []).filter((e) => /^[A-Za-z][A-Za-z0-9_]*$/.test(e.name) && !RESERVED.test(e.name)).map((e) => [e.name, e.value])),
    PATH: [path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter),
    HOME: own, TMPDIR: os.tmpdir(), NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1', BROWSER: 'none', NO_COLOR: '1',
    ILLUMINATE_ASK: `http://127.0.0.1:${askPort}/${key}`, ILLUMINATE_TAKEN: taken.join(','), ILLUMINATE_PID: String(process.pid),
    NODE_OPTIONS: `--require ${JSON.stringify(preload)}`,
    ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' } : {}),
  };
  const sandbox = process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec');
  const child: ChildProcess = sandbox
    ? spawn('/usr/bin/sandbox-exec', ['-p', sandboxProfile(home), process.execPath, ...args], { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    : spawn(process.execPath, args, { cwd, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [child.stdout!, child.stderr!]) s.on('data', (d: Buffer) => (log = (log + d.toString()).slice(-20_000)));
  let gone = false;
  child.on('exit', () => (gone = true));
  child.on('error', (e) => {
    gone = true;
    log += e.message;
  });
  const stop = () => {
    process.off('exit', stop);
    answers.close();
    if (gone || !child.pid) return;
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
    else try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
  };
  // Never outlives illuminate.
  process.on('exit', stop);
  o.signal?.addEventListener('abort', stop, { once: true });

  const until = Date.now() + 60_000;
  for (;;) {
    if (o.signal?.aborted) throw new Error('Stopped.');
    if (gone) {
      stop();
      throw new Error(`The app's server stopped before it was ready: ${lastLines(log)}`);
    }
    const open = await new Promise<boolean>((resolve) => {
      const c = net.connect(port, '127.0.0.1', () => {
        c.destroy();
        resolve(true);
      });
      c.on('error', () => resolve(false));
    });
    if (open) break;
    if (Date.now() > until) {
      stop();
      throw new Error(`The app's server took too long to start: ${lastLines(log)}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { origin: `http://127.0.0.1:${port}`, log: () => log, stop };
}

export const lastLines = (log: string, n = 6) => log.replace(/\u001b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim()).filter(Boolean).slice(-n).join(' / ').slice(-700);
