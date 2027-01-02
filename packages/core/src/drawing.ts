// A drawing of one of the app's screens, for design work: a piece of HTML the agent wrote from the screen's own code,
// whatever the app is written in, with a stylesheet the app's screens share. Nothing has to run for it. Two things are
// checked here, by code:
// - it is only a drawing: a fixed list of tags, no scripts, no links out, and no files but the repo's own pictures and
//   fonts (`repo:<path>`). The page also shows it in a frame that can't run anything (server.ts). One that has to be
//   operated has a `script` beside its HTML, never in it, and runs in a frame that reaches nothing (server's drawings.ts);
// - its words are the app's: each text must be in one of the files it was drawn from, unless it is marked as a sample
//   (`data-sample`: a name, a price). What isn't found is reported, never passed off as the app's.
// How it looks can't be checked, so the page always says a drawing is a drawing.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { isSafeRelativePath } from './format';
import { FRAMES } from './frames';
import { isSecretPath, type RepoReader } from './repo';

export const FrameKind = z.enum(['phone', 'tablet', 'browser', 'window', 'terminal', 'plain']);
export type FrameKind = z.output<typeof FrameKind>;
export { FRAMES };
/** How large a drawing of its own size can be. */
export const FrameSize = z.object({ width: z.number().min(80).max(2400), height: z.number().min(40).max(2400).optional() });

/** The most one screen may take up. A real one is 1 to 6 thousand characters. */
export const MAX_DRAWING = 40_000;
export const MAX_LOOK = 40_000;
/** The most a drawing's script may be. */
export const MAX_SCRIPT = 80_000;
const FONT_TYPES: Record<string, string> = { '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const MAX_FONT_BYTES = 8_000_000;

const TAGS = new Set(('div span p h1 h2 h3 h4 h5 h6 ul ol li dl dt dd a button label input textarea select option img br hr b i strong em small s u sub sup mark code pre kbd blockquote '
  + 'section header footer nav main aside article form fieldset legend figure figcaption table thead tbody tfoot tr td th caption time progress meter '
  + 'svg g path circle ellipse rect line polyline polygon text tspan defs lineargradient radialgradient stop clippath mask use symbol title '
  + 'canvas output details summary marker pattern').split(' '));
const VOID = new Set(['br', 'hr', 'img', 'input']);
const ATTR = /([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g;

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', mdash: '—', ndash: '–', middot: '·', bull: '•', times: '×', copy: '©', larr: '←', rarr: '→' };
const char = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
/** HTML's way of writing characters, and the ways source code has (`\u2019`), as the characters themselves. */
export const plainText = (s: string): string => s
  .replace(/&#x([0-9a-f]{1,6});|&#(\d{1,7});|&([a-z]{2,8});/gi, (all, hex: string, dec: string, name: string) => (hex ? char(parseInt(hex, 16)) : dec ? char(Number(dec)) : NAMED[name.toLowerCase()] ?? all))
  .replace(/\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})/gi, (_, a: string, b: string) => char(parseInt(a ?? b, 16)));

export type DrawnText = { text: string; sample: boolean };
/** The files a stylesheet or a style brings in, and what in it isn't allowed. */
function readStyle(css: string, problems: Set<string>, files: Set<string>) {
  if (/@import/i.test(css)) problems.add('`@import` isn\'t allowed');
  for (const m of css.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) {
    const to = m[2]!.trim();
    if (to.startsWith('repo:')) files.add(to.slice(5));
    else if (!to.startsWith('#') && !/^data:image\//i.test(to)) problems.add(`url(${to.slice(0, 60)}) isn't allowed: only \`url(repo:<path in the repo>)\``);
  }
}

/** Reads a drawing's HTML: its texts, the repo's files it shows, and what in it isn't allowed. */
export function readDrawing(html: string): { texts: DrawnText[]; files: string[]; problems: string[] } {
  const problems = new Set<string>();
  const files = new Set<string>();
  const texts: DrawnText[] = [];
  if (html.length > MAX_DRAWING) problems.add(`it is ${html.length} characters long; keep a screen under ${MAX_DRAWING}`);
  const stack: { tag: string; sample: boolean }[] = [];
  const sample = () => stack.some((s) => s.sample);
  const say = (raw: string, isSample: boolean) => {
    const text = plainText(raw).replace(/\s+/g, ' ').trim();
    if (text) texts.push({ text, sample: isSample });
  };
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    say(html.slice(at, open < 0 ? undefined : open), sample());
    if (open < 0) break;
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      // A browser ends these sooner than they look: what follows would be read as part of the page.
      if (/^<!---?>/.test(html.slice(open, open + 6)) || html.slice(open, end < 0 ? undefined : end).includes('--!>')) problems.add('a comment is malformed; leave comments out');
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    const tag = /^<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/.exec(html.slice(open));
    if (!tag) {
      problems.add(`"${html.slice(open, open + 30)}" isn't a tag; write a "<" in the text as &lt;`);
      at = open + 1;
      continue;
    }
    at = open + tag[0].length;
    const name = tag[2]!.toLowerCase();
    if (!TAGS.has(name)) problems.add(`<${name}> isn't allowed in a drawing`);
    if (tag[1]) {
      const i = stack.map((s) => s.tag).lastIndexOf(name);
      if (i >= 0) stack.length = i;
      continue;
    }
    const attrs = new Map<string, string>();
    for (const m of tag[3]!.replace(/\/\s*$/, '').matchAll(ATTR)) attrs.set(m[1]!.toLowerCase(), m[2] ?? m[3] ?? m[4] ?? '');
    for (const [k, v] of attrs) {
      if (/^on/.test(k) || ['srcdoc', 'action', 'formaction', 'target', 'http-equiv', 'srcset', 'ping'].includes(k)) problems.add(`\`${k}\` isn't allowed`);
      if ((k === 'href' || k === 'xlink:href') && v && !v.startsWith('#')) problems.add(`\`${k}="${v.slice(0, 60)}"\` isn't allowed: leave it out, nothing in a drawing goes anywhere`);
      if (k === 'src') {
        if (v.startsWith('repo:')) files.add(plainText(v.slice(5)));
        else if (!/^data:image\//i.test(v)) problems.add(`\`src="${v.slice(0, 60)}"\` isn't allowed: use \`repo:<path in the repo>\`, or draw it`);
      }
      if (/url\(/i.test(v) || k === 'style') readStyle(v, problems, files);
    }
    const marked = attrs.has('data-sample');
    for (const k of ['placeholder', 'value', 'alt']) {
      // What a box is ticked with, or a slider stands at, isn't a word on the screen.
      if (k === 'value' && !/^(|text|email|search|tel|url|password|number|submit|button)$/.test(attrs.get('type') ?? '')) continue;
      if (attrs.get(k)) say(attrs.get(k)!, marked || sample());
    }
    if (!VOID.has(name) && !/\/\s*$/.test(tag[3]!)) stack.push({ tag: name, sample: marked });
  }
  return { texts, files: [...files], problems: [...problems] };
}

/** The stylesheet the screens share: the files it brings in, and what in it isn't allowed. */
export function readLook(css: string): { files: string[]; problems: string[] } {
  const problems = new Set<string>();
  const files = new Set<string>();
  if (css.length > MAX_LOOK) problems.add(`it is ${css.length} characters long; keep it under ${MAX_LOOK}`);
  // It stands in a <style>, which only this ends; other tags are the text of a picture (`data:image/svg+xml,<svg …`).
  if (/<\/style/i.test(css)) problems.add('`</style` isn\'t allowed: only CSS goes there');
  readStyle(css, problems, files);
  return { files: [...files], problems: [...problems] };
}

/** What is wrong with a script as it is written. Whether it works only shows when it runs. */
export const readScript = (script: string): string[] => (script.length > MAX_SCRIPT ? [`its script is ${script.length} characters long; keep it under ${MAX_SCRIPT}`] : []);

const even = (s: string) => plainText(s).replace(/[‘’`´]/g, '\'').replace(/[“”]/g, '"').replace(/\s+/g, ' ').toLowerCase();
const bare = (s: string) => even(s).replace(/[^\p{L}\p{N}]+/gu, '');
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The drawn words that none of the files has. A whole text is looked for as it is; a longer one (three words or more)
 * also with only its letters compared, since code breaks long texts up (`'one ' + 'two'`, a bold word in the middle).
 */
export function wordsNotIn(texts: readonly DrawnText[], sources: readonly string[]): string[] {
  const evened = sources.map(even);
  const bared = sources.map(bare);
  const missing = new Set<string>();
  for (const { text, sample } of texts) {
    const letters = bare(text);
    if (sample || !letters) continue;
    const whole = new RegExp(`(?<![\\p{L}\\p{N}])${literal(even(text).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))}(?![\\p{L}\\p{N}])`, 'u');
    if (evened.some((s) => whole.test(s))) continue;
    if (text.split(/\s+/).length >= 3 && bared.some((s) => s.includes(letters))) continue;
    missing.add(text);
  }
  return [...missing];
}

/** A font file inside the repo (installed packages included), as its real path, or why not. */
export function repoFont(root: string, rel: string): { ok: true; path: string; type: string } | { ok: false; reason: string } {
  if (!isSafeRelativePath(rel) || isSecretPath(rel)) return { ok: false, reason: `${rel} can't be read` };
  const type = FONT_TYPES[path.extname(rel).toLowerCase()];
  if (!type) return { ok: false, reason: `${rel} is not a font file` };
  try {
    const realRoot = fs.realpathSync(root);
    const real = fs.realpathSync(path.join(realRoot, rel));
    const stat = fs.statSync(real);
    if (!real.startsWith(realRoot + path.sep)) return { ok: false, reason: `${rel} is outside the repo` };
    if (!stat.isFile() || stat.size > MAX_FONT_BYTES) return { ok: false, reason: `${rel} can't be shown` };
    return { ok: true, path: real, type };
  } catch {
    return { ok: false, reason: `${rel} doesn't exist` };
  }
}

/** The text of the files a screen was drawn from that can be read, by path. */
export function sourcesOf(files: readonly string[], repo: RepoReader): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files) {
    const text = repo.text(f);
    if (text !== null) out.set(f, text);
  }
  return out;
}
