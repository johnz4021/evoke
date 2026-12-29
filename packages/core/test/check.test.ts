// The checker against the care-app fixture: a screen or an arrow is confirmed only while every line it cites is there.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check } from '../src/check';
import { parseMap } from '../src/format';
import { APP, cleanup, copyApp, FLOW, load, variant } from './care';

afterAll(cleanup);

describe('a flow', () => {
  it('is confirmed line by line, screens and arrows', () => {
    const r = check(load(), APP);
    expect(r.summary).toEqual({ claims: 5, confirmed: 5, unconfirmed: 0 });
    expect(r.nodes.patient).toEqual({ status: 'confirmed', evidence: [{ file: 'src/ui/PatientPage.tsx', line: 10, ok: true, foundAt: 10, reason: null }], reasons: [] });
  });

  it('is confirmed when it is empty: what they asked for isn\'t in the app yet', () => {
    expect(check(load({ ...FLOW, nodes: [], edges: [] }), APP).summary).toEqual({ claims: 0, confirmed: 0, unconfirmed: 0 });
  });

  it('fails where a cited line isn\'t there, and says why; one line of two is enough to fail', () => {
    const r = check(variant((m) => {
      m.nodes[1].evidence.push({ file: 'src/ui/PatientNotes.tsx', line: 7, text: '<button>Archive</button>' });
      m.edges[0].evidence = [{ file: 'src/ui/Gone.tsx', line: 1, text: 'x' }];
      m.edges[1].evidence[0] = { file: 'src/ui/PatientSidebar.tsx', line: 90, text: 'href="/billing"' };
    }), APP);
    expect(r.nodes.notes).toMatchObject({ status: 'unconfirmed', evidence: [{ ok: true }, { ok: false }], reasons: ['src/ui/PatientNotes.tsx:7: "<button>Archive</button>" isn\'t on line 7 or near it'] });
    expect(r.edges['patient-notes']!.status).toBe('unconfirmed');
    expect(r.edges['patient-leads']!.reasons[0]).toContain('the file has only');
    expect(r.summary).toEqual({ claims: 5, confirmed: 2, unconfirmed: 3 });
  });

  it('finds a line that moved, near or far, as long as only one line can be meant', () => {
    expect(check(variant((m) => { m.nodes[1].evidence[0].line = 7; }), APP).nodes.notes!.evidence[0]).toMatchObject({ ok: true, foundAt: 5 });
    const root = copyApp();
    const file = join(root, 'src/ui/PatientNotes.tsx');
    writeFileSync(file, `${'// padding\n'.repeat(20)}${readFileSync(file, 'utf8')}`);
    expect(check(load(), root).nodes.notes!.evidence[0]).toMatchObject({ ok: true, foundAt: 25 });
    writeFileSync(file, `${readFileSync(file, 'utf8')}// <h2>Notes</h2>\n`);
    expect(check(load(), root).nodes.notes!.reasons[0]).toContain('appears 2 times elsewhere in the file');
  });
});

describe('safety', () => {
  it('never reads secrets or files outside the project, even when a flow cites them', () => {
    expect(check(variant((m) => { m.nodes[0].evidence[0] = { file: '.env', line: 1, text: 'EMAIL_API_KEY' }; }), APP).nodes.patient!.reasons).toEqual(['.env:1: secret files are never read']);
    const bad = structuredClone(FLOW);
    bad.nodes[0]!.evidence[0]!.file = '../outside.ts';
    expect(parseMap(bad)).toEqual({ ok: false, problems: ['screen "patient": evidence file "../outside.ts" must be a path inside the repo'] });
  });
});
