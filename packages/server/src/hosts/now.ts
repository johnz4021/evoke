// What an agent is on right now, for the working card on the page: the latest thing it wrote between steps, and what has
// been running for a while (a command, a helper, something left running when its turn ended). It comes from the hooks
// its own program runs at each step (plugin/hooks/step.mjs), so nothing is asked of the agent for it: asking it to
// report would cost a round trip each time, and during a long command it can't say anything anyway. The page shows
// what has run for more than a few seconds, so quick steps (reading, searching) never flicker past.
import type { Now, Running } from '../agent';
import type { Step } from './steps';

/** Tool calls that aren't work to show: illuminate's own (they wait on purpose), and questions the page already shows. */
const NOT_WORK = /illuminate|^AskUserQuestion$|^request_user_input$/;
/** A link to one of illuminate's pages. */
const OWN_ADDRESS = /http:\/\/127\.0\.0\.1:\d+\/\S*\?t=/;
/** Tools that start a helper; the helper itself is followed by its own start and stop. */
const HELPER = /^(Agent|Task|spawn_agent)$/;

function tracker() {
  let words = '';
  let stale = '';
  const running = new Map<string, Running>();
  const helpers = new Map<string, Running>();
  let left: Running[] = [];
  /** What helpers were asked for, waiting for their start. */
  const asked: string[] = [];
  /** Calls started in the background, and calls already over (the hooks before and after a call can arrive out of order). */
  const background = new Set<string>();
  const over = new Set<string>();
  const end = (id: string) => {
    const r = running.get(id);
    running.delete(id);
    over.add(id);
    if (over.size > 500) over.delete(over.values().next().value!);
    // Started in the background: it goes on after the call returns.
    if (r && background.delete(id)) left.push({ ...r, kind: 'left' });
  };
  const clear = () => {
    running.clear();
    helpers.clear();
    left = [];
    asked.length = 0;
    background.clear();
  };
  return {
    clear,
    /** New work: its words start afresh, and the line on show when it arrived isn't shown again (it was written before). */
    forgetWords: (was: string) => { words = ''; stale = was; },
    now: (): Now => ({ ...(words ? { words } : {}), running: [...running.values(), ...helpers.values(), ...left] }),
    step(s: Step, at: number) {
      // Its latest words as of this step: none when that line was about illuminate, or was there before the work came.
      // Nor when it hands over the page's address: whoever reads this is on that page.
      if (!s.agent) words = s.words === stale || OWN_ADDRESS.test(s.words) ? '' : s.words;
      switch (s.event) {
        case 'PreToolUse':
          if (s.agent || NOT_WORK.test(s.tool)) return;
          if (HELPER.test(s.tool)) asked.push(s.what);
          else if (s.what && s.toolId && !over.has(s.toolId)) {
            running.set(s.toolId, { kind: 'command', what: s.what, since: at, ...(s.code ? { code: true as const } : {}) });
            if (s.bg) background.add(s.toolId);
          }
          return;
        case 'PostToolUse':
        case 'PostToolUseFailure':
          if (!s.agent) end(s.toolId);
          return;
        case 'PostToolBatch':
          if (!s.agent) for (const id of s.toolIds) end(id);
          return;
        case 'SubagentStart':
          if (s.agent) helpers.set(s.agent, { kind: 'helper', what: asked.shift() || '', since: at });
          return;
        case 'SubagentStop':
          helpers.delete(s.agent);
          return;
        case 'Stop':
          if (s.agent) return;
          running.clear();
          // What it left running, as Claude Code lists it (helpers are followed apart). Each keeps the time it was first seen.
          left = s.tasks.filter((t) => t.type !== 'subagent' && t.type !== 'MCP task').map((t) => left.find((l) => l.what === t.what) ?? { kind: 'left', what: t.what, since: at });
          return;
        case 'StopFailure':
        case 'Interrupt':
          clear();
          words = '';
      }
    },
  };
}

/** Follows each session (Claude Code) or chat (Codex) by `key`. */
export function createNow() {
  const byKey = new Map<string, { t: ReturnType<typeof tracker>; sent: string; work: string }>();
  return {
    /**
     * Takes a step in; returns what to show when it changed. `work`: the requests the agent has in hand, so a new piece of
     * work doesn't start with the words it wrote for the last one.
     */
    step(key: string, s: Step, work: string, at = Date.now()): Now | null {
      let k = byKey.get(key);
      if (!k) byKey.set(key, (k = { t: tracker(), sent: '', work: '' }));
      if (k.work !== work) {
        k.work = work;
        k.t.forgetWords(s.words);
        k.sent = '';
      }
      k.t.step(s, at);
      const now = k.t.now();
      const sent = JSON.stringify(now);
      if (sent === k.sent) return null;
      k.sent = sent;
      return now;
    },
  };
}
