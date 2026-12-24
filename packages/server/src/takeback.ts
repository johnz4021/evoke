// Undo for what the agent changed. The agent edits files itself and doesn't say which, so before it starts illuminate
// remembers how the project stood: the commit, and the contents of the files that already differed from it (git has
// the rest). Afterwards, of the files written, it keeps what each held before. Taking back puts exactly those files
// back, and refuses if any of them was changed again since: that would lose the later work. Kept in memory only, and
// secret files are never read (`treeState` leaves them out).
import { execFileSync } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { isSecretPath } from '@illuminate/core';
import { headCommit, treeState, writtenBetween, type TreeState } from './git';

const MAX = 5_000_000;
const sha = (b: Buffer | null) => (b ? crypto.createHash('sha256').update(b).digest('hex') : 'gone');
const read = (file: string): Buffer | null => {
  try {
    return fs.readFileSync(file);
  } catch {
    return null;
  }
};

/** How the project stood. `different`: what the files that differed from the commit held (null: deleted, false: too big to keep). */
export type Stood = { tree: TreeState; commit: string; different: ReadonlyMap<string, Buffer | null | false> };
/** A file that was written: what it held before (null: it wasn't there; false: not known), and what it held after. */
export type Written = { file: string; before: Buffer | null | false; after: string };

/** Null outside a git repo, or before its first commit: then there is no undo. */
export function rememberTree(root: string): Stood | null {
  const tree = treeState(root, isSecretPath);
  const commit = headCommit(root);
  if (!tree || !commit) return null;
  const different = new Map<string, Buffer | null | false>();
  for (const [f, state] of tree) {
    const size = Number(state.split(':')[0]);
    different.set(f, state === 'gone' ? null : size > MAX ? false : read(path.join(root, f)));
  }
  return { tree, commit, different };
}

/** What a file held then. */
export function heldThen(root: string, then: Stood, file: string): Buffer | null | false {
  const had = then.different.get(file);
  if (had !== undefined) return had;
  try {
    return execFileSync('git', ['cat-file', '--filters', `${then.commit}:./${file}`], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: MAX * 4 });
  } catch {
    return null; // not in the commit: it is new
  }
}

/** The files written since, each with what it held before. */
export function writtenSince(root: string, then: Stood): Written[] {
  const now = treeState(root, isSecretPath);
  if (!now) return [];
  return writtenBetween(then.tree, now).map((file) => ({ file, before: heldThen(root, then, file), after: sha(read(path.join(root, file))) }));
}

/** Puts the files back as they were, all or none. */
export function takeBack(root: string, written: readonly Written[]): { ok: true } | { ok: false; problems: string[] } {
  const problems = written.flatMap((w) =>
    w.before === false ? [`${w.file} was too big to keep a copy of`] : sha(read(path.join(root, w.file))) !== w.after ? [`${w.file} was changed again since`] : []);
  if (problems.length) return { ok: false, problems };
  for (const w of written) {
    const abs = path.join(root, w.file);
    if (w.before) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, w.before);
    } else fs.rmSync(abs, { force: true });
  }
  return { ok: true };
}
