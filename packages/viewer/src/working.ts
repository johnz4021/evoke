// What the agent is doing while a question runs, in words, for the working card and the question box.
import type { JobInfo } from './api';

/**
 * What the agent is doing, in words: stopping because they asked, waiting for their permission, changing the code once files it wrote turn up (the server finds them in the
 * working tree; agents don't report edits), then updating the map to what it built.
 */
export function workingOn(job: JobInfo, name: string): string {
  if (job.stopping) return `Stopping ${name} after the step it's on`;
  if (job.asking?.length) return `${name} is waiting for you`;
  if (job.building?.updating) return 'Updating the map to what was built';
  const n = job.building?.files.length ?? 0;
  if (n) return `${name} is changing the code · ${n} ${n === 1 ? 'file' : 'files'}`;
  return job.building?.acknowledged ? `${name} is making the change` : `${name} is working`;
}
