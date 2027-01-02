// The one place Evoke talks to a model: a read-only Claude Agent SDK session that returns structured output.
// Read, Grep and Glob only; secret files are refused and left out of searches. Tests swap in a fake `Agent`.
import * as path from 'node:path';
import type { HookCallback, PreToolUseHookInput } from '@anthropic-ai/claude-agent-sdk';
import { isSecretPath } from '@evoke/core';
import type { Looked } from './look';

/** Something the agent's own program needs the person's permission for before it can go on (hosts/permissions.ts). */
export type Asking = {
  id: string;
  /** What it wants to do, to finish "Claude Code wants to …" (empty when only that it is waiting is known). */
  what: string;
  /** The agent's own words for it. */
  why?: string;
  /** The command or change itself, whole. */
  detail?: string;
  /** The folder it happens in. */
  where?: string;
  /** The most that allowing it can mean, when the agent doesn't say exactly. */
  scope?: string;
  /** It can only be answered in the agent's terminal. */
  inTerminal?: true;
  /** The agent holds its own prompt back until this is answered: where the person can have it asked instead ("Codex"). */
  handTo?: string;
  /** It is asking them to choose, not for permission: each question, with its choices (they can also write their own). */
  questions?: Question[];
};
export type Question = { question: string; header?: string; options: { label: string; description?: string }[]; /** More than one can be picked. */ many?: true };
/** What the person said on the page: yes, no, their answers (by question), or null to be asked in the agent's own program. */
export type AskReply = boolean | null | { answers: Record<string, string> };
/**
 * `asking`: everything being asked now (none: it was answered). `quiet`: the agent has taken no step for a while, in
 * words (null: it is going again).
 */
export type Progress =
  | { kind: 'read' | 'search' | 'list' | 'status'; text: string }
  | { kind: 'asking'; text: string; asking: Asking[] }
  | { kind: 'quiet'; text: string; quiet: string | null }
  | { kind: 'now'; text: string; now: Now | null };

/**
 * What the agent is on right now, from its own program's hooks (hosts/now.ts): the last thing it wrote between steps, and
 * what has been running for a while. Nothing is asked of the agent for it.
 */
export type Now = {
  /** Its latest words, as it wrote them in its own window. */
  words?: string;
  running: Running[];
};
/** `since` is epoch ms. `code`: `what` is a command, not words (Codex gives no description). */
export type Running = { kind: 'command' | 'left' | 'helper'; what: string; since: number; code?: true };

/** The agent stopped before handing its work in: the person stopped it (on the page, or in its own program), or it couldn't go on. */
export class AgentStopped extends Error {}

/** What came of putting drawings on the page. */
export type Drew = { problems: string[]; shown: string[] };
export type AgentRequest = {
  prompt: string;
  /** What this is for, in a few plain words ("Finding the screens of …"). Shown when the request is handed to Claude Code. */
  label?: string;
  schema: Record<string, unknown>;
  cwd: string;
  /** Continue an earlier session (follow-up questions keep what was already read). */
  resume?: string | null;
  model?: string;
  maxTurns?: number;
  /** Tools Claude may use: a subset of Read, Grep and Glob (default all three; `[]` for none, answering from the prompt). */
  tools?: readonly string[];
  onProgress?: (p: Progress) => void;
  /** The agent changes the code for this, rather than only reading it. */
  edits?: boolean;
  /** What the person has said about this work since it started and the agent hasn't heard yet. Taking it counts as passing it on. */
  said?: () => string[];
  /** The agent can put drawings on the page while it works on this (the design page): takes them, and returns what is wrong with them, and what else there is to say about those now on show. */
  draw?: (versions: unknown) => Promise<Drew>;
  /** The agent can see its drawings as they come out: takes which (`version`, `screens`), and returns pictures of them. */
  look?: (what: unknown) => Promise<Looked>;
  signal?: AbortSignal;
};
export type AgentResponse = { output: unknown; sessionId: string | null; cost: number | null };
export type Agent = (req: AgentRequest) => Promise<AgentResponse>;

export const DEFAULT_MODEL = process.env.EVOKE_MODEL ?? 'claude-opus-5-5';
const READ_ONLY = ['Read', 'Grep', 'Glob'];
/** ripgrep glob that leaves secret files out of a search the model didn't scope itself. */
const NOT_SECRETS = '!**/{.env,.env.*,*.pem,*.key,*.p12,id_rsa*,id_ed25519*,.npmrc,.netrc}';

/** A plain-English progress line for a tool call, with paths relative to the repo. */
export function progressOf(name: string, input: Record<string, unknown>, cwd: string): Progress | null {
  const rel = (p: unknown) => (typeof p === 'string' ? path.relative(cwd, path.resolve(cwd, p)) || '.' : '');
  if (name === 'Read') return { kind: 'read', text: `Reading ${rel(input.file_path)}` };
  if (name === 'Grep') return { kind: 'search', text: `Searching for "${String(input.pattern ?? '')}"${input.path ? ` in ${rel(input.path)}` : ''}` };
  if (name === 'Glob') return { kind: 'list', text: `Looking for files matching ${String(input.pattern ?? '')}` };
  return null;
}

/** Refuse secret files, and keep repo-wide searches away from them. */
export function secretGuard(cwd: string): HookCallback {
  return async (input) => {
    const i = input as PreToolUseHookInput;
    const ti = (i.tool_input ?? {}) as Record<string, unknown>;
    const target = typeof ti.file_path === 'string' ? ti.file_path : typeof ti.path === 'string' ? ti.path : null;
    const rel = target ? path.relative(cwd, path.resolve(cwd, target)) : null;
    if (rel && (rel.startsWith('..') || path.isAbsolute(rel))) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Only files inside this repo can be read.' } };
    }
    if (rel && isSecretPath(rel)) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Secret files are never read.' } };
    }
    if (i.tool_name === 'Grep' && ti.glob === undefined && ti.type === undefined) {
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: { ...ti, glob: NOT_SECRETS } } };
    }
    return {};
  };
}

/** The SDK's own package name, so the published CLI can say what to install when it's missing. */
export const AGENT_SDK = '@anthropic-ai/claude-agent-sdk';

/**
 * The Agent SDK, loaded only when the standalone CLI first asks Claude something. The published package doesn't
 * install it (it brings a whole Claude Code binary, about 250 MB): the plugin and channel use the person's own Claude
 * Code session instead, and downloading it made the plugin's first start too slow for Claude Code to wait for.
 */
async function loadSdk(): Promise<typeof import('@anthropic-ai/claude-agent-sdk')> {
  try {
    return await import('@anthropic-ai/claude-agent-sdk');
  } catch (err) {
    // Only the SDK itself being absent; anything else (a broken install, a missing piece inside it) shows as it is.
    const e = err as { code?: string; message?: string };
    const missing = (e.code === 'ERR_MODULE_NOT_FOUND' || e.code === 'MODULE_NOT_FOUND') && String(e.message).includes(`'${AGENT_SDK}'`);
    if (!missing) throw err;
    throw new Error(
      `Evoke needs ${AGENT_SDK} to ask Claude on its own. Install it next to Evoke ` +
        `(npm i ${AGENT_SDK}), or use Evoke from Claude Code with the plugin, which needs neither.`,
    );
  }
}

export const sdkAgent: Agent = async (req) => {
  const { query } = await loadSdk();
  const abortController = new AbortController();
  req.signal?.addEventListener('abort', () => abortController.abort(), { once: true });
  // Never more than read-only, whatever the caller asks for.
  const tools = READ_ONLY.filter((t) => (req.tools ?? READ_ONLY).includes(t));
  const q = query({
    prompt: req.prompt,
    options: {
      cwd: req.cwd,
      model: req.model ?? DEFAULT_MODEL,
      tools,
      allowedTools: tools,
      permissionMode: 'dontAsk',
      settingSources: [],
      strictMcpConfig: true,
      outputFormat: { type: 'json_schema', schema: req.schema },
      maxTurns: req.maxTurns ?? 60,
      abortController,
      hooks: { PreToolUse: [{ matcher: 'Read|Grep|Glob', hooks: [secretGuard(req.cwd)] }] },
      ...(req.resume ? { resume: req.resume } : {}),
    },
  });
  let sessionId: string | null = null;
  for await (const m of q) {
    if ('session_id' in m && typeof m.session_id === 'string') sessionId = m.session_id;
    if (m.type === 'assistant' && !m.parent_tool_use_id) {
      for (const block of m.message.content) {
        if (block.type !== 'tool_use') continue;
        const p = progressOf(block.name, (block.input ?? {}) as Record<string, unknown>, req.cwd);
        if (p) req.onProgress?.(p);
      }
    }
    if (m.type === 'result') {
      if (m.subtype !== 'success' || m.structured_output === undefined) {
        throw Object.assign(new Error(`Claude stopped before answering (${m.subtype}).`), { cost: m.total_cost_usd });
      }
      return { output: m.structured_output, sessionId, cost: m.total_cost_usd };
    }
  }
  throw new Error('Claude returned no result.');
};
