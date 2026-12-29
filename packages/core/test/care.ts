// A small flow over the care-app fixture, as it is saved: the patient page, its notes, and the way to the leads.
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMap, type CodeMap } from '../src/format';

export const APP = fileURLToPath(new URL('./fixtures/care-app', import.meta.url));
const at = (file: string, line: number, text: string) => [{ file: `src/ui/${file}.tsx`, line, text }];
export const FLOW = {
  version: 1,
  question: 'looking after a patient',
  areas: [{ id: 'app', label: 'App' }],
  nodes: [
    { id: 'patient', area: 'app', kind: 'screen', name: 'Patient page', explain: { concept: 'Staff see who the patient is.' }, evidence: at('PatientPage', 10, '<h1>Patient</h1>') },
    { id: 'notes', area: 'app', kind: 'screen', name: 'Notes', evidence: at('PatientNotes', 5, '<h2>Notes</h2>') },
    { id: 'leads', area: 'app', kind: 'screen', name: 'Leads', branch: 'Goes back to the lists', evidence: at('PatientSidebar', 6, '<a href="/leads">Leads</a>') },
  ],
  edges: [
    { id: 'patient-notes', from: 'patient', to: 'notes', label: 'scrolls down', evidence: at('PatientPage', 14, '<PatientNotes />') },
    { id: 'patient-leads', from: 'patient', to: 'leads', label: 'clicks Leads', branch: 'Goes back to the lists', evidence: at('PatientSidebar', 6, 'href="/leads"') },
  ],
};

export function load(json: unknown = FLOW): CodeMap {
  const parsed = parseMap(json);
  if (!parsed.ok) throw new Error(parsed.problems.join('\n'));
  return parsed.map;
}
/** The flow, changed by `edit`. */
export function variant(edit: (m: any) => void): CodeMap {
  const m = structuredClone(FLOW);
  edit(m);
  return load(m);
}

const copies: string[] = [];
export function copyApp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'illuminate-care-'));
  copies.push(dir);
  cpSync(APP, dir, { recursive: true });
  return dir;
}
export const cleanup = () => { for (const d of copies.splice(0)) rmSync(d, { recursive: true, force: true }); };
