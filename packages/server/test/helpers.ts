// Test helpers: a scripted stand-in for Claude, and throwaway copies of the care-app fixture.
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Agent, AgentRequest, AgentResponse } from '../src/agent';
import { DRAWINGS_SCHEMA, FLOW_SCHEMA } from '../src/schemas';

export const CARE_APP = fileURLToPath(new URL('../../core/test/fixtures/care-app', import.meta.url));
/** A flow over that app, as an agent hands it in. */
const ui = (file: string, line: number, text: string) => [{ file: `src/ui/${file}.tsx`, line, text }];
export const CARE_FLOW = {
  title: 'Looking after a patient',
  screens: [
    { id: 'patient', name: 'Patient page', about: 'Staff see who the patient is.', evidence: ui('PatientPage', 10, '<h1>Patient</h1>') },
    { id: 'notes', name: 'Notes', about: 'They write down what was said.', evidence: ui('PatientNotes', 5, '<h2>Notes</h2>') },
    { id: 'leads', name: 'Leads', about: 'The list they came from.', branch: 'Goes back to the lists', evidence: ui('PatientSidebar', 6, 'Leads') },
  ],
  arrows: [
    { id: 'patient-notes', from: 'patient', to: 'notes', label: 'scrolls down', evidence: ui('PatientPage', 14, '<PatientNotes />') },
    { id: 'patient-leads', from: 'patient', to: 'leads', label: 'clicks Leads', branch: 'Goes back to the lists', evidence: ui('PatientSidebar', 6, 'href="/leads"') },
  ],
};
/** What draws the screens a request asks for, as an agent hands it in. */
export const drawn = (prompt: string) => ({
  look: { frame: 'browser', css: '.p{padding:20px}' },
  screens: [...prompt.matchAll(/^- `([\w-]+)` "/gm)].map((m) => ({ screen: m[1]!, html: `<div class="p"><h1 data-sample>${m[1]}</h1><button data-sample>Add</button></div>`, files: ['src/ui/PatientPage.tsx'] })),
});
export const requestIn = (text: string) => /illuminate request (r\d+)/.exec(text)?.[1] ?? '';
/** Makes the flow through an agent's tools, and draws its screens: nothing is waiting afterwards. What the last call said. */
export async function makeCareFlow(tool: (name: string, args: Record<string, unknown>) => Promise<string>, args: Record<string, unknown> = {}): Promise<string> {
  let said = await tool('illuminate_ux', { what: 'looking after a patient', ...args });
  said = await tool('illuminate_submit', { request_id: requestIn(said), output: CARE_FLOW });
  for (let id = requestIn(said); id; id = requestIn(said)) said = await tool('illuminate_submit', { request_id: id, output: drawn(said) });
  return said;
}

const dirs: string[] = [];
export function copyCareApp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'illuminate-server-'));
  dirs.push(dir);
  cpSync(CARE_APP, dir, { recursive: true });
  return dir;
}
export function cleanup() {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

/** A scripted Claude: it makes the care app's flow, draws what it is asked to, and answers whatever is said. */
export function careAgent(o: { asked?: AgentRequest[]; hold?: Promise<void> } = {}): Agent {
  return async (req: AgentRequest): Promise<AgentResponse> => {
    o.asked?.push(req);
    req.onProgress?.({ kind: 'read', text: 'Reading src/ui/PatientPage.tsx' });
    await o.hold;
    return { output: req.schema === FLOW_SCHEMA ? CARE_FLOW : req.schema === DRAWINGS_SCHEMA ? drawn(req.prompt) : { concept: 'It is where staff start.' }, sessionId: 'care', cost: 0.01 };
  };
}

/** Runs the Claude Code plugin's step script as Claude Code does, with `home` as the home folder. What it prints. */
export function runHook(home: string, event: object): Promise<string> {
  const script = fileURLToPath(new URL('../../../plugin/hooks/step.mjs', import.meta.url));
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [script], { env: { ...process.env, HOME: home, USERPROFILE: home } });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => reject(new Error(String(d))));
    p.on('close', () => resolve(out));
    p.stdin.end(JSON.stringify(event));
  });
}

export async function waitFor<T>(fn: () => Promise<T | null | undefined> | T | null | undefined, ms = 5000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 20));
  }
}
