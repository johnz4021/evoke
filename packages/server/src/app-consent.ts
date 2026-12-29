// Whether illuminate may run a project's app to picture its screens: asked once for each project, on the page. Kept in
// illuminate's own folder on this machine and not in the project, so a project can't come with the answer filled in.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runsDir } from './app-run';

const file = () => path.join(runsDir(), 'allowed.json');
const all = (): Record<string, boolean> => {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) as Record<string, boolean>;
  } catch {
    return {};
  }
};

/** Their answer for this project, or null when they haven't been asked. */
export const mayRun = (root: string): boolean | null => {
  const said = all()[fs.realpathSync(root)];
  return typeof said === 'boolean' ? said : null;
};

export function rememberMayRun(root: string, allowed: boolean): void {
  fs.mkdirSync(runsDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file(), JSON.stringify({ ...all(), [fs.realpathSync(root)]: allowed }, null, 2), { mode: 0o600 });
}
