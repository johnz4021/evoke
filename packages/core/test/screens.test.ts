// Pictures of the running app: shown only when illuminate took them itself. And which of the project's own pictures a
// drawing may use.
import { createHash } from 'node:crypto';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { check } from '../src/check';
import { capturePaths, readCapture, repoImage, type Capture } from '../src/screens';
import { APP, cleanup, copyApp, variant } from './care';

afterAll(cleanup);
const PNG = Buffer.from('not really a png, but the checker only hashes it');
const save = (root: string, over: Partial<Capture> = {}) => {
  const record: Capture = {
    id: 'scr-test1', source: { kind: 'app', path: '/patients/1', dir: '' }, title: 'Patients', width: 1000, height: 500,
    sha256: createHash('sha256').update(PNG).digest('hex'), takenAt: '2026-11-12T00:00:00.000Z', elements: [{ tag: 'button', text: 'Mark as converted', x: 500, y: 100, w: 100, h: 50 }], ...over,
  };
  const p = capturePaths(root, record.id);
  mkdirSync(dirname(p.image), { recursive: true });
  writeFileSync(p.image, PNG);
  writeFileSync(p.record, JSON.stringify(record));
};
const picture = (root: string, capture = 'scr-test1') => check(variant((m) => { m.nodes[0].screen = { kind: 'capture', capture }; }), root);

describe('a picture of the running app', () => {
  it('is shown with where it was taken, and isn\'t counted as something the code backs', () => {
    const root = copyApp();
    save(root);
    const r = picture(root);
    expect(r.screens).toEqual({ patient: { status: 'confirmed', reasons: [], show: { kind: 'capture', capture: 'scr-test1', title: 'Patients', width: 1000, height: 500, from: '/patients/1' } } });
    expect(r.summary).toEqual({ claims: 5, confirmed: 5, unconfirmed: 0 });
  });

  it('is left out when illuminate took none like it, its image was swapped, or its record isn\'t its own', () => {
    const root = copyApp();
    expect(picture(root).screens.patient).toMatchObject({ status: 'unconfirmed', show: null, reasons: ['there is no capture scr-test1'] });
    save(root);
    writeFileSync(capturePaths(root, 'scr-test1').image, 'another picture');
    expect(picture(root).screens.patient).toMatchObject({ show: null, reasons: [expect.stringContaining('isn\'t the one illuminate took')] });
    save(root);
    writeFileSync(capturePaths(root, 'scr-test1').record, JSON.stringify({ id: 'scr-other' }));
    expect(picture(root).screens.patient!.show).toBeNull();
    expect(readCapture(root, '../../package')).toMatchObject({ ok: false });
  });
});

describe('the project\'s own pictures', () => {
  it('are its image files, and never a secret, anything outside it, or another kind of file', () => {
    const root = copyApp();
    writeFileSync(join(root, 'src/logo.svg'), '<svg/>');
    symlinkSync(join(APP, '..'), join(root, 'out'));
    expect(repoImage(root, 'src/logo.svg')).toMatchObject({ ok: true, type: 'image/svg+xml' });
    for (const f of ['.env', '../logo.svg', 'src/ui/PatientPage.tsx', 'src/none.png', 'out/logo.png']) expect(repoImage(root, f).ok).toBe(false);
  });
});
