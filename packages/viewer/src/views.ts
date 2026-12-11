// Which version of a map is on show, and how each box and arrow looks in it. A map of a change shows the code before,
// after, or both; a map with a proposal shows the code now, with the change (or one of its options), or both (plan.ts).
// What isn't part of the version shown stays as a shadow, so the map keeps its shape. The page (graph.tsx) and the
// export (export.ts) both draw from these, so a picture of a version is what the page shows for it.
// A map can be both: part of a plan built (a change) and more proposed. It still gets one switch, the one for what the
// conversation did last (`switchOf`), so the map follows the conversation instead of piling up contexts to keep apart.
import { planGhost, planLabel, planMarks, planViews, type Plan } from './plan';
import type { CheckReport, CodeMap } from './types';

export type When = 'both' | 'before' | 'after';
export type Change = 'added' | 'changed' | 'removed';
/**
 * Not in the version shown: added after it (`later`), removed before it (`gone`), a proposal's shadow (plan.ts), or on a
 * way through switched off in the key (`off`).
 */
export type Ghost = 'later' | 'gone' | 'unbuilt' | 'other' | 'dropped' | 'off';
/** A proposal as drawn; `quiet` when it is shown as part of the code with the change made (drawn solid, plain badge). */
export type Proposed = { kind: 'add' | 'change' | 'remove'; state: 'pending' | 'done'; quiet?: boolean };

/**
 * A version a map can be shown in: on a map of a change, `when`; on a map with a proposal, `plan`. `off`: ways through
 * switched off in the key, drawn as shadows.
 */
export type Version = { when: When; plan: Plan; off?: readonly string[]; on?: Switch };
export type VersionChoice = { id: string; version: Version; label: string; title: string };

/** Whether a map compares the code with a commit. */
export const compares = (report: CheckReport | null): boolean => !!report?.since?.commit;

/** The versions of a proposal this map can show (none when nothing is still proposed). */
export function plansOf(map: CodeMap, report: CheckReport | null): Plan[] {
  return planViews(map, (kind, id) => (kind === 'node' ? report?.nodes[id] : report?.edges[id])?.proposal?.state === 'pending');
}

/** The map's one switch: Before / After for a change, or the proposal's versions. */
export type Switch = 'change' | 'plan';
/** What an answer did, as far as the switch goes (the page's `Answer`). */
type Turn = { added: readonly string[]; proposed?: readonly string[]; built?: boolean };

/**
 * What the conversation did last: built some of the plan (`change`), or proposed something still drawn as proposed
 * (`plan`). Null when no answer did either. `map` is the map as drawn: what a hidden answer added isn't on it, so it
 * doesn't count. `builtAfter`: a question on a related map built some of this one's plan after this many of its
 * answers (`meta.builtFrom`), which counts as a build at that point in this map's conversation.
 */
export function lastDone(map: CodeMap, answers: readonly Turn[], builtAfter: number | null = null): Switch | null {
  const proposed = new Set([...map.nodes, ...map.edges].filter((x) => x.proposed).map((x) => x.id));
  for (let i = answers.length - 1; i >= 0; i--) {
    if (builtAfter !== null && i < builtAfter) return 'change';
    const a = answers[i]!;
    if (a.built) return 'change';
    if ([...a.added, ...(a.proposed ?? [])].some((id) => proposed.has(id))) return 'plan';
  }
  return builtAfter !== null ? 'change' : null;
}

/**
 * Which switch the map shows: the one it has, or with both, the one for what the conversation did last. A map made
 * as both, with nothing done since, shows the change.
 */
export function switchOf(map: CodeMap, report: CheckReport | null, last: Switch | null): Switch | null {
  const change = compares(report);
  const plan = plansOf(map, report).length > 0;
  if (change && plan) return last ?? 'change';
  return change ? 'change' : plan ? 'plan' : null;
}

/**
 * The version drawn for a pick on the switch shown. With the change's switch, what is still proposed is drawn on top;
 * with the proposal's, the code is as it is now (what the build removed is a shadow, what it changed keeps its mark).
 */
export function versionFor(on: Switch | null, report: CheckReport | null, when: When, plan: Plan): Version {
  if (on === 'change') return { when, plan: 'both', on };
  if (on === 'plan') return { when: compares(report) ? 'after' : 'both', plan, on };
  return { when: 'both', plan: 'both' };
}

/**
 * The versions a map can be pictured in, in the order its switch offers them: Before / After / Both on a map of a
 * change, the proposal's versions on a map with one, none otherwise; on a map with both, the switch it shows.
 */
export function versionsOf(map: CodeMap, report: CheckReport | null, last: Switch | null = null): VersionChoice[] {
  const on = switchOf(map, report, last);
  if (on === 'change') {
    const at = report!.since!.commit!.slice(0, 7);
    return [
      { id: 'before', version: versionFor(on, report, 'before', 'both'), label: 'Before', title: `The code as it was at ${at}` },
      { id: 'after', version: versionFor(on, report, 'after', 'both'), label: 'After', title: 'The code as it is now' },
      { id: 'both', version: versionFor(on, report, 'both', 'both'), label: 'Both', title: `What changed since ${at}` },
    ];
  }
  if (on !== 'plan') return [];
  return plansOf(map, report).map((plan) => {
    const l = planLabel(plan);
    return { id: plan, version: versionFor(on, report, 'both', plan), label: l.label, title: l.heading };
  });
}

/** How each box and arrow of a map looks in a version: its shadow, its proposal's look and its change mark, if any. */
export function marksIn(map: CodeMap, report: CheckReport | null, version: Version) {
  const when: When = compares(report) ? version.when : 'both';
  const plans = plansOf(map, report);
  const plan: Plan = plans.includes(version.plan) ? version.plan : 'both';
  const changeOf = (id: string): Change | null => report?.nodes[id]?.change?.kind ?? report?.edges[id]?.change?.kind ?? null;
  /** The way through a box or arrow is on, for a proposal's options: an arrow's own, or a box's at its end. */
  const wayOf = (id: string): string | null => {
    const n = map.nodes.find((x) => x.id === id);
    if (n) return n.branch ?? null;
    const e = map.edges.find((x) => x.id === id);
    const end = (nid: string | undefined) => map.nodes.find((x) => x.id === nid)?.branch;
    return e?.branch ?? end(e?.to) ?? end(e?.from) ?? null;
  };
  const proposalOf = (id: string) => report?.nodes[id]?.proposal ?? report?.edges[id]?.proposal ?? null;
  const off = new Set(version.off ?? []);
  const switchedOff = (id: string): Ghost | null => {
    const way = off.size ? wayOf(id) : null;
    return way && off.has(way) ? 'off' : null;
  };
  return {
    when,
    plan,
    changeOf,
    proposalOf,
    wayOf,
    /** A proposal's look, unless the version shown leaves it out (as the code is now, or another option). */
    proposal: (id: string): Proposed | null => {
      const pr = proposalOf(id);
      return pr && planMarks(plan, pr, wayOf(id)) ? { ...pr, quiet: plan !== 'both' } : null;
    },
    /** What isn't part of the version shown stays on the map as a shadow. */
    ghost: (id: string): Ghost | null => (when === 'before' && changeOf(id) === 'added' ? 'later' : when === 'after' && changeOf(id) === 'removed' ? 'gone' : planGhost(plan, proposalOf(id), wayOf(id)) ?? switchedOff(id)),
    /** In a single version nothing is "added" or "removed": it is simply there, or a shadow. What changed keeps its mark. */
    drawnAs: (kind: Change | null): Change | null => (when === 'both' || kind === 'changed' ? kind : null),
  };
}

/** What a version is called under a picture of it, so a picture pasted somewhere says which version it shows. */
export function captionOf(map: CodeMap, report: CheckReport | null, version: Version): string | null {
  const last = version.on ?? null;
  const choice = versionsOf(map, report, last).find((v) => v.version.when === version.when && v.version.plan === version.plan);
  if (!choice) return null;
  if (switchOf(map, report, last) === 'change') return `${choice.label}: ${choice.title}`;
  const plan = choice.version.plan;
  return plan === 'now' ? 'Now: the code as it is' : plan === 'proposed' ? 'With the change' : plan === 'both' ? 'Both: the change drawn on top of the code' : `With ${plan.slice('option:'.length)}`;
}
