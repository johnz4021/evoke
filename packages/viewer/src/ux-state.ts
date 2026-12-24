// What a design page (ux.tsx) knows, and how it changes with what the server says.
import type { JobInfo } from './api';
import { DEFAULT_AGENT } from './asking';
import type { CheckReport, MapMeta, PageAgent, Pictures, ServerEvent, UxState } from './types';

export type Page = { phase: 'loading' | 'making' | 'ready' | 'failed' | 'missing'; meta: MapMeta | null; question: string; report: CheckReport | null; job: JobInfo | null; error: string | null; ux: UxState | null; pictures: Pictures | null; agent: PageAgent };
export const START: Page = { phase: 'loading', meta: null, question: '', report: null, job: null, error: null, ux: null, pictures: null, agent: DEFAULT_AGENT };

/** The page after something happened on the server. */
export function onEvent(p: Page, e: ServerEvent, mapId: string): Page {
  if (e.type === 'agent') return { ...p, agent: e.agent };
  if (e.mapId !== mapId) return p;
  switch (e.type) {
    case 'ux': return { ...p, ux: e.ux };
    case 'map': return { ...p, phase: 'ready', meta: e.meta, question: e.map.question, report: e.report };
    case 'pictures': return { ...p, pictures: e.pictures };
    case 'job':
      if (e.status === 'started') return { ...p, job: { kind: e.job, question: e.question, progress: [], startedAt: e.at ?? Date.now() }, error: null, phase: e.job === 'make' ? 'making' : p.phase, question: p.question || e.question };
      return { ...p, job: null, ...(e.job === 'make' && e.status === 'failed' ? { phase: 'failed' as const, error: e.error ?? 'Something went wrong.' } : {}) };
    case 'progress': return p.job ? { ...p, job: { ...p.job, progress: [...p.job.progress, e.text].slice(-100) } } : p;
    case 'building': return p.job ? { ...p, job: { ...p.job, building: e.building } } : p;
    case 'jobUpdate': return p.job ? { ...p, job: { ...p.job, ...e.change } } : p;
    case 'asking': return p.job ? { ...p, job: { ...p.job, asking: e.asking } } : p;
    default: return p;
  }
}
