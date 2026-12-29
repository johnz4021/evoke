// Pictures of the running app's screens: reading what is on a page in the browser (`readTab`), and keeping its picture
// under `.illuminate/screens/` with a record of what was visible, which the checker reads.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { capturePaths, type Capture, type CapturedElement } from '@illuminate/core';
import type { Chrome } from './chrome';

export const CAPTURE_WIDTH = 1280;
export const CAPTURE_HEIGHT = 800;

export type Shot = { png: Buffer; title: string; text: string; elements: CapturedElement[]; /** How tall the picture is, when it is the whole page and not only what fits the window. */ height?: number };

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

/** What is on a tab now: its picture, title, text and labelled things. `whole`: the page all the way down. */
export async function readTab(chrome: Chrome, tab: string, whole = false): Promise<Shot> {
  const read = (await chrome.send('Runtime.evaluate', { expression: readPage(whole), returnByValue: true }, tab)) as { result?: { value?: string } };
  const page = JSON.parse(read.result?.value ?? '{}') as { title?: string; text?: string; elements?: CapturedElement[]; tall?: number };
  const height = whole ? Math.round(page.tall ?? CAPTURE_HEIGHT) : null;
  const beyond = height && height > CAPTURE_HEIGHT ? { captureBeyondViewport: true, clip: { x: 0, y: 0, width: CAPTURE_WIDTH, height, scale: 1 } } : {};
  const shot = (await chrome.send('Page.captureScreenshot', { format: 'png', ...beyond }, tab)) as { data: string };
  return { png: Buffer.from(shot.data, 'base64'), title: page.title ?? '', text: page.text ?? '', elements: page.elements ?? [], ...(height ? { height } : {}) };
}
