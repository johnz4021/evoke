// While an agent changes the code, only the boxes whose own code changed are marked (fingerprint.ts), not every box
// pointing into a file it touched.
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { changedBoxes, fingerprints } from '../src/fingerprint';
import { parseMap, type CodeMap } from '../src/format';

const APP = fileURLToPath(new URL('./fixtures/care-app', import.meta.url));
const MAP_JSON = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/care-app.map.json', import.meta.url)), 'utf8'));
const tmp: string[] = [];
afterAll(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });

describe('which boxes a build changed', () => {
  it('marks a box when its own function changes, not the other boxes in the same file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'illuminate-prints-'));
    tmp.push(dir);
    cpSync(APP, dir, { recursive: true });
    const service = join(dir, 'src/patients/service.ts');
    appendFileSync(service, '\nexport function welcome(patientId: string) {\n  return `Welcome ${patientId}`;\n}\n');
    const m = structuredClone(MAP_JSON);
    m.nodes.push({ id: 'w', area: m.nodes[2].area, name: 'Welcome text', symbol: 'src/patients/service.ts#welcome', evidence: [{ file: 'src/patients/service.ts', line: 10, text: 'return `Welcome' }] });
    // A box citing lines outside any function goes by the text around them.
    m.nodes.push({ id: 'imp', area: m.nodes[2].area, name: 'Imports', evidence: [{ file: 'src/patients/service.ts', line: 2, text: "import { bus }" }] });
    const parsed = parseMap(m);
    if (!parsed.ok) throw new Error(parsed.problems.join('; '));
    const map: CodeMap = parsed.map;
    const before = fingerprints(map, dir);
    const inFile = new Set(['s3', 's4', 'w', 'imp']);
    expect(changedBoxes(map, dir, before, inFile)).toEqual([]);

    writeFileSync(service, readFileSync(service, 'utf8').replace('return `Welcome ${patientId}`;', 'return `Welcome back, ${patientId}!`;'));
    expect(changedBoxes(map, dir, before, inFile)).toEqual(['w']);

    writeFileSync(service, readFileSync(service, 'utf8').replace("import { bus } from '../events/bus';", "import { bus } from '../events/bus';\nimport { log } from '../log';"));
    expect(changedBoxes(map, dir, before, inFile).sort()).toEqual(['imp', 'w']);
  });
});
