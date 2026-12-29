// What the agent is doing, in words, for the message it is on.
import type { JobInfo } from './api';

/** Stopping because they asked, waiting for them, or changing the code (once files it wrote turn up: agents don't report edits). */
export function workingOn(job: JobInfo, name: string): string {
  if (job.stopping) return `Stopping ${name} after the step it's on`;
  if (job.asking?.length) return `${name} is waiting for you`;
  const n = job.building?.files.length ?? 0;
  return n ? `${name} is changing the code · ${n} ${n === 1 ? 'file' : 'files'}` : `${name} is working`;
}
