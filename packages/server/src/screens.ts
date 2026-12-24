// Taking screens for a map: what this repo can show (`listScreens`) and a screenshot of one page (`capture`).
// Captures come from the person's installed Chrome, headless, in a throwaway profile (so no logins), and only from
// this machine: a page already served on localhost, or an HTML file in the repo. illuminate never starts the app.
// Each capture is saved under `.illuminate/screens/` with a record of what was visible, which the checker reads.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { IMAGE_TYPES, SCREENS_DIR, capturePaths, isSafeRelativePath, isSecretPath, type Capture, type CapturedElement } from '@illuminate/core';
import { DEFAULT_IGNORE, listRepoFiles } from '@illuminate/facts';
import { findChrome, openChrome, type Chrome } from './chrome';

export { findChrome } from './chrome';

export const CAPTURE_WIDTH = 1280;
export const CAPTURE_HEIGHT = 800;
const COMMON_PORTS = [3000, 3001, 4200, 4321, 5000, 5173, 5174, 8000, 8080, 8888];

export type CaptureTarget = { url: string } | { file: string };
export type CaptureResult = { capture: Capture; png: Buffer; text: string };
/** Opens a page and reports what's on it. Swapped out in tests, which have no browser. */
export type Shooter = (url: string) => Promise<Shot>;
export type Shot = { png: Buffer; title: string; text: string; elements: CapturedElement[]; /** How tall the picture is, when it is the whole page and not only what fits the window. */ height?: number };

/** The URL a target stands for, or why it can't be captured. */
export function resolveTarget(root: string, target: CaptureTarget): { ok: true; url: string; source: Capture['source'] } | { ok: false; reason: string } {
  if ('url' in target) {
    let u: URL;
    try {
      u = new URL(target.url);
    } catch {
      return { ok: false, reason: `"${target.url}" is not a URL.` };
    }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
    if (!local || !/^https?:$/.test(u.protocol)) return { ok: false, reason: 'Only pages served on this machine (http://localhost:…) can be captured.' };
    return { ok: true, url: u.href, source: { kind: 'page', url: u.href } };
  }
  const rel = target.file;
  if (!isSafeRelativePath(rel) || isSecretPath(rel) || !/\.html?$/i.test(rel)) return { ok: false, reason: '`file` must be an .html file inside the repo.' };
  const realRoot = fs.realpathSync(root);
  let real: string;
  try {
    real = fs.realpathSync(path.join(realRoot, rel));
  } catch {
    return { ok: false, reason: `${rel} doesn't exist.` };
  }
  if (!real.startsWith(realRoot + path.sep)) return { ok: false, reason: '`file` must be inside the repo.' };
  return { ok: true, url: pathToFileURL(real).href, source: { kind: 'file', file: rel } };
}

/** Screenshot a target and save it with its record. The text is what a reader of the page would see, for judging it. */
export async function capture(root: string, target: CaptureTarget, shoot: Shooter = shootWithChrome): Promise<{ ok: true; result: CaptureResult } | { ok: false; reason: string }> {
  const resolved = resolveTarget(root, target);
  if (!resolved.ok) return resolved;
  let shot: Shot;
  try {
    shot = await shoot(resolved.url);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, result: { capture: saveCapture(root, shot, resolved.source), png: shot.png, text: shot.text } };
}

/** Saves a picture of a page with the record the checker reads. */
export function saveCapture(root: string, shot: Shot, source: Capture['source']): Capture {
  const id = `scr-${crypto.randomBytes(4).toString('hex')}`;
  const record: Capture = {
    id,
    source,
    title: shot.title.slice(0, 200),
    width: CAPTURE_WIDTH,
    height: shot.height ?? CAPTURE_HEIGHT,
    sha256: crypto.createHash('sha256').update(shot.png).digest('hex'),
    takenAt: new Date().toISOString(),
    elements: shot.elements,
  };
  const p = capturePaths(fs.realpathSync(root), id);
  fs.mkdirSync(path.dirname(p.image), { recursive: true });
  fs.writeFileSync(p.image, shot.png);
  fs.writeFileSync(p.record, `${JSON.stringify(record, null, 2)}\n`);
  return record;
}

/** Drops a capture's picture and record (one nothing shows any more). */
export function dropCapture(root: string, id: string): void {
  const p = capturePaths(fs.realpathSync(root), id);
  for (const f of [p.image, p.record]) fs.rmSync(f, { force: true });
}

/** The tallest picture taken of a whole page. */
const WHOLE_MAX = 3200;
/**
 * Runs in the page: the visible, labelled things in the viewport, and the page's text. `whole`: down the whole page,
 * and its plain words and pictures too, so a person can point at anything they see (ux.ts).
 */
const readPage = (whole: boolean) => `(() => {
  const whole = ${whole};
  const squash = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  if (whole) scrollTo(0, 0);
  const page = Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0);
  const tall = whole ? Math.min(${WHOLE_MAX}, Math.max(innerHeight, page)) : innerHeight;
  const LABELLED = 'button, a, input, select, textarea, h1, h2, h3, h4, label, summary, [role=button], [role=tab], [role=link], img[alt]';
  const out = [];
  const seen = new Set();
  const add = (el, said) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > tall || r.left > innerWidth) return;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return;
    // Something behind a dialog or a panel can't be seen, so it isn't on the screen (below the window there is no telling).
    const cy = r.y + r.height / 2;
    if (!whole || cy < innerHeight) {
      const top = document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, r.x + r.width / 2)), Math.min(innerHeight - 1, Math.max(0, cy)));
      if (top && !el.contains(top) && !top.contains(el)) return;
    }
    const text = squash(said).slice(0, 80);
    if (!text) return;
    const key = el.tagName + '|' + text + '|' + Math.round(r.x) + '|' + Math.round(r.y);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ tag: el.tagName.toLowerCase(), text, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
  };
  const most = whole ? 300 : 150;
  for (const el of document.querySelectorAll(LABELLED)) {
    if (out.length >= most) break;
    add(el, el.innerText || (el.type === 'password' ? '' : el.value) || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('alt'));
  }
  if (whole) for (const el of document.querySelectorAll('body *')) {
    if (out.length >= most) break;
    if (el.closest(LABELLED) || /^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(el.tagName)) continue;
    if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) add(el, el.innerText);
  }
  return JSON.stringify({ title: document.title, text: squash(document.body ? document.body.innerText : '').slice(0, 1500), elements: out, tall });
})()`;

/** One page in headless Chrome: open, wait for load, read, screenshot, close. */
export const shootWithChrome: Shooter = async (url) => {
  const chrome = await openChrome({ width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT });
  try {
    const tab = await chrome.tab();
    const loaded = new Promise<void>((resolve) => {
      chrome.on(tab, (method) => {
        if (method === 'Page.loadEventFired') resolve();
      });
      setTimeout(resolve, 15_000);
    });
    const nav = await chrome.send('Page.navigate', { url }, tab);
    if (typeof nav.errorText === 'string' && nav.errorText) throw new Error(`The page couldn't be opened (${nav.errorText}). Is it running?`);
    await loaded;
    // Client-rendered apps draw after load.
    await new Promise((r) => setTimeout(r, 700));
    return await readTab(chrome, tab);
  } finally {
    chrome.close();
  }
};

/** What is on a tab now: its picture, title, text and labelled things. `whole`: the page all the way down. */
export async function readTab(chrome: Chrome, tab: string, whole = false): Promise<Shot> {
  const read = (await chrome.send('Runtime.evaluate', { expression: readPage(whole), returnByValue: true }, tab)) as { result?: { value?: string } };
  const page = JSON.parse(read.result?.value ?? '{}') as { title?: string; text?: string; elements?: CapturedElement[]; tall?: number };
  const height = whole ? Math.round(page.tall ?? CAPTURE_HEIGHT) : null;
  const beyond = height && height > CAPTURE_HEIGHT ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: CAPTURE_WIDTH, height, scale: 1 } } : {};
  const shot = (await chrome.send('Page.captureScreenshot', { format: 'png', ...beyond }, tab)) as { data: string };
  return { png: Buffer.from(shot.data, 'base64'), title: page.title ?? '', text: page.text ?? '', elements: page.elements ?? [], ...(height ? { height } : {}) };
}

/** A local port that answers with a web page, and its title. */
async function probe(port: number): Promise<{ url: string; title: string } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(500), redirect: 'manual' });
    if (!(res.headers.get('content-type') ?? '').includes('text/html')) return null;
    const title = /<title[^>]*>([^<]*)<\/title>/i.exec((await res.text()).slice(0, 20_000))?.[1]?.trim() ?? '';
    return { url: `http://localhost:${port}/`, title };
  } catch {
    return null;
  }
}

/** What this repo can show, in words for Claude: running local pages, HTML files, preview setups, image files. */
export async function listScreens(root: string, o: { skipPorts?: readonly number[]; ports?: readonly number[] } = {}): Promise<string> {
  const files = listRepoFiles(root, [...DEFAULT_IGNORE]).filter((f) => !isSecretPath(f));
  const html = files.filter((f) => /\.html?$/i.test(f));
  const images = files.filter((f) => IMAGE_TYPES[path.extname(f).toLowerCase()]);
  const stories = files.filter((f) => /\.stories\.[jt]sx?$|\.stories\.mdx$/.test(f));
  const scenes = files.filter((f) => /\.(tscn|unity|prefab)$/.test(f));
  const ports = (o.ports ?? COMMON_PORTS).filter((p) => !(o.skipPorts ?? []).includes(p));
  const pages = (await Promise.all(ports.map(probe))).filter((p): p is { url: string; title: string } => !!p);
  let scripts: Record<string, string> = {};
  try {
    scripts = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {};
  } catch {
    // No package.json, or not readable: nothing to say about scripts.
  }
  const few = (list: string[], max: number) => [...list.slice(0, max).map((f) => `  - ${f}`), ...(list.length > max ? [`  - …and ${list.length - max} more`] : [])];
  const chrome = findChrome();
  return [
    chrome ? 'A browser is available, so illuminate_capture can take screenshots.' : 'No Chrome-like browser was found, so illuminate_capture can\'t take screenshots here. Image files and sketches still work.',
    '',
    pages.length ? 'Pages being served on this machine right now (check the title is this app before using one):' : 'No local web page is being served on the usual ports. illuminate never starts the app itself.',
    ...pages.map((p) => `  - ${p.url}${p.title ? `  "${p.title}"` : ''}`),
    ...(!pages.length && (scripts.dev || scripts.start) ? [`  (The person could start it with \`npm run ${scripts.dev ? 'dev' : 'start'}\`; mention that only if a real screen would clearly help.)`] : []),
    '',
    html.length ? 'HTML files in the repo (capture with `file`):' : 'No HTML files in the repo.',
    ...few(html, 15),
    '',
    stories.length ? `Storybook stories: ${stories.length} (not rendered by illuminate yet; if Storybook is running it shows up as a page above).` : '',
    scenes.length ? `Game scene files: ${scenes.length} (not rendered by illuminate; their sprites can be shown as image files).` : '',
    images.length ? `Image files in the repo (${images.length}); one can be a box's screen when its cited code names it:` : 'No image files in the repo.',
    ...few(images, 15),
    '',
    `Captures are saved under ${SCREENS_DIR}/.`,
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
}
