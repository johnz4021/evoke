// The Chrome (or Chromium, Edge, Brave) already on this machine, driven headless over the DevTools protocol in a
// throwaway profile: no logins, and nothing of it left afterwards. Used for a screenshot of one page (screens.ts) and
// for the real screens of an app Evoke runs privately (app-shots.ts).
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WebSocket } from 'ws';

const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/snap/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

/** The Chrome (or Chromium, Edge, Brave) already on this machine; `EVOKE_CHROME` overrides. */
export function findChrome(): string | null {
  const given = process.env.EVOKE_CHROME;
  if (given) return fs.existsSync(given) ? given : null;
  return CHROME_PATHS.find((p) => fs.existsSync(p)) ?? null;
}

type Params = Record<string, unknown>;
export type Chrome = {
  send(method: string, params?: Params, sessionId?: string): Promise<Params>;
  /** Every event of a session, until the browser closes. */
  on(sessionId: string, listener: (method: string, params: Params) => void): void;
  /** A blank tab in a profile of its own (its cookies and storage are no other tab's); returns its session. */
  tab(): Promise<string>;
  /** Closes a tab, and its profile with it. */
  shut(sessionId: string): Promise<void>;
  /** Whether it is still there. */
  alive(): boolean;
  close(): void;
};

export async function openChrome(o: { width: number; height: number; args?: string[] }): Promise<Chrome> {
  const chrome = findChrome();
  if (!chrome) throw new Error('No Chrome, Chromium, Edge or Brave was found on this machine, so no screen can be captured. Use an image file or a sketch instead.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'evoke-chrome-'));
  const child = spawn(chrome, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--hide-scrollbars', '--mute-audio', `--window-size=${o.width},${o.height}`, ...(o.args ?? []), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let socket: WebSocket | null = null;
  const waiting = new Map<number, { resolve: (v: Params) => void; reject: (e: Error) => void }>();
  const close = () => {
    socket?.close();
    child.kill('SIGKILL');
    for (const w of waiting.values()) w.reject(new Error('The browser was closed.'));
    waiting.clear();
    // Chrome may still be letting go of the profile; a leftover temp folder is harmless.
    setTimeout(() => fs.rm(profile, { recursive: true, force: true }, () => {}), 500).unref?.();
  };
  try {
    const endpoint = await new Promise<string>((resolve, reject) => {
      let err = '';
      const timer = setTimeout(() => reject(new Error('The browser took too long to start.')), 45_000);
      const fail = (e: Error) => {
        clearTimeout(timer);
        reject(e);
      };
      child.stderr!.on('data', (d: Buffer) => {
        err += d.toString();
        const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
        if (m) {
          clearTimeout(timer);
          resolve(m[1]!);
        }
      });
      child.on('exit', () => fail(new Error('The browser closed before it could open the page.')));
      child.on('error', fail);
    });
    const ws = new WebSocket(endpoint, { maxPayload: 256_000_000 });
    socket = ws;
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', reject);
    });
    let n = 0;
    const contexts = new Map<string, unknown>();
    const listeners = new Map<string, ((method: string, params: Params) => void)[]>();
    ws.on('message', (data) => {
      const m = JSON.parse(String(data)) as { id?: number; method?: string; params?: Params; sessionId?: string; result?: Params; error?: { message: string } };
      if (m.id !== undefined) {
        const w = waiting.get(m.id);
        waiting.delete(m.id);
        if (m.error) w?.reject(new Error(m.error.message));
        else w?.resolve(m.result ?? {});
      } else if (m.method && m.sessionId) for (const l of listeners.get(m.sessionId) ?? []) l(m.method, m.params ?? {});
    });
    const send = (method: string, params: Params = {}, sessionId?: string) =>
      new Promise<Params>((resolve, reject) => {
        const id = ++n;
        waiting.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      });
    return {
      send,
      on: (sessionId, l) => void listeners.set(sessionId, [...(listeners.get(sessionId) ?? []), l]),
      async tab() {
        const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
        const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
        const { sessionId } = (await send('Target.attachToTarget', { targetId, flatten: true })) as { sessionId: string };
        contexts.set(sessionId, browserContextId);
        await send('Page.enable', {}, sessionId);
        await send('Emulation.setDeviceMetricsOverride', { width: o.width, height: o.height, deviceScaleFactor: 1, mobile: false }, sessionId);
        return sessionId;
      },
      async shut(sessionId) {
        const browserContextId = contexts.get(sessionId);
        contexts.delete(sessionId);
        listeners.delete(sessionId);
        if (browserContextId) await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
      },
      alive: () => child.exitCode === null && ws.readyState === WebSocket.OPEN,
      close,
    };
  } catch (err) {
    close();
    throw err;
  }
}
