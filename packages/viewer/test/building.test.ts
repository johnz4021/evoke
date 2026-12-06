// While the agent changes the code: the page hears which files it has written (found by the server from the working
// tree) and says so in words, then that the map is being updated to what was built.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { check, parseMap } from '@illuminate/core';
import { workingOn } from '../src/working';
import { initialState, reducer, type State } from '../src/state';

const APP = fileURLToPath(new URL('../../core/test/fixtures/care-app', import.meta.url));
const map = (() => {
  const r = parseMap(JSON.parse(readFileSync(fileURLToPath(new URL('../../core/test/fixtures/care-app.map.json', import.meta.url)), 'utf8')));
  if (!r.ok) throw new Error(r.problems.join('\n'));
  return r.map;
})();
const meta = { id: 'm', question: map.question, createdAt: '', updatedAt: '', commit: null, makerSession: null, explainerSession: null, cost: 0 };
const ready = (): State => reducer(initialState('m'), { type: 'loaded', payload: { meta, map, report: check(map, APP), job: null, failure: null, answers: [] } });

describe('building', () => {
  it('is kept on the running job, and goes when the job ends', () => {
    let s = reducer(ready(), { type: 'event', event: { type: 'job', mapId: 'm', job: 'ask', status: 'started', question: 'Build it', at: 1 } });
    expect(s.job?.building).toBeUndefined();
    s = reducer(s, { type: 'event', event: { type: 'building', mapId: 'm', building: { files: ['a.ts', 'b.ts'] } } });
    expect(s.job?.building).toEqual({ files: ['a.ts', 'b.ts'] });
    s = reducer(s, { type: 'event', event: { type: 'building', mapId: 'other', building: { files: ['c.ts'] } } });
    expect(s.job?.building?.files).toEqual(['a.ts', 'b.ts']); // another map's job
    s = reducer(s, { type: 'event', event: { type: 'job', mapId: 'm', job: 'ask', status: 'done', question: 'Build it' } });
    expect(s.job).toBeNull();
    expect(reducer(s, { type: 'event', event: { type: 'building', mapId: 'm', building: { files: ['a.ts'] } } }).job).toBeNull(); // no job, nothing to mark
  });

  it('says in words what the agent is doing', () => {
    const job = { kind: 'ask' as const, question: 'q', progress: [] };
    expect(workingOn(job, 'Claude Code')).toBe('Claude Code is working');
    expect(workingOn({ ...job, building: { files: ['a.ts'] } }, 'Claude Code')).toBe('Claude Code is changing the code · 1 file');
    expect(workingOn({ ...job, building: { files: ['a.ts', 'b.ts'] } }, 'Codex')).toBe('Codex is changing the code · 2 files');
    expect(workingOn({ ...job, building: { files: ['a.ts'], updating: true } }, 'Claude Code')).toBe('Updating the map to what was built');
    // After the acknowledgement of a change they asked for, before any file is written.
    expect(workingOn({ ...job, building: { files: [], acknowledged: true } }, 'Claude Code')).toBe('Claude Code is making the change');
    expect(workingOn({ ...job, building: { files: ['a.ts'], acknowledged: true } }, 'Claude Code')).toBe('Claude Code is changing the code · 1 file');
  });
});
