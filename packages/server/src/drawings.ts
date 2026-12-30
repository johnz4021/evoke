// The app's screens, drawn from its code. The agent reads what a screen is
// made of (its layout, colours, type, words) and writes it as a piece of HTML, so it works for any kind of app, and
// nothing has to be installed or run. The screens share one stylesheet, the app's own look, written once. Each drawing
// is checked by code (core/drawing.ts): only a drawing, and its words found in the files it was drawn from.
//
// Kept beside the flow (`.evoke/drawings/<id>.json`), not in it: how a flow is saved stays as it is. Each remembers what
// its files held, so a drawing whose code has changed since says so (`stale`).
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRepoReader, FRAMES, readDrawing, readLook, repoFont, repoImage, sourcesOf, wordsNotIn, type CodeMap, type FrameKind, type MapNode } from '@evoke/core';
import type { Agent, Progress } from './agent';
import { drawAgainPrompt, drawScreensPrompt } from './drawing-prompts';
import type { Status } from './maker';
import { DRAWINGS_SCHEMA, RawDrawings, type RawVersion } from './schemas';
import type { StoredMap } from './store';

/** A drawing on its own: `css` is what it needs beside the shared stylesheet; `light`: the system's bars over it are light. */
export type Sketch = { html: string; css?: string; light?: true };
type Drawn = { html: string; light?: true; /** The files it was drawn from, and what they held then. */ files: string[]; print: string; /** Words in none of them. */ notFound: string[] };
/** What screens share: what people use the app in, and its stylesheet. */
export type AppLook = { frame: FrameKind; css: string };
export type DrawingSet = AppLook & { version: 1; screens: Record<string, Drawn> };
/** A set of drawings with another look: that of a version of the flow that has its own. */
export const inLook = (look: AppLook | undefined, set: DrawingSet | null): DrawingSet | null => (look ? { version: 1, frame: look.frame, css: look.css, screens: set?.screens ?? {} } : set);
export type DrawingsState = {
  frame: FrameKind;
  /** The size every screen is drawn at. */
  width: number;
  height: number;
  /** `v` names the drawing as it is now: another one, another name. */
  screens: Record<string, { v: string; stale: boolean; notFound: string[]; files: string[] }>;
};

/** Screens asked for at a time: the first few soon, then the rest, each shown as it comes. */
const FIRST = 3;
const THEN = 4;
/** How many drawings are kept ready to be fetched (each is a few KB). */
const MOST_PAGES = 3000;
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Where a repo file is served, as it can stand inside a `url()` or an attribute. */
const assetUrl = (file: string, token: string) => `/api/repo-asset?file=${encodeURIComponent(file).replace(/[()'*!]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}&t=${encodeURIComponent(token)}`;
const withAssets = (s: string, token: string, between = '&') => s
  .replace(/url\(\s*(["']?)repo:(.*?)\1\s*\)/gi, (_, _q: string, f: string) => `url(${assetUrl(f.trim(), token).replace('&', between)})`)
  .replace(/\bsrc\s*=\s*(["'])repo:(.*?)\1/gi, (_, _q: string, f: string) => `src="${assetUrl(f, token).replace('&', '&amp;')}"`);

/** Nothing has a look of its own but what the drawing gives it: apps other than web pages have no browser defaults. */
const RESET = `*,*::before,*::after{box-sizing:border-box}
*{margin:0;padding:0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit;text-align:inherit;text-decoration:none;list-style:none;border-collapse:collapse;outline:0}
html{overflow:hidden;-webkit-font-smoothing:antialiased}
button,input,textarea,select{appearance:none;-webkit-appearance:none;border-radius:0;min-width:0}
button{text-align:center}
::placeholder{color:inherit;opacity:1}
svg{display:block;flex:none;overflow:visible}img{display:block;max-width:100%}title{display:none}
body{position:relative;display:flex;flex-direction:column;font:400 16px/1.4 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;color:#111;background:#fff}
body>:first-child{flex:1 0 auto}
.ill-bar{position:absolute!important;left:0;right:0;pointer-events:none}`;
function systemBars(frame: FrameKind, light: boolean): string {
  const ink = light ? '#fff' : '#111';
  if (frame !== 'phone' && frame !== 'tablet') return '';
  const pad = frame === 'phone' ? '18px 28px 0 44px' : '6px 18px 0';
  const size = frame === 'phone' ? 17 : 13;
  return `<div class="ill-bar" aria-hidden="true" style="top:0;display:flex;justify-content:space-between;align-items:center;padding:${pad};color:${ink};font:600 ${size}px/22px -apple-system,system-ui,sans-serif"><span>9:41</span><svg width="27" height="13" viewBox="0 0 27 13" fill="none"><rect x=".5" y=".5" width="22" height="12" rx="3.6" stroke="${ink}" opacity=".4"/><rect x="2" y="2" width="19" height="9" rx="2.3" fill="${ink}"/><path d="M24.4 4.3v4.4c.9-.4 1.5-1.2 1.5-2.2s-.6-1.8-1.5-2.2z" fill="${ink}" opacity=".5"/></svg></div>`
    + `<div class="ill-bar" aria-hidden="true" style="bottom:8px;left:32%;right:32%;height:5px;border-radius:3px;background:${ink}"></div>`;
}

type Page = { frame: FrameKind; css: string; html: string; light: boolean };
/** A drawing as a document of its own. The page shows it in a frame where nothing can run (server.ts sends the rules). */
export function drawingPage(p: Page, token: string): string {
  const { width, height } = FRAMES[p.frame];
  return `<!doctype html><html><head><meta charset="utf-8"><title>A drawing</title><style>${RESET}\nbody{width:${width}px;min-height:${height}px}</style><style>${withAssets(p.css, token)}</style></head><body>${withAssets(p.html, token, '&amp;')}${systemBars(p.frame, p.light)}</body></html>`;
}

/** A drawing that edits can be made to. */
type Start = Pick<Sketch, 'html'> & { light?: boolean; files?: readonly string[] };
export type Taken = { set: DrawingSet | null; /** What was drawn. */ done: string[]; problems: string[]; /** What was sent but can't be shown as it is, for corrections to start from. */ refused: Record<string, Start> };
/**
 * What the agent returned, put on a set of drawings: each screen that can be shown, and what is wrong with the others.
 * `from`: the files a screen comes from besides those the agent names. `starts`: drawings its edits start from.
 */
export function takeDrawings(root: string, was: DrawingSet | null, raw: RawDrawings, o: { allowed: ReadonlySet<string>; from: (id: string) => readonly string[]; starts?: Readonly<Record<string, Start>> }): Taken {
  const repo = createRepoReader(root);
  const problems: string[] = [];
  const assets = (files: readonly string[]) => files.flatMap((f) => {
    const image = repoImage(root, f);
    const font = image.ok ? image : repoFont(root, f);
    return font.ok ? [] : [`${f} can't be shown: it isn't a picture or a font in this repo`];
  });
  let set = was;
  if (raw.look && (raw.look.css || raw.look.add || raw.look.frame)) {
    const css = [raw.look.css ?? was?.css ?? '', raw.look.add ?? ''].filter(Boolean).join('\n');
    const read = readLook(css);
    // A font that isn't there falls back to another by itself: worth a word, not worth losing the look over.
    const wrong = read.problems;
    for (const p of [...wrong, ...assets(read.files)]) problems.push(`look: ${p}`);
    if (!wrong.length) set = { version: 1, frame: raw.look.frame ?? was?.frame ?? 'browser', css, screens: was?.screens ?? {} };
  }
  const refused: Record<string, Start> = {};
  if (!set) {
    // Without a look nothing is shown, but what was drawn is kept for when it is put right.
    for (const s of raw.screens) if (s.html && o.allowed.has(s.screen)) refused[s.screen] = { html: s.html, light: s.light, files: s.files };
    return { set: null, done: [], refused, problems: problems.length ? problems : ['look: it is missing; the first drawings need the frame and the stylesheet'] };
  }
  const done: string[] = [];
  const screens = { ...set.screens };
  for (const s of raw.screens) {
    if (!o.allowed.has(s.screen)) {
      problems.push(`${s.screen}: there is no such screen to draw`);
      continue;
    }
    const base = o.starts?.[s.screen]?.html ?? screens[s.screen]?.html;
    let html = s.html ?? base;
    const wrong: string[] = [];
    if (html === undefined) wrong.push('`html` is missing');
    else if (!s.html) for (const e of s.edits ?? []) {
      const times: number = html!.split(e.find).length - 1;
      if (!times || (times > 1 && !e.all)) wrong.push(`"${e.find.slice(0, 60)}" is ${times ? `there ${times} times: give more of what is around it, or \`all: true\` for all of them` : 'not in the drawing'}`);
      else html = html!.split(e.find).join(e.replace);
    }
    if (html !== undefined) {
      const read = readDrawing(html);
      wrong.push(...read.problems, ...assets(read.files));
      const light = s.light ?? (s.html ? false : o.starts?.[s.screen]?.light ?? screens[s.screen]?.light);
      const files = s.files ?? o.starts?.[s.screen]?.files;
      if (wrong.length) refused[s.screen] = { html, light, files };
      else {
        const named = [...new Set([...(files ?? screens[s.screen]?.files ?? []), ...o.from(s.screen)])];
        const sources = sourcesOf(named, repo);
        screens[s.screen] = {
          html, ...(light ? { light: true as const } : {}),
          files: [...sources.keys()], print: printOf(sources), notFound: wordsNotIn(read.texts, [...sources.values()]),
        };
        done.push(s.screen);
      }
    }
    for (const p of wrong) problems.push(`${s.screen}: ${p}`);
  }
  return { set: { ...set, screens }, done, problems, refused };
}
const printOf = (sources: ReadonlyMap<string, string>) => sha(JSON.stringify([...sources].sort(([a], [b]) => (a < b ? -1 : 1)).map(([f, t]) => [f, sha(t)]))).slice(0, 24);

/** The boxes that stand for a screen of the app as it is. */
export const screensOf = (map: CodeMap): MapNode[] => map.nodes.filter((n) => n.kind === 'screen');
const pictured = (n: MapNode) => n.screen?.kind === 'capture';

export function createDrawings(o: {
  root: string;
  agent: Agent;
  model?: string;
  agentName: () => string;
  store: { get(id: string): StoredMap | null };
  tell: (mapId: string) => void;
  /** How often the files behind the drawings are looked at while a page is open (default 2 s). */
  every?: number;
}) {
  const file = (id: string) => path.join(o.root, '.evoke', 'drawings', `${id}.json`);
  const sets = new Map<string, DrawingSet | null>();
  /** Every drawing that can be on show, by its name: what the page fetches. */
  const pages = new Map<string, Page>();

  const get = (mapId: string): DrawingSet | null => {
    const had = sets.get(mapId);
    if (had !== undefined) return had;
    let set: DrawingSet | null = null;
    try {
      const saved = JSON.parse(fs.readFileSync(file(mapId), 'utf8')) as Partial<DrawingSet>;
      if (saved.version === 1 && saved.frame && saved.frame in FRAMES && typeof saved.css === 'string' && saved.screens) {
        // Read back as strictly as it was written: the file is in the repo, where anyone could have changed it.
        const good = Object.entries(saved.screens).filter(([, s]) => typeof s?.html === 'string' && Array.isArray(s.files) && !readDrawing(s.html).problems.length);
        if (!readLook(saved.css).problems.length) set = { version: 1, frame: saved.frame, css: saved.css, screens: Object.fromEntries(good.map(([id, s]) => [id, { ...s, files: s.files.map(String), notFound: (s.notFound ?? []).map(String), print: String(s.print) }])) };
      }
    } catch { /* none yet */ }
    sets.set(mapId, set);
    return set;
  };
  const put = (mapId: string, set: DrawingSet | null) => {
    sets.set(mapId, set);
    if (!set) return fs.rmSync(file(mapId), { force: true });
    fs.mkdirSync(path.dirname(file(mapId)), { recursive: true });
    fs.writeFileSync(file(mapId), `${JSON.stringify(set, null, 2)}\n`);
  };
  const named = (set: Pick<DrawingSet, 'frame' | 'css'>, s: Sketch): string => {
    const p: Page = { frame: set.frame, css: [set.css, s.css].filter(Boolean).join('\n'), html: s.html, light: !!s.light };
    const v = sha(JSON.stringify(p)).slice(0, 20);
    pages.delete(v);
    pages.set(v, p);
    if (pages.size > MOST_PAGES) pages.delete(pages.keys().next().value!);
    return v;
  };

  /** What a file held when it was last read, read again only when it was written. */
  const seen = new Map<string, { at: string; text: string | null }>();
  const texts = (files: readonly string[]) => {
    const fresh = createRepoReader(o.root);
    const out = new Map<string, string>();
    for (const f of files) {
      let at = 'gone';
      try {
        const s = fs.statSync(path.join(o.root, f));
        at = `${s.size}:${s.mtimeMs}`;
      } catch { /* gone */ }
      let had = seen.get(f);
      if (!had || had.at !== at) seen.set(f, (had = { at, text: at === 'gone' ? null : fresh.text(f) }));
      if (had.text !== null) out.set(f, had.text);
    }
    return out;
  };
  const isStale = (s: Drawn) => printOf(texts(s.files)) !== s.print;
  /** The screens shown as drawings whose code was changed since. */
  const stale = (mapId: string): string[] => {
    const set = get(mapId);
    const map = o.store.get(mapId)?.map;
    return set && map ? screensOf(map).filter((n) => !pictured(n) && set.screens[n.id] && isStale(set.screens[n.id]!)).map((n) => n.id) : [];
  };
  const fromBox = (mapId: string) => (id: string) => [...new Set(o.store.get(mapId)?.map.nodes.find((n) => n.id === id)?.evidence.map((e) => e.file) ?? [])];

  function state(mapId: string): DrawingsState | null {
    const set = get(mapId);
    const map = o.store.get(mapId)?.map;
    if (!set || !map) return null;
    const old = new Set(stale(mapId));
    const { width, height } = FRAMES[set.frame];
    return {
      frame: set.frame, width, height,
      screens: Object.fromEntries(screensOf(map).flatMap((n) => {
        const s = set.screens[n.id];
        return s && !pictured(n) ? [[n.id, { v: named(set, s), stale: old.has(n.id), notFound: s.notFound, files: s.files }]] : [];
      })),
    };
  }

  // ---------------------------------------------------------------- drawing
  /** Draws screens a few at a time, each put on the page as it comes, and sends back once what isn't right. */
  async function draw(mapId: string, ids: readonly string[], how: { session: string | null; signal: AbortSignal; onProgress: (p: Progress | Status) => void; onDrawn: (ids: string[]) => void }): Promise<{ session: string | null; cost: number; failed: Record<string, string> }> {
    let session = how.session;
    let cost = 0;
    const who = o.agentName();
    const wrong = new Map<string, string[]>();
    /** Drawings sent back: what the agent corrects is its own last one, not what is on the page. */
    let refused: Record<string, Start> = {};
    const ask = async (prompt: string, of: readonly string[]) => {
      const res = await o.agent({ prompt, label: 'Drawing the app\'s screens from its code', schema: DRAWINGS_SCHEMA, cwd: o.root, resume: session, model: o.model, onProgress: how.onProgress, signal: how.signal });
      session = res.sessionId;
      cost += res.cost ?? 0;
      const raw = RawDrawings.safeParse(res.output);
      const got: Taken = raw.success
        ? takeDrawings(o.root, get(mapId), raw.data, { allowed: new Set(of), from: fromBox(mapId), starts: refused })
        : { set: get(mapId), done: [], refused: {}, problems: raw.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || 'the whole reply'}: ${i.message}`) };
      if (got.set && got.set !== get(mapId)) put(mapId, got.set);
      refused = Object.fromEntries(Object.entries({ ...refused, ...got.refused }).filter(([id]) => !got.done.includes(id)));
      if (got.done.length) how.onDrawn(got.done);
      for (const id of got.done) {
        wrong.delete(id);
        const lost = got.set!.screens[id]!.notFound;
        if (lost.length) wrong.set(id, lost.map((t) => `"${t}" isn't in the files it was drawn from (${got.set!.screens[id]!.files.join(', ')})`));
      }
      for (const p of got.problems) {
        const id = of.find((x) => p.startsWith(`${x}: `));
        wrong.set(id ?? '', [...(wrong.get(id ?? '') ?? []), id ? p.slice(id.length + 2) : p]);
      }
      for (const id of of) if (!got.done.includes(id) && !wrong.has(id)) wrong.set(id, ['it wasn\'t drawn']);
    };
    const mend = async (of: readonly string[]) => {
      const list = [...wrong].flatMap(([id, ps]) => ps.map((p) => (id ? `${id}: ${p}` : p)));
      wrong.clear();
      await ask(drawAgainPrompt(list, !get(mapId)), of);
    };
    how.onProgress({ kind: 'status', text: `${who} is drawing the screens from the code` });
    const map = o.store.get(mapId)!.map;
    for (let at = 0; at < ids.length; ) {
      const some = ids.slice(at, at + (at ? THEN : FIRST));
      const set = get(mapId);
      await ask(drawScreensPrompt({ map, ids: some, all: ids, set, first: at === 0 }), some);
      // Without its look nothing can be shown, so that is put right before going on.
      if (!get(mapId)) await mend(some);
      if (!get(mapId)) break;
      at += some.length;
    }
    if (wrong.size && get(mapId)) {
      how.onProgress({ kind: 'status', text: 'Checking the drawings against the code' });
      await mend(ids);
    }
    const set = get(mapId);
    return { session, cost, failed: Object.fromEntries(ids.filter((id) => !set?.screens[id]).map((id) => [id, wrong.get(id)?.[0] ?? wrong.get('')?.[0] ?? 'it couldn\'t be drawn'])) };
  }

  // ---------------------------------------------------------------- keeping an eye on the code
  const open = new Map<string, { pages: number; stale: string }>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const lookOver = () => {
    for (const [id, at] of open) {
      const now = stale(id).join();
      if (now === at.stale) continue;
      at.stale = now;
      o.tell(id);
    }
  };

  return {
    state, draw, get,
    has: (mapId: string, box: string) => !!get(mapId)?.screens[box],
    stale,
    /** The screens of a flow with neither a picture nor a drawing. */
    undrawn: (map: CodeMap, mapId: string) => screensOf(map).filter((n) => !pictured(n) && !get(mapId)?.screens[n.id]).map((n) => n.id),

    /** A version of a screen (or of one the app doesn't have), to be looked at; or what is wrong with it. `start`: the version its edits are to. */
    version(mapId: string, raw: Pick<RawVersion, 'html' | 'edits' | 'css' | 'light'> & { name?: string; screen?: string }, start?: Sketch, look?: AppLook): Sketch | string[] {
      const set = inLook(look, get(mapId));
      if (!set) return ['the screens aren\'t drawn yet, so there is no look to draw it in'];
      const id = raw.screen ?? 'new-screen';
      const got = takeDrawings(o.root, set, { look: raw.css ? { add: raw.css } : undefined, screens: [{ screen: id, html: raw.html, edits: raw.edits, light: raw.light }] }, { allowed: new Set([id]), from: fromBox(mapId), ...(start ? { starts: { [id]: start } } : {}) });
      const s = got.done.includes(id) ? got.set!.screens[id]! : null;
      if (!s || got.problems.length) return got.problems.map((p) => (p.startsWith(`${id}: `) ? p.slice(id.length + 2) : p));
      const css = [start?.css, raw.css].filter(Boolean).join('\n');
      return { html: s.html, ...(s.light ? { light: true as const } : {}), ...(css ? { css } : {}) };
    },
    /** A look as the agent wrote it, whole or added to `base`; or what is wrong with it. */
    look(raw: { frame?: FrameKind; css?: string; add?: string }, base: AppLook | null): AppLook | string[] {
      const got = takeDrawings(o.root, base && { version: 1, ...base, screens: {} }, { look: raw, screens: [] }, { allowed: new Set(), from: () => [] });
      return got.set && !got.problems.length ? { frame: got.set.frame, css: got.set.css } : got.problems;
    },
    /** A new page starts with the look of the flow they last worked on, so all of them look like one app. */
    begin(mapId: string, others: readonly string[]) {
      const like = get(mapId) ? null : others.map(get).find((s) => s?.css);
      if (like) put(mapId, { ...like, screens: {} });
    },
    /** A planned screen's drawing, if it is one that can be shown. The first drawing in a flow brings its look with it. */
    planned(mapId: string, screen: string, raw: RawDrawings, look?: AppLook): Sketch | null {
      const was = inLook(look, get(mapId));
      const got = takeDrawings(o.root, was, raw, { allowed: new Set([screen]), from: () => [] });
      const s = got.done.includes(screen) ? got.set!.screens[screen]! : null;
      if (!s) return null;
      if (!was) put(mapId, { ...got.set!, screens: {} });
      return { html: s.html, ...(s.light ? { light: true as const } : {}), ...(was && raw.look?.add ? { css: raw.look.add } : {}) };
    },
    /**
     * After the code was changed: what was built from a drawing (`built`: a version, a planned screen) is how its screen
     * looks now, with whatever the agent says looks different. `fresh`: the screens that were right for the code before,
     * which are right for it now too unless they were said to look different. Returns the screens whose drawing can't be
     * right: what was said about them couldn't be used.
     */
    settle(mapId: string, how: { fresh: readonly string[]; built: Readonly<Record<string, Sketch>>; raw?: RawDrawings; /** The look of the version that was built, where it had its own: the app's now. */ look?: AppLook }): string[] {
      const set = inLook(how.look, get(mapId));
      const map = o.store.get(mapId)?.map;
      if (!set || !map) return [];
      const from = fromBox(mapId);
      const there = new Set(screensOf(map).map((n) => n.id));
      const built = Object.entries(how.built).filter(([id]) => there.has(id));
      const next: DrawingSet = { ...set, css: [set.css, ...new Set(built.flatMap(([, s]) => (s.css && !set.css.includes(s.css) ? [s.css] : [])))].join('\n'), screens: Object.fromEntries(Object.entries(set.screens).filter(([id]) => there.has(id))) };
      const again = (id: string, html: string, light: true | undefined, named: readonly string[]) => {
        const sources = sourcesOf([...new Set([...named, ...from(id)])], createRepoReader(o.root));
        next.screens[id] = { html, ...(light ? { light } : {}), files: [...sources.keys()], print: printOf(sources), notFound: wordsNotIn(readDrawing(html).texts, [...sources.values()]) };
      };
      for (const id of how.fresh) if (next.screens[id]) again(id, next.screens[id]!.html, next.screens[id]!.light, next.screens[id]!.files);
      for (const [id, s] of built) again(id, s.html, s.light, next.screens[id]?.files ?? []);
      const said = how.raw ? takeDrawings(o.root, next, how.raw, { allowed: there, from }) : null;
      put(mapId, said?.set ?? next);
      // "As that version", and there is no such version: nothing says how it looks.
      const lost = (s: RawDrawings['screens'][number]) => !said!.done.includes(s.screen) || (!!s.from && !s.html && !how.built[s.screen]);
      return [...new Set((how.raw?.screens ?? []).filter((s) => there.has(s.screen) && lost(s)).map((s) => s.screen))];
    },
    /** All of a flow's drawings, to go back to. */
    keep: (mapId: string) => get(mapId),
    /** `there`: the screens there are again. One drawn since keeps its drawing; one that is gone loses it, or it would pass for that of a screen built later under the same name. */
    restore(mapId: string, set: DrawingSet | null, there: readonly string[]) {
      put(mapId, set && { ...set, screens: Object.fromEntries(Object.entries({ ...get(mapId)?.screens, ...set.screens }).filter(([id]) => there.includes(id))) });
    },
    /** The name of a drawing that isn't one of the flow's screens (a planned one), to fetch it by. */
    name(mapId: string, s: Sketch, look?: AppLook): string | null {
      const set = inLook(look, get(mapId));
      return set && !readDrawing(s.html).problems.length ? named(set, s) : null;
    },
    page: (v: string, token: string): string | null => { const p = pages.get(v); return p ? drawingPage(p, token) : null; },

    open(mapId: string) {
      const at = open.get(mapId) ?? { pages: 0, stale: stale(mapId).join() };
      at.pages++;
      open.set(mapId, at);
      timer ??= setInterval(lookOver, o.every ?? 2000);
      timer.unref?.();
    },
    leave(mapId: string) {
      const at = open.get(mapId);
      if (at && --at.pages <= 0) open.delete(mapId);
      if (!open.size) this.stop();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
export type Drawings = ReturnType<typeof createDrawings>;
