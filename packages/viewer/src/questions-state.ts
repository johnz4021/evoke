// What is picked or written for each question the agent asks, and the answers that makes.
import type { Asking } from './types';

export type Picked = { labels: string[]; own: string };

/** A choice pressed: it joins or leaves the others where several can be picked, else it is the answer. */
export function toggle(p: Picked, label: string, many: boolean): Picked {
  if (!many) return { labels: [label], own: '' };
  return { ...p, labels: p.labels.includes(label) ? p.labels.filter((l) => l !== label) : [...p.labels, label] };
}

/** Their answer to each question (several choices joined with commas, as Claude Code does); null while one has none. */
export function answersFrom(questions: NonNullable<Asking['questions']>, picked: readonly Picked[]): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (const [i, q] of questions.entries()) {
    const p = picked[i]!;
    const order = q.options.map((o) => o.label).filter((l) => p.labels.includes(l));
    const answer = [...order, p.own.trim()].filter(Boolean).join(', ');
    if (!answer) return null;
    out[q.question] = answer;
  }
  return out;
}
