// An `Agent` that is the person's own coding agent session (Claude Code or Codex, see host.ts), reached through the
// channel. Each call becomes a request that
// waits until Claude Code submits output for it (or gives up). The maker, explainer and checker don't know the
// difference: they get output back exactly as from `sdkAgent`, and everything still goes through `check()`.
//
// A request reaches Claude Code one of two ways: handed to a tool call that is waiting for the next piece of work (so
// Claude carries straight on within one turn), or, when none is waiting, announced so the channel can push a message
// into the session.
//
// A request can go unheard: no `evoke_listen` call is open (the session closed, or Claude stopped listening) and
// the session wasn't started with channels, so the announcement is dropped and nothing tells us. In Codex, work started
// on the page (rather than in its chat) is never heard on its own. So a request no one has picked up says so on the page
// after `nudgeMs`, and gives up after `giveUpMs` rather than wait forever.
//
// Once handed over, a request ends when the agent submits it or gives up, when its own program says it stopped
// (`AtWork.stopped`, from the hosts' hooks), or when the person stops it on the page (`halt`).
import { AgentStopped, type Agent, type AgentRequest, type AgentResponse, type Asking, type Drew, type Now } from './agent';
import { CLAUDE_CODE, type AgentHost } from './host';
import { validatorFor } from './schemas';

export type BridgeRequest = {
  id: string;
  label: string;
  prompt: string;
  schema: Record<string, unknown>;
  /** Tools the request may use; `[]` means answer from the request alone, without reading the code. */
  tools: readonly string[];
  /** It follows on from earlier work in the same conversation (a repair round, a follow-up question). */
  continues: boolean;
};

/** A request the agent is on, for what its own program asks or tells meanwhile. */
export type AtWork = {
  id: string;
  label: string;
  /** It is changing the code for this, so it takes steps all along. */
  edits: boolean;
  /** What it needs the person for. */
  asking(a: Asking[]): void;
  /** A line in its progress. */
  say(line: string): void;
  /** It has taken no step for a while (null: it is going again). */
  quiet(text: string | null): void;
  /** What it is on right now (hosts/now.ts). */
  now(now: Now | null): void;
  /** Takes what the person has said about this work that the agent hasn't heard yet. */
  said(): string[];
  /** Puts what it drew on the page, for a request that shows drawings; returns what came of it. */
  draw?: (versions: unknown) => Promise<Drew>;
  /** Pictures of what it drew, for the same requests. */
  look?: AgentRequest['look'];
  /** It stopped without handing this in; `why` is a sentence for the person. */
  stopped(why: string): void;
};

type Entry = BridgeRequest & AtWork & { handed: boolean; /** Starts waiting for the agent (what it says, and when it gives up); set while the agent is on other work. */ wait: (() => void) | null; /** It has gone quiet, so there is little point waiting for it. */ silent: boolean; claimed: () => void; timers: ReturnType<typeof setTimeout>[]; resolve: (r: AgentResponse) => void; reject: (e: Error) => void };
export type SubmitResult = { ok: true } | { ok: false; problems: string[] };

export type Bridge = {
  agent: Agent;
  /** The oldest request Claude hasn't been handed yet, or else the oldest still waiting for output. Marks it handed. */
  next(id?: string): BridgeRequest | null;
  unclaimed(id: string): boolean;
  /** The next request to hand over: now if one is waiting, else the next one made, or null when `signal` aborts. */
  waitForNext(signal: AbortSignal): Promise<BridgeRequest | null>;
  submit(id: string, output: unknown): SubmitResult;
  fail(id: string, reason: string): boolean;
  /** It couldn't reach the agent; `why` is a sentence for the person. */
  unreached(id: string, why: string): void;
  /** The request the agent is on (the latest of those `mine` picks); null when it isn't on one. */
  working(mine?: (id: string) => boolean): AtWork | null;
  /** Every request handed over and not finished with. */
  inHand(): AtWork[];
  /** Requests still waiting for output. */
  outstanding(): BridgeRequest[];
};

export const CLAUDE_CODE_SESSION = 'claude-code';
/** Said on the page when they stopped the work there themselves. */
export const YOU_STOPPED = 'You stopped this.';

export const NOT_PICKED_UP = CLAUDE_CODE.notPickedUp;
export const NEVER_PICKED_UP = CLAUDE_CODE.neverPickedUp;

const view = (e: Entry): BridgeRequest => ({ id: e.id, label: e.label, prompt: e.prompt, schema: e.schema, tools: e.tools, continues: e.continues });

export function createBridge(o: {
  announce: (r: BridgeRequest) => void;
  /** Which agent picks requests up, for what the page says (default Claude Code). Asked per request: the channel only
   * knows once the MCP client has connected. */
  host?: () => AgentHost;
  /**
   * The person pressed Stop on the page while the agent is on this: have it stop. True once it has been told, which is
   * after the step it is on; false when there is no telling it.
   */
  halt?: (id: string) => Promise<boolean>;
  /** A request is finished with, however it ended. */
  settled?: (id: string) => void;
  /** How long the page waits for that before it says the work is stopped anyway (default 20 s). */
  haltMs?: number;
  /** After this long unclaimed, say so on the page (default: the host's `nudgeMs`). */
  nudgeMs?: number;
  /** After this long unclaimed, give up with an error (default 5 min). */
  giveUpMs?: number;
}): Bridge {
  const host = o.host ?? (() => CLAUDE_CODE);
  const giveUpMs = o.giveUpMs ?? 5 * 60_000;
  const entries: Entry[] = [];
  const waiters: ((r: Entry) => void)[] = [];
  let n = 0;

  const agent: Agent = (req: AgentRequest) =>
    new Promise<AgentResponse>((resolve, reject) => {
      if (req.signal?.aborted) return reject(new AgentStopped(YOU_STOPPED));
      const h = host();
      const entry: Entry = {
        id: `r${++n}`,
        label: req.label ?? 'Work for Evoke',
        prompt: req.prompt,
        schema: req.schema,
        tools: req.tools ?? ['Read', 'Grep', 'Glob'],
        continues: !!req.resume,
        edits: !!req.edits,
        handed: false,
        wait: null,
        claimed: () => req.onProgress?.({ kind: 'status', text: h.claimed }),
        asking: (asking) => req.onProgress?.({ kind: 'asking', text: '', asking }),
        say: (line) => req.onProgress?.({ kind: 'status', text: line }),
        silent: false,
        quiet: (text) => {
          entry.silent = !!text;
          req.onProgress?.({ kind: 'quiet', text: '', quiet: text });
        },
        now: (now) => req.onProgress?.({ kind: 'now', text: '', now }),
        said: () => req.said?.() ?? [],
        draw: req.draw,
        look: req.look,
        stopped: (why) => entry.reject(new AgentStopped(why)),
        timers: [],
        resolve: (r) => {
          settle(entry);
          resolve(r);
        },
        reject: (e) => {
          settle(entry);
          reject(e);
        },
      };
      entries.push(entry);
      const onAbort = () => {
        if (!entries.includes(entry)) return;
        if (!entry.handed || !o.halt) return entry.reject(new AgentStopped(YOU_STOPPED));
        const unheard = `${YOU_STOPPED} ${h.name} may still finish the step it was on.`;
        const late = setTimeout(() => entry.reject(new AgentStopped(unheard)), o.haltMs ?? (entry.silent ? 2_000 : 20_000));
        entry.timers.push(late);
        void o.halt(entry.id).then((told) => entry.reject(new AgentStopped(told ? YOU_STOPPED : unheard)));
      };
      req.signal?.addEventListener('abort', onAbort, { once: true });
      // The newest waiting call: one Claude has open right now (starting a flow, handing in) beats an older listener left
      // running in the background, which keeps waiting for the next request.
      const waiter = waiters.pop();
      if (waiter) {
        entry.handed = true;
        entry.claimed();
        waiter(entry);
        return;
      }
      // The agent is on other work (another flow's): this one is next, and
      // nobody is late in picking it up until that is done.
      entry.wait = () => {
        entry.wait = null;
        req.onProgress?.({ kind: 'status', text: h.waiting });
        const later = (ms: number, f: () => void) => {
          const t = setTimeout(() => {
            if (!entry.handed && entries.includes(entry)) f();
          }, ms);
          t.unref?.();
          entry.timers.push(t);
        };
        later(o.nudgeMs ?? h.nudgeMs, () => req.onProgress?.({ kind: 'status', text: h.notPickedUp }));
        later(giveUpMs, () => entry.reject(Object.assign(new AgentStopped(h.neverPickedUp), { unheard: true })));
      };
      if (entries.some((e) => e.handed)) req.onProgress?.({ kind: 'status', text: `${h.name} is finishing something else first. This is next.` });
      else entry.wait();
      o.announce(view(entry));
    });

  /** Off the list, timers stopped. Safe to call twice. */
  function settle(e: Entry) {
    const i = entries.indexOf(e);
    if (i >= 0) entries.splice(i, 1);
    if (i >= 0) o.settled?.(e.id);
    for (const t of e.timers) clearTimeout(t);
    e.timers = [];
    e.wait = null;
    // The agent is free: what waited behind its work waits as usual now.
    if (!entries.some((x) => x.handed)) for (const x of entries) if (!x.handed) x.wait?.();
  }

  const take = (id?: string): Entry | null => {
    const e = entries.find((x) => !x.handed && (!id || x.id === id)) ?? null;
    if (e) {
      e.handed = true;
      e.wait = null;
      e.claimed();
    }
    return e;
  };

  return {
    agent,
    unclaimed(id) {
      return entries.some((e) => e.id === id && !e.handed);
    },
    next(id) {
      const e = take(id) ?? (id ? null : entries[0]) ?? null;
      return e ? view(e) : null;
    },
    waitForNext(signal) {
      const now = take();
      if (now) return Promise.resolve(view(now));
      if (signal.aborted) return Promise.resolve(null);
      return new Promise((resolve) => {
        const waiter = (e: Entry) => {
          signal.removeEventListener('abort', onAbort);
          resolve(view(e));
        };
        const onAbort = () => {
          const i = waiters.indexOf(waiter);
          if (i >= 0) waiters.splice(i, 1);
          resolve(null);
        };
        waiters.push(waiter);
        signal.addEventListener('abort', onAbort, { once: true });
      });
    },
    submit(id, output) {
      const e = entries.find((x) => x.id === id);
      if (!e) return { ok: false, problems: [`No request "${id}" is waiting. It may have been answered already, or stopped.`] };
      let value = output;
      if (typeof value === 'string') {
        try {
          value = JSON.parse(value);
        } catch {
          return { ok: false, problems: ['`output` must be a JSON object matching the schema, not text.'] };
        }
      }
      const validator = validatorFor(e.schema);
      if (validator) {
        const parsed = validator.safeParse(value);
        if (!parsed.success) {
          return { ok: false, problems: parsed.error.issues.slice(0, 12).map((i) => `${i.path.join('.') || '(output)'}: ${i.message}`) };
        }
      } else if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return { ok: false, problems: ['`output` must be a JSON object matching the schema.'] };
      }
      // The raw value, not zod's output: callers parse it themselves, exactly as they do structured output.
      e.resolve({ output: value, sessionId: CLAUDE_CODE_SESSION, cost: null });
      return { ok: true };
    },
    fail(id, reason) {
      const e = entries.find((x) => x.id === id);
      if (!e) return false;
      e.reject(new Error(`${host().name} couldn't finish this: ${reason}`));
      return true;
    },
    unreached: (id, why) => entries.find((x) => x.id === id && !x.handed)?.reject(new AgentStopped(why)),
    working(mine) {
      const e = entries.findLast((x) => x.handed && (!mine || mine(x.id)));
      return e ?? null;
    },
    inHand: () => entries.filter((e) => e.handed),
    outstanding: () => entries.map(view),
  };
}
