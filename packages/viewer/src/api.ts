// Talking to the local illuminate server. The token comes from the link illuminate printed (`?t=…`) and goes on every call.
import type { Answer, Asking, CheckReport, CodeMap, CodeView, Failure, Insides, MapKind, MapMeta, Now, PageAgent, Pictures, Said, Selection, ServerEvent, UxState } from './types';

function readToken(): string {
  const fromUrl = new URLSearchParams(location.search).get('t');
  try {
    if (fromUrl) sessionStorage.setItem('illuminate-token', fromUrl);
    return fromUrl ?? sessionStorage.getItem('illuminate-token') ?? '';
  } catch {
    return fromUrl ?? '';
  }
}

export const token = readToken();
/** `design`: a map made for design work, which has a page of its own (ux.tsx). */
export const pageUrl = (mapId?: string, design = false) => `/${mapId ? `${design ? 'ux' : 'm'}/${encodeURIComponent(mapId)}` : ''}?t=${encodeURIComponent(token)}`;

/** Where a confirmed screen's picture is served. <img> can't send the token header, so it goes in the URL. */
export const screenUrl = (show: { kind: 'capture'; capture: string } | { kind: 'image'; file: string }) =>
  show.kind === 'capture'
    ? `/api/screens/${encodeURIComponent(show.capture)}.png?t=${encodeURIComponent(token)}`
    : `/api/repo-image?file=${encodeURIComponent(show.file)}&t=${encodeURIComponent(token)}`;

/** Where a drawing of a screen is served, for a frame (drawn.tsx). */
export const drawingUrl = (v: string) => `/api/drawings/${encodeURIComponent(v)}?t=${encodeURIComponent(token)}`;

export class ApiError extends Error {
  constructor(message: string, readonly problems: string[] = []) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: { 'x-illuminate-token': token, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; problems?: string[] };
  if (!res.ok) throw new ApiError(data.error ?? `Request failed (${res.status})`, data.problems ?? []);
  return data as T;
}

export type JobInfo = {
  kind: 'make' | 'ask'; question: string; progress: string[]; /** When it started (epoch ms; missing from older servers). */ startedAt?: number;
  /** The agent is changing the code: the files written since the question was asked, and whether the map is being updated to it. */
  building?: { files: string[]; /** The boxes whose own code it changed (missing from older servers: then every box citing a written file). */ boxes?: string[]; acknowledged?: boolean; updating?: boolean };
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
export type MapPayload = {
  meta: MapMeta | null;
  map: CodeMap | null;
  report: CheckReport | null;
  job: JobInfo | null;
  /** What ended here before it was done; it can be tried again. */
  failure: Failure | null;
  answers: Answer[];
  /** Fixes that are waiting for approval or applied; any other fix was rejected. */
  fixes?: Record<string, { status: 'proposed' | 'applied'; edgeId?: string | null; closed?: string[]; undoable?: boolean }>;
  /** Who does the model work, and where questions are asked (missing from an older server: Claude, on the page). */
  agent?: PageAgent;
  /** Which boxes open into a map of their inside, and which insides are drawn or being drawn (missing from an older server). */
  insides?: Insides;
  /** How the pictures of a journey's screens are going, or whether to ask about them (missing from an older server). */
  pictures?: Pictures | null;
  /** Only on a design page: its flow, plan, changes and live screens. */
  ux?: UxState;
};
/** Everything on a picture of a screen that can be pointed at, in the picture's own pixels. */
export type ScreenParts = { id: string; width: number; height: number; title: string; elements: { tag: string; text: string; x: number; y: number; w: number; h: number }[] };

export const api = {
  list: () => call<{ repo: string; maps: MapMeta[]; making: { id: string; question: string }[]; agent?: PageAgent }>('GET', '/api/maps'),
  get: (id: string) => call<MapPayload>('GET', `/api/maps/${encodeURIComponent(id)}`),
  /** `parent`: the map whose question this new map grew out of. */
  make: (question: string, parent?: string) => call<{ id: string }>('POST', '/api/maps', { question, parent }),
  /** A design page for a part of the app. */
  design: (question: string) => call<{ id: string }>('POST', '/api/maps', { question, ux: true }),
  /** Do something on a design page; what comes of it arrives as a `ux` event. */
  ux: (id: string, what: 'message' | 'take' | 'undo' | 'drop' | 'step' | 'describe' | 'unstep' | 'look' | 'build' | 'focus', body: Record<string, unknown> = {}) =>
    call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/ux/${what}`, body),
  parts: (capture: string) => call<ScreenParts>('GET', `/api/screens/${encodeURIComponent(capture)}.json`),
  /** Go inside a box: the map of its inside, made now unless it is drawn or being drawn already. */
  /** Draw (or find) the map inside a box or an area: their question, if they typed one, and the kind of map they chose. */
  inside: (id: string, what: { box?: string; area?: string; question?: string; kind?: MapKind }) => call<{ id: string }>('POST', `/api/maps/${encodeURIComponent(id)}/inside`, what),
  /** Their choice for a question about a different part of the app: a new map, or an answer in words. */
  offer: (id: string, answerId: string, choice: 'map' | 'words') =>
    call<{ id?: string; ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/answers/${encodeURIComponent(answerId)}/offer`, { choice }),
  /** What is selected on this page and the walkthrough stop on screen, for questions asked in the agent's chat. */
  selection: (id: string, selection: Selection, step: string | null) => call<{ ok: true }>('PUT', `/api/maps/${encodeURIComponent(id)}/selection`, { selection, step }),
  /** Real screens on this map's boxes (`real`), or wireframes; kept as the answer for this project. Or put the note away. */
  pictures: (id: string, choice: { real: boolean } | { dismiss: true }) => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/pictures`, choice),
  /** Allow or refuse something the agent is asking permission for (null: have the agent ask in its own window). */
  permission: (id: string, ask: string, allow: boolean | null) => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/permission`, { ask, allow }),
  /** Their answers to what the agent asks them, by question. */
  reply: (id: string, ask: string, answers: Record<string, string>) => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/permission`, { ask, answers }),
  /** Say something to the agent while it works: it hears it after the step it is on. */
  say: (id: string, text: string, selection: Selection) => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/say`, { text, selection }),
  /** Stop what the agent is doing for this map. What it already changed stays. */
  stopWork: (id: string) => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/stop`),
  /** Do again what ended before it was done, or what the agent went quiet on. */
  again: (id: string) => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/again`),
  /** Check the map against the code as it is now (code only, no model). */
  recheck: (id: string) => call<{ meta: MapMeta; map: CodeMap; report: CheckReport; insides?: Insides }>('POST', `/api/maps/${encodeURIComponent(id)}/recheck`),
  /** `expand: 'kinds'`: asked with a box's Kinds pill, so Claude shows its kinds in the form that reads best. */
  ask: (id: string, question: string, selection: Selection, expand?: 'kinds') => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/ask`, { question, selection, ...(expand ? { expand } : {}) }),
  approve: (id: string, fixId: string) =>
    call<{ edgeId: string | null; closed: string[]; files: string[] }>('POST', `/api/maps/${encodeURIComponent(id)}/fixes/${encodeURIComponent(fixId)}/approve`),
  reject: (id: string, fixId: string) => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/fixes/${encodeURIComponent(fixId)}/reject`),
  undo: (id: string, fixId: string) => call<{ ok: true }>('POST', `/api/maps/${encodeURIComponent(id)}/fixes/${encodeURIComponent(fixId)}/undo`),
  /** The code behind a box or arrow, as it is now or (on a map of a change) as it was. `root` is the repo's folder, for editor links. */
  code: (id: string, item: string, when: 'now' | 'before' = 'now') =>
    call<CodeView & { root: string }>('GET', `/api/maps/${encodeURIComponent(id)}/code?item=${encodeURIComponent(item)}${when === 'before' ? '&when=before' : ''}`),
  /** The code an answer's notes point at. */
  answerCode: (id: string, answerId: string, of?: 'changed') =>
    call<CodeView & { root: string }>('GET', `/api/maps/${encodeURIComponent(id)}/answers/${encodeURIComponent(answerId)}/code${of ? `?of=${of}` : ''}`),
  /** Stop the local illuminate server. Refused while Claude is working on a map. */
  stop: () => call<{ ok: true }>('POST', '/api/stop'),
};

/** The close code the server sends when it stops on purpose (STOPPED_CLOSE_CODE in the server). */
const STOPPED_CLOSE_CODE = 4000;

/**
 * Live events from the server. Reconnects after a drop, except when illuminate stopped on purpose (`onStopped`). An open
 * connection is also what tells the server a tab is still open, and (with `mapId`) which map it shows. Returns a
 * function that stops listening.
 */
export function connect(onEvent: (e: ServerEvent) => void, onStatus: (connected: boolean) => void, onStopped: () => void, mapId?: string, design = false): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | null = null;
  // Whether the page is in view, so an agent that holds its own prompt back for the map doesn't wait on a hidden tab.
  const sayInView = () => {
    if (ws?.readyState === WebSocket.OPEN) ws.send(document.visibilityState === 'visible' ? 'in view' : 'out of view');
  };
  const beat = setInterval(sayInView, 5_000);
  document.addEventListener('visibilitychange', sayInView);
  const open = () => {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?t=${encodeURIComponent(token)}${mapId ? `&m=${encodeURIComponent(mapId)}${design ? '&ux=1' : ''}` : ''}`);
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
