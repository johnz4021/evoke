// In place of working.ts: here a message is on its way for a while before Claude Code has read it, and the page says so.
import type { JobInfo } from '../api';

export const workingOn = (job: JobInfo, name: string): string => (job.quiet ? `Waiting for ${name}` : `${name} is working`);
