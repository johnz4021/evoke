// The little git illuminate needs: which commit a map was made from, whether a file has uncommitted changes, and which
// files were written while the agent worked.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { listRepoFiles } from '@illuminate/facts';

const git = (root: string, args: string[]): string | null => {
  try {
    return execFileSync('git', args, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return null;
  }
};

export const headCommit = (root: string): string | null => git(root, ['rev-parse', 'HEAD']) || null;

/** True when git reports the file as modified, added or untracked. False outside a git repo. */
export const hasUncommittedChanges = (root: string, file: string): boolean => !!git(root, ['status', '--porcelain', '--', file]);

/**
 * The files (relative to `root`) that differ from `commit` now: changed since, uncommitted or untracked. Null when git
 * can't say (not a repo, or a commit it doesn't have).
 */
export const changedSince = (root: string, commit: string): Set<string> | null => {
  const diff = git(root, ['diff', '--name-only', '--relative', '-z', commit, '--', '.']);
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (diff === null || untracked === null) return null;
  return new Set([...diff.split('\u0000'), ...untracked.split('\u0000')].filter(Boolean));
};

/**
 * Where the working tree stands: each file that differs from HEAD (changed, new or deleted) with its size and when it
 * was last written, so a later look can tell which files were written in between. Only file names and sizes: nothing
 * is read, and secret files, illuminate's own folder and what editors write on their own are left out. Null outside a git repo, or before its first
 * commit.
 */
export type TreeState = ReadonlyMap<string, string>;

/**
 * Folders that editors and their extensions write into on their own while someone works (chat logs, local history,
 * workspace state), and files the system leaves. A repo that doesn't ignore them would otherwise look as if the agent
 * were writing code whenever the editor saves its chat: SpecStory saved one mid-question, and a plan map became a map
 * of a change that never happened.
 */
const EDITOR_FOLDERS = ['.specstory', '.history', '.lh', '.vscode', '.idea', '.cursor', '.windsurf', '.zed', '.fleet'];
const EDITOR_FILES = ['.DS_Store', 'Thumbs.db', 'desktop.ini'];
/** Written by an editor or the system, not by anyone working on the code. Any folder level counts (a monorepo's packages). */
export const isEditorWritten = (file: string): boolean => {
  const parts = file.split('/');
  const name = parts.pop() ?? '';
  return parts.some((p) => EDITOR_FOLDERS.includes(p)) || EDITOR_FILES.includes(name) || name.startsWith('.aider.')
    || (parts.at(-1) === '.claude' && name === 'settings.local.json'); // Claude Code saves permissions there; skills it writes are work
};

export function treeState(root: string, skip: (file: string) => boolean): TreeState | null {
  const files = changedSince(root, 'HEAD');
  return files && statesOf(root, files, skip);
}

/** More files than this and a folder isn't looked over again and again. */
const MOST_FILES = 5000;
/** The same for a folder git can't speak for (a new project before its first commit): every file in it. Null when there are too many. */
export function folderState(root: string, skip: (file: string) => boolean): TreeState | null {
  const files = listRepoFiles(root);
  return files.length > MOST_FILES ? null : statesOf(root, files, skip);
}

function statesOf(root: string, files: Iterable<string>, skip: (file: string) => boolean): TreeState {
  const out = new Map<string, string>();
  for (const f of files) {
    if (f.startsWith('.illuminate/') || isEditorWritten(f) || skip(f)) continue;
    try {
      const st = fs.statSync(path.join(root, f));
      out.set(f, `${st.size}:${st.mtimeMs}`);
    } catch {
      out.set(f, 'gone');
    }
  }
  return out;
}

/** The files written, made or deleted between two looks at the tree, sorted. */
export function writtenBetween(before: TreeState, after: TreeState): string[] {
  const all = new Set([...before.keys(), ...after.keys()]);
  return [...all].filter((f) => before.get(f) !== after.get(f)).sort();
}
