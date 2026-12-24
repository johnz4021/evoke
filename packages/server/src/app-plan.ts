// What Claude writes so an app's real screens can be shown: sample replies for the requests the app makes, and how to
// reach each screen. Claude never draws anything here; the app's own code does (app-run.ts, app-shots.ts).
import { z } from 'zod';

/** One sample reply. `call` is "GET /api/runs": the method, then the path as the app asks for it (no host). */
export const SampleReply = z.object({
  call: z.string().min(3).max(400),
  /** Only for a request whose body holds this text (one address that answers many questions: GraphQL, RPC). */
  when: z.string().max(300).optional(),
  status: z.number().int().min(100).max(599).optional(),
  /** The reply: JSON, or text. */
  json: z.unknown().optional(),
  text: z.string().optional(),
});
const Named = z.object({ name: z.string().min(1).max(200), value: z.string().max(8000) });
/**
 * Something the person would do on the page to reach a state: `on` is the words on (or beside, or in) the thing.
 * `upload` gives the page's file field a small sample file named `value`; `wait` goes on once `on` is on the page.
 */
export const ScreenStep = z.object({ do: z.enum(['click', 'fill', 'choose', 'upload', 'wait']), on: z.string().min(1).max(200), value: z.string().max(500).optional() });

export const ScreenPlan = z.object({
  /** The box this is the screen of. */
  box: z.string(),
  /** The address to open, from the first slash. */
  go: z.string().regex(/^\//, 'must start with /').max(600),
  /** Where it ends up, when the app sends the person somewhere else. */
  lands: z.string().regex(/^\//, 'must start with /').max(600).optional(),
  steps: z.array(ScreenStep).max(12).optional(),
  /** Words that are on this screen and not on the app's other screens: how illuminate knows it got the right one. */
  shows: z.array(z.string().min(1).max(200)).min(1).max(4),
  /** The words on the thing this box is about, which gets marked. */
  highlight: z.string().max(120).optional(),
  /** Replies for this screen only; they win over the shared ones. */
  replies: z.array(SampleReply).max(40).optional(),
  cookies: z.array(Named).max(10).optional(),
  storage: z.array(Named).max(20).optional(),
});
export const AppPlan = z.object({
  /** Made-up values for settings the code can't start without. Never real ones. */
  env: z.array(Named).max(30).optional(),
  replies: z.array(SampleReply).max(80).default([]),
  screens: z.array(ScreenPlan).max(14).default([]),
});
export type SampleReply = z.output<typeof SampleReply>;
export type ScreenPlan = z.output<typeof ScreenPlan>;
export type AppPlan = z.output<typeof AppPlan>;

export type Asked = { method: string; url: string; body: string };
export type Reply = { status: number; type: string; body: string };

const pathOf = (url: string) => {
  const noHost = url.replace(/^[a-z]+:\/\/[^/]+/i, '') || '/';
  const at = noHost.indexOf('?');
  const clean = (p: string) => {
    let out = p;
    try { out = decodeURIComponent(p); } catch { /* as written */ }
    return out.length > 1 ? out.replace(/\/+$/, '') : out;
  };
  return at < 0 ? { path: clean(noHost), query: '' } : { path: clean(noHost.slice(0, at)), query: noHost.slice(at + 1) };
};
const sorted = (q: string) => q.split('&').filter(Boolean).sort().join('&');

/** JSON-RPC replies carry the id of the question, which a sample can't know, so it gives the result and this wraps it. */
function enveloped(body: string, json: unknown): unknown {
  if (!body.includes('"jsonrpc"') || (json && typeof json === 'object' && 'jsonrpc' in json)) return json;
  try {
    const asked = JSON.parse(body) as { id?: unknown };
    return { jsonrpc: '2.0', id: asked.id ?? null, result: json };
  } catch {
    return json;
  }
}

/**
 * The sample reply for a request, or null when there is none. A reply naming a query goes to that query only; `*`
 * stands for one part of the path. Replies for this screen come before shared ones, and exact paths before `*`.
 */
export function replyFor(asked: Asked, own: readonly SampleReply[], shared: readonly SampleReply[]): Reply | null {
  const want = pathOf(asked.url);
  const fits = (r: SampleReply): number => {
    const m = /^([A-Za-z]+)\s+(\S+)$/.exec(r.call.trim());
    if (!m || m[1]!.toUpperCase() !== asked.method.toUpperCase()) return 0;
    if (r.when && !asked.body.includes(r.when)) return 0;
    const has = pathOf(m[2]!);
    if (has.query && sorted(has.query) !== sorted(want.query)) return 0;
    const a = has.path.split('/');
    const b = want.path.split('/');
    if (a.length !== b.length || !a.every((part, i) => part === '*' || part === b[i])) return 0;
    return 1 + (r.when ? 4 : 0) + (has.query ? 2 : 0) + (a.includes('*') ? 0 : 1);
  };
  for (const list of [own, shared]) {
    const best = list.map((r) => ({ r, score: fits(r) })).filter((x) => x.score).sort((x, y) => y.score - x.score)[0]?.r;
    if (!best) continue;
    const status = best.status ?? 200;
    if (best.text !== undefined) return { status, type: 'text/plain; charset=utf-8', body: best.text };
    return { status, type: 'application/json', body: status === 204 ? '' : JSON.stringify(enveloped(asked.body, best.json ?? null)) };
  }
  return null;
}
