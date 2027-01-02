// Talking to the local Evoke server. The token comes from the link Evoke printed (`?t=…`) and goes on every call.
import { isLive } from './frame-talk';
import type { Asking, Attached, CheckReport, CodeMap, Failure, MapMeta, Now, PageAgent, Pictures, Said, ServerEvent, UxState } from './types';

function readToken(): string {
  const fromUrl = new URLSearchParams(location.search).get('t');
  try {
    if (fromUrl) sessionStorage.setItem('evoke-token', fromUrl);
    return fromUrl ?? sessionStorage.getItem('evoke-token') ?? '';
  } catch {
    return fromUrl ?? '';
  }
}

export const token = readToken();
/** A flow's page, or (without one) the page where work on a flow starts. */
export const pageUrl = (mapId?: string) => `/${mapId ? `ux/${encodeURIComponent(mapId)}` : ''}?t=${encodeURIComponent(token)}`;

/** Where a picture of a screen is served. <img> can't send the token header, so it goes in the URL. */
export const screenUrl = (capture: string) => `/api/screens/${encodeURIComponent(capture)}.png?t=${encodeURIComponent(token)}`;

/** Where a drawing of a screen is served, for a frame (drawn.tsx). */
/** One with a script goes by a name that is its key: what runs in it can read its own address, so that never holds the token. */
export const drawingUrl = (v: string) => `/api/drawings/${encodeURIComponent(v)}${isLive(v) ? '' : `?t=${encodeURIComponent(token)}`}`;

/** What a frame loads for a drawing. (The page made as an artifact has no server: there it is the document itself.) */
export const drawingSource = (v: string): { src: string } | { srcDoc: string } => ({ src: drawingUrl(v) });

/** Where a picture they attached is served, like any picture in the project. */
export const imageUrl = (file: string) => `/api/repo-asset?file=${encodeURIComponent(file)}&t=${encodeURIComponent(token)}`;

export class ApiError extends Error {
  constructor(message: string, readonly problems: string[] = []) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'x-evoke-token': token, 'content-type': body instanceof Blob ? 'application/octet-stream' : 'application/json' },
    body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; problems?: string[] };
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, data.problems ?? []);
  return data as T;
}

export type JobInfo = {
  kind: 'make' | 'ask'; question: string; progress: string[]; /** When it started (epoch ms). */ startedAt?: number;
  /** The agent is changing the code: the files written since it started. */
  building?: { files: string[] };
  /** What the agent needs the person's permission for right now. */
  asking?: Asking[];
  /** What they said while it works, and whether the agent has been told yet. */
  said?: Said[];
  /** They pressed Stop, and the agent is finishing the step it is on. */
  stopping?: true;
  /** The agent has taken no step for a while, in words. */
  quiet?: string | null;
  /** What it is on right now: its latest words, and what has been running for a while. */
  now?: Now | null;
};
/** A flow, as its page loads it. `map`: its screens and arrows with the code each comes from. */
export type FlowPayload = {
  meta: MapMeta | null;
  map: CodeMap | null;
  report: CheckReport | null;
  job: JobInfo | null;
  /** What ended here before it was done; it can be tried again. */
  failure: Failure | null;
  /** Who does the model work, and where things are said to it. */
  agent?: PageAgent;
  /** How the pictures or drawings of its screens are going. */
  pictures?: Pictures | null;
  /** Its flow, versions of it, the conversation and its drawings. */
  ux?: UxState;
};
/** Everything on a picture of a screen that can be pointed at, in the picture's own pixels. */
export type ScreenParts = { id: string; width: number; height: number; title: string; elements: { tag: string; text: string; x: number; y: number; w: number; h: number }[] };

const at = (id: string) => `/api/maps/${encodeURIComponent(id)}`;
export const api = {
  /** The project's flows, and those being made. */
  list: () => call<{ repo: string; maps: MapMeta[]; making: { id: string; question: string }[]; agent?: PageAgent }>('GET', '/api/maps'),
  get: (id: string) => call<FlowPayload>('GET', at(id)),
  /** Starts a flow for what they want to work on. */
  start: (question: string, images: readonly Attached[]) => call<{ id: string }>('POST', '/api/maps', { question, images }),
  /** Keeps a picture in the project, to say something with. */
  image: (picture: Blob) => call<{ file: string }>('POST', '/api/images', picture),
  /** Do something on a flow's page; what comes of it arrives as a `ux` event. */
  ux: (id: string, what: 'message' | 'take' | 'undo' | 'drop' | 'flow' | 'set' | 'describe' | 'discard' | 'focus', body: Record<string, unknown> = {}) =>
    call<{ ok: true; /** The version of the flow it is in now. */ name?: string | null }>('POST', `${at(id)}/ux/${what}`, body),
  parts: (capture: string) => call<ScreenParts>('GET', `/api/screens/${encodeURIComponent(capture)}.json`),
  /** The running app's own screens (`real`), or drawings from the code. Or put the note away. */
  pictures: (id: string, choice: { real: boolean } | { dismiss: true }) => call<{ ok: true }>('POST', `${at(id)}/pictures`, choice),
  /** Allow or refuse something the agent is asking permission for (null: have the agent ask in its own window). */
  permission: (id: string, ask: string, allow: boolean | null) => call<{ ok: true }>('POST', `${at(id)}/permission`, { ask, allow }),
  /** Their answers to what the agent asks them, by question. */
  reply: (id: string, ask: string, answers: Record<string, string>) => call<{ ok: true }>('POST', `${at(id)}/permission`, { ask, answers }),
  /** Stop what the agent is doing here. What it already changed stays. */
  stopWork: (id: string) => call<{ ok: true }>('POST', `${at(id)}/stop`),
  /** Do again what ended before it was done, or what the agent went quiet on. */
  again: (id: string) => call<{ ok: true }>('POST', `${at(id)}/again`),
  /** Stop the local Evoke server. Refused while the agent is working. */
  stop: () => call<{ ok: true }>('POST', '/api/stop'),
};

/** The close code the server sends when it stops on purpose (STOPPED_CLOSE_CODE in the server). */
const STOPPED_CLOSE_CODE = 4000;

/**
 * Live events from the server. Reconnects after a drop, except when Evoke stopped on purpose (`onStopped`). An open
 * connection is also what tells the server a tab is still open, and (with `mapId`) which flow it shows. Returns a
 * function that stops listening.
 */
export function connect(onEvent: (e: ServerEvent) => void, onStatus: (connected: boolean) => void, onStopped: () => void, mapId?: string): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  // Whether the page is in view, so an agent that holds its own prompt back for the page doesn't wait on a hidden tab.
  const sayInView = () => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(document.visibilityState === 'visible' ? 'in view' : 'out of view');
  };
  const beat = setInterval(sayInView, 5_000);
  document.addEventListener('visibilitychange', sayInView);
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?t=${encodeURIComponent(token)}${mapId ? `&m=${encodeURIComponent(mapId)}` : ''}`);
    ws.onopen = () => {
      sayInView();
      onStatus(true);
    };
    ws.onmessage = (m) => {
      try {
        onEvent(JSON.parse(String(m.data)) as ServerEvent);
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onclose = (e) => {
      onStatus(false);
      if (e.code === STOPPED_CLOSE_CODE) {
        stopped = true;
        onStopped();
      } else if (!stopped) retry = setTimeout(open, 1000);
    };
  };
  open();
  return () => {
    stopped = true;
    clearInterval(beat);
    document.removeEventListener('visibilitychange', sayInView);
    if (retry) clearTimeout(retry);
    ws?.close();
  };
}
