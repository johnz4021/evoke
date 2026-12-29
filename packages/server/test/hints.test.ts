// The head start Claude gets before it looks for a flow's screens: the app's own, not its tests'.
import { cpSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { headStart } from '../src/hints';
import { cleanup, copyCareApp } from './helpers';

afterAll(cleanup);

describe('headStart', () => {
  it('names the components by file and the folders, leaving out tests and fixtures', async () => {
    const root = copyCareApp();
    mkdirSync(join(root, 'test/fixtures/copy'), { recursive: true });
    cpSync(join(root, 'src/ui/PatientPage.tsx'), join(root, 'test/fixtures/copy/Other.tsx'));
    const text = await headStart(root);
    expect(text).toContain('src/ui/PatientPage.tsx: PatientPage');
    expect(text).toContain('src/');
    expect(text).not.toContain('test/fixtures');
    // Functions that draw nothing aren't screens.
    expect(text).not.toContain('sendEmail');
  });
});
