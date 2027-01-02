// What every host builds on: the tools both agents get, how a request reads as a tool result, and the shape of a host
// adapter. The channel (channel.ts) is the shared plumbing; each agent's own behaviour lives in its file here
// (claude-code.ts, codex.ts), and nothing outside `hosts/` asks which agent is connected.
import type { ServerNotification } from '@modelcontextprotocol/sdk/types.js';
import type { AskReply } from '../agent';
import type { Bridge, BridgeRequest } from '../bridge';
import type { AgentHost } from '../host';
import type { EvokeServer } from '../server';

/**
 * Tool annotations. Codex asks the person before each MCP tool call unless a tool says it only reads, or that it
 * neither destroys anything nor reaches outside this machine (openai/codex `mcp_tool_call.rs`). Evoke's tools
 * write only under `.evoke/` and talk only to this machine, so they say so; `readOnlyHint` only where it's true.
 */
export const local = (title: string, readOnly = false) => ({ title, readOnlyHint: readOnly, destructiveHint: false, idempotentHint: false, openWorldHint: false });

export type ToolDef = { name: string; description: string; inputSchema: Record<string, unknown>; annotations: ReturnType<typeof local> };

/** The tools every agent gets. Each host adds its own after `evoke_fail` (`withHostTools`). */
export const SHARED_TOOLS: ToolDef[] = [
  {
    name: 'evoke_flow',
    description: 'Open a page for working on the design of this app: its screens, drawn from its code whatever it is written in (nothing has to run), in the order people go through them. The person talks with you there about what they see, points at things on a screen, and drags, adds or takes out screens; the screens update as you change the code. Something the app doesn\'t have yet, or an app that doesn\'t exist yet, starts there too, on an empty canvas you draw on. Returns the first piece of work for you to do.',
    annotations: local('Work on the design'),
    inputSchema: {
      type: 'object',
      properties: {
        what: { type: 'string', maxLength: 300, description: 'What they want to work on, in their own words: a part of the app ("booking an appointment"), a change to one, or something new. Leave it out when they haven\'t said: the page then shows their flows and asks them.' },
        flow: { type: 'string', description: 'Opens a flow they have already, by its id, instead of starting one. Calling this without `what` lists them.' },
        repo: { type: 'string', description: 'The project\'s folder, if not the one Claude Code was started in.' },
      },
      required: [],
    },
  },
  {
    name: 'evoke_next',
    description: 'Get the next piece of work Evoke has for you (after an Evoke channel message).',
    annotations: local('Get the next request', true),
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'evoke_submit',
    description: 'Hand in your output for an Evoke request. It is checked; if it can\'t be read you get the problems back to fix. Returns the next piece of work, if there is one.',
    annotations: local('Hand in a request'),
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string' },
        output: { type: 'object', description: 'JSON matching the request\'s schema.' },
      },
      required: ['request_id', 'output'],
    },
  },
  {
    name: 'evoke_fail',
    description: 'Give up on an Evoke request, saying why in plain words. The person sees it on the page.',
    annotations: local('Give up on a request'),
    inputSchema: {
      type: 'object',
      properties: { request_id: { type: 'string' }, reason: { type: 'string' } },
      required: ['request_id', 'reason'],
    },
  },
  {
    name: 'evoke_draw',
    description: 'For a request from the page: show the person a screen, the whole flow, or whatever else you are working out with them, on the canvas, right away, while you go on working on that request. Draw one, or several to flip between. Nothing in the code changes.',
    annotations: local('Draw on the canvas'),
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string', description: 'The request you are working on.' },
        versions: { type: 'array', items: { type: 'object' }, description: 'Up to 6, each as `versions` in that request\'s output: `name`, and for a screen `screen` and `edits` or `html` (`from`, `css`, `light`, `script`, `frame`, `size` where needed), or for the flow `flow` (`arrows`, all of them, the new `screens`, and `values` and `at` where they help).' },
      },
      required: ['request_id', 'versions'],
    },
  },
  {
    name: 'evoke_look',
    description: 'For a request from the page: see drawings as the person sees them, as pictures. Those of a version you drew (with evoke_draw), or without `version` the app\'s screens as they are drawn now. With `do`, operate them first, as the person would.',
    annotations: local('Look at drawings'),
    inputSchema: {
      type: 'object',
      properties: {
        request_id: { type: 'string', description: 'The request you are working on.' },
        version: { type: 'string', description: 'The name of a version of the flow or of a screen.' },
        screens: { type: 'array', items: { type: 'string' }, description: 'Only these, by id; all of them when left out.' },
        do: {
          type: 'array', items: { type: 'object' },
          description: 'What to do in frames that have a script before they are pictured, in order. Each step: `screen` (its id; the one before when left out) and one of `click` (words on it, a `data-part`, or a selector), `drag` (the same, with `to` or `by: [dx, dy]`), `key` ("Space", "ArrowRight", "a"; `hold` in ms), `type` (words), `set` (values, by name), `wait` (ms). `see: true` takes a picture after that step too. You also get what scripts reported and the values afterwards.',
        },
      },
      required: ['request_id'],
    },
  },
];

/** The shared tools as a host shows them (`adjust`), with its own tools after `evoke_fail`. */
export function withHostTools(own: ToolDef[], adjust: (t: ToolDef) => ToolDef = (t) => t): ToolDef[] {
  const shared = SHARED_TOOLS.map(adjust);
  const at = shared.findIndex((t) => t.name === 'evoke_fail') + 1;
  return [...shared.slice(0, at), ...own, ...shared.slice(at)];
}

/** A request as the agent reads it: what it's for, how to answer, the prompt, and the output schema. */
export function requestText(r: BridgeRequest): string {
  return [
    `## Evoke request ${r.id}: ${r.label}`,
    '',
    `When you're done, call evoke_submit with request_id "${r.id}" and \`output\`: a JSON object matching the schema at the end.`,
    r.tools.length ? '' : 'Answer from what is in this request alone. Don\'t read the code for this one.',
    r.continues ? 'This follows on from your earlier work for Evoke in this conversation.' : '',
    '',
    '---',
    r.prompt,
    '---',
    '',
    '## Output schema (JSON Schema)',
    JSON.stringify(r.schema),
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n');
}

/** What the agent is told after Evoke opened a page in the browser. */
export const browserLink = (url: string) => `Opened in your browser. If the tab didn't appear, use this link: ${url}`;

/** The MCP request's extra information, as much of it as Evoke uses. */
export type Extra = {
  signal: AbortSignal;
  _meta?: { progressToken?: string | number; [key: string]: unknown };
  sendNotification: (n: ServerNotification) => Promise<void>;
};
export type Text = { content: { type: 'text'; text: string }[]; isError?: boolean };
/** The same, with pictures among it. */
export type Shown = { content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[]; isError?: boolean };
export const text = (t: string, isError = false): Text => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });

/** Characters that don't show, or that reorder text, written out: what is approved must be what is read. */
export const plain = (s: string): string =>
  s.replace(/\r\n/g, '\n').replace(/(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}⟩`);

/** What the channel lends a host: the shared machinery its behaviour is built from. */
export type ChannelKit = {
  bridge: Bridge;
  /** Page servers started, by repo (some may still be starting, or have failed to). */
  servers: ReadonlyMap<string, Promise<EvokeServer>>;
  /** Waits for the next request, or what finished, or hands the turn back after a while. */
  whatNext(extra: Extra): Promise<Text>;
  /** Progress notifications while a call waits; returns the function that stops them. */
  keepAlive(extra: Extra): () => void;
  /** Sends the MCP client a notification. */
  notify(n: ServerNotification): Promise<void>;
  /** The name and version the MCP client gave when it connected. */
  client(): { name?: string; version?: string } | undefined;
};

/** One agent's behaviour in the channel. */
export type HostAdapter = {
  /** What the bridge and page are told about this agent, as things stand now (pairing can change it). */
  settings(): AgentHost;
  /** The tools this agent sees. */
  tools: ToolDef[];
  /** New work, made while no tool call was waiting for it. */
  announce(r: BridgeRequest): void;
  /** A request as a tool result, for the call that gets it. */
  deliver(r: BridgeRequest, extra: Extra): string;
  /** Before any tool call is handled. */
  beforeCall(name: string, args: Record<string, unknown>, extra: Extra): Promise<void>;
  /** This agent's own tools, or its own take on a shared one; null leaves the call to the channel. */
  call(name: string, args: Record<string, unknown>, extra: Extra): Promise<Text | null>;
  /** A request is finished with: handed in, given up, or stopped. */
  forget(id: string): void;
  /**
   * The person pressed Stop on the page while the agent is on this request: tell it to stop after the step it is on, and
   * keep it from going on with that work. Resolves true once it has been told.
   */
  halt(id: string): Promise<boolean>;
  /** The person answered, on the page, something this agent asked (null: they'd rather answer in the agent's own program); false if it's no longer asked. */
  answerAsk(id: string, reply: AskReply): boolean;
  /** The channel is closing. */
  end?(): void;
  /** Every page server has stopped (Stop, or the last tab closed). */
  closed(): void;
  /** `evoke_next` with no request waiting. */
  idle(extra: Extra): Promise<Text>;
  /**
   * What was handed in is done and on the page: waits, in that same call, for what the person says next. Only for an agent
   * whose calls can stay open that long; without it the agent is told it is done, and what to do then (`followUp`).
   */
  rest?(extra: Extra): Promise<Text>;
  /** A waiting call handed the turn back with nothing to do yet. */
  stillWorking: string;
  /** Said after a flow is ready, or after a job failed, so the agent picks up what comes next. */
  followUp: string;
  /** What `evoke_flow` says about the page it opened. */
  opening(url: string): string;
};
