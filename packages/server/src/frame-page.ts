// A drawing that can be operated: HTML with a script beside it. The agent wrote the script, so its document reaches
// nothing: no network, no other page, not Evoke's key (server.ts sends the rules; the page's frame has no origin of its own).
// What it can do is change itself, and say things to the page through `evoke` (viewer/src/frame.ts, `runtime`): the values
// the frames share, what happened in it, and what in it can be pointed at.

// Nothing here needs Node: the page made as an artifact composes its frames with it too (viewer/src/artifact).
import { FRAMES, type FrameName } from '@evoke/core';

/** JSON that can stand in a script. */
const inScript = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

export const liveDocument = (style: string, body: string, script: string, runtime: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><title>A drawing</title>${style}</head><body>${body}<script>${runtime.replace(/<\/script/gi, '<\\/script')}</script><script>window.__evokeBoot&&__evokeBoot(${inScript(script)})</script></body></html>`;

/** What it is served with. `sandbox` without `allow-same-origin`: to the browser it is a page from nowhere. */
export const LIVE_RULES = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; frame-ancestors 'self'; form-action 'none'; base-uri 'none'; sandbox allow-scripts";

/**
 * How a `plain` frame looks before it says anything about that: quiet, legible, light and dark. For what has no look of its
 * own (rows, a chart, a control), so it takes no writing. Whatever the project or the drawing says goes over it.
 */
export const HOUSE = `:root{color-scheme:light dark;--ink:#1e2421;--muted:#69716c;--line:#dcdfd8;--fill:#f3f4f1;--surface:#fff;--accent:#0f5c5a;--soft:#e0eeec;--good:#2d7a55;--bad:#cf4a33;--warn:#9a6a00;--c1:#0f7a76;--c2:#c2603a;--c3:#6b4bb0;--c4:#b98a00;--c5:#3f6fb5}
@media(prefers-color-scheme:dark){:root{--ink:#e8ece9;--muted:#9aa39e;--line:#343c3d;--fill:#2a3132;--surface:#1f2526;--accent:#5cc2bd;--soft:#21403f;--good:#5fd39a;--bad:#ff7a66;--warn:#e0b25c;--c1:#4fb8b2;--c2:#e58a64;--c3:#a88df0;--c4:#e0b84a;--c5:#7aa7ec}}
*,*::before,*::after{box-sizing:border-box}
html{overflow:hidden;-webkit-font-smoothing:antialiased}
body{position:relative;margin:0;padding:16px;display:flex;flex-direction:column;font:400 14px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--surface)}
body>:first-child{flex:1 0 auto}
h1,h2,h3,h4,p,ul,ol,dl,dd,figure,blockquote,fieldset{margin:0;padding:0;border:0}ul,ol{list-style:none}
h1{font-size:22px;line-height:1.2;letter-spacing:-.01em}h2{font-size:17px;line-height:1.3}h3,h4{font-size:14px}
small,caption,figcaption{font-size:12px;color:var(--muted)}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:6px 10px;border-bottom:1px solid var(--line);vertical-align:top}th{font-weight:600;font-size:12px;color:var(--muted)}
code,pre,kbd{font:12.5px/1.5 ui-monospace,"SF Mono",Menlo,Consolas,monospace}
button,select,input:not([type=range],[type=checkbox],[type=radio],[type=color]),textarea{font:inherit;color:inherit;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:6px 11px}
button{background:var(--fill);font-weight:500;cursor:pointer}button:hover{border-color:var(--muted)}button[aria-pressed=true]{background:var(--accent);border-color:var(--accent);color:var(--surface)}
input[type=range]{width:100%;accent-color:var(--accent)}input[type=checkbox],input[type=radio]{accent-color:var(--accent);width:16px;height:16px;margin:0}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
svg,canvas,img{display:block;max-width:100%}svg text{fill:currentColor;font-family:inherit}svg title{display:none}hr{border:0;border-top:1px solid var(--line);margin:0}
.ill-bar{display:none}`;

// ---------------------------------------------------------------- a drawing as a document
/**
 * What a drawing can have besides its HTML: a `script`, which makes it something to operate (frame-page.ts), and a frame or a size
 * of its own, for one that isn't a screen of the app.
 */
export type Own = { script?: string; frame?: FrameName; size?: { width: number; height?: number } };
/** What a drawing is made in and how large it is there. */
export type Size = { frame: FrameName; width: number; height: number };
export function sizeOf(look: { frame: FrameName }, s: Own): Size {
  const frame = s.frame ?? look.frame;
  return { frame, width: s.size?.width ?? FRAMES[frame].width, height: s.size?.height ?? FRAMES[frame].height };
}
/** How tall it is hasn't been said: that is what is in it, which is measured (look.ts). */
export const tallnessUnknown = (s: Own) => s.frame === 'plain' && s.size?.height === undefined;
/** Where a repo file is served, as it can stand inside a `url()` or an attribute. */
const assetUrl = (file: string, key: Key) => `/api/repo-asset?file=${encodeURIComponent(file).replace(/[()'*!]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}&${key(file)}`;
/** What lets a page have a file of the repo, as the end of its address. */
export type Key = (file: string) => string;
const withAssets = (s: string, key: Key) => s
  .replace(/url\(\s*(["']?)repo:(.*?)\1\s*\)/gi, (_, _q: string, f: string) => `url(${assetUrl(f.trim(), key)})`)
  .replace(/\bsrc\s*=\s*(["'])repo:(.*?)\1/gi, (_, _q: string, f: string) => `src="${assetUrl(f, key).replace('&', '&amp;')}"`);
/** In an attribute, where a `url()` can stand too. */
const markup = (s: string, key: Key) => withAssets(s, (f) => key(f)).replace(/(url\(\/api\/repo-asset\?file=[^)&]*)&(?!amp;)/g, '$1&amp;');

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
function systemBars(frame: FrameName, light: boolean): string {
  const ink = light ? '#fff' : '#111';
  if (frame !== 'phone' && frame !== 'tablet') return '';
  const pad = frame === 'phone' ? '18px 28px 0 44px' : '6px 18px 0';
  const size = frame === 'phone' ? 17 : 13;
  return `<div class="ill-bar" aria-hidden="true" style="top:0;display:flex;justify-content:space-between;align-items:center;padding:${pad};color:${ink};font:600 ${size}px/22px -apple-system,system-ui,sans-serif"><span>9:41</span><svg width="27" height="13" viewBox="0 0 27 13" fill="none"><rect x=".5" y=".5" width="22" height="12" rx="3.6" stroke="${ink}" opacity=".4"/><rect x="2" y="2" width="19" height="9" rx="2.3" fill="${ink}"/><path d="M24.4 4.3v4.4c.9-.4 1.5-1.2 1.5-2.2s-.6-1.8-1.5-2.2z" fill="${ink}" opacity=".5"/></svg></div>`
    + `<div class="ill-bar" aria-hidden="true" style="bottom:8px;left:32%;right:32%;height:5px;border-radius:3px;background:${ink}"></div>`;
}

export type Page = Size & { /** The least it is tall: nothing, until that is known. */ least: number; css: string; html: string; light: boolean; script?: string };
/**
 * A drawing as a document of its own. The page shows it in a frame where nothing can run (server.ts sends the rules); one
 * with a script in a frame of another kind (`runtime`: what it talks to the page through, frame-page.ts).
 */
export function drawingPage(p: Page, key: Key, runtime?: string): string {
  const base = p.frame === 'plain' ? HOUSE : RESET;
  const style = `<style>${base}\nbody{width:${p.width}px;min-height:${p.least}px}</style><style>${withAssets(p.css, key)}</style>`;
  const body = `${markup(p.html, key)}${systemBars(p.frame, p.light)}`;
  if (p.script !== undefined) return liveDocument(style, body, p.script, runtime ?? '');
  return `<!doctype html><html><head><meta charset="utf-8"><title>A drawing</title>${style}</head><body>${body}</body></html>`;
}
