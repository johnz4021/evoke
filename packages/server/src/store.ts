// Flows on disk, in the target project: `.evoke/flows/<id>.json`. Each file is the flow as the code has it (screens and
// arrows, in the shape of core's format.ts) with the conversation on its page and the versions people made of it.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseMap, removeFromMap, slugify, type CodeMap } from '@evoke/core';
import type { Board } from './board';
import type { FlowVersion, UxEdit } from './ux';

export type MapMeta = {
  id: string;
  question: string;
  createdAt: string;
  updatedAt: string;
  commit: string | null;
  makerSession: string | null;
  explainerSession: string | null;
  cost: number;
  /** What the flow is called, in a few words: its question can be a whole request. */
  title?: string;
  /** It is a flow: files from the time this was part of illuminate can also be maps of code. */
  ux?: true;
};
/** The person's own versions of the flow, and what was said and done on its page. */
export type SavedUx = { yours: FlowVersion[]; edits: UxEdit[]; /** What the frames of the flow as it is share, and where they stand. */ board?: Board };
export type StoredMap = { meta: MapMeta; map: CodeMap; ux?: SavedUx };

const ID = /^[a-z0-9-]{1,80}$/;

/**
 * Flows made while this was still called illuminate are in `.illuminate/`, which the original illuminate uses too. The first
 * time a project is opened they are copied here, with their drawings and pictures. The old files stay where they are: they
 * may be in git, and someone may still have the earlier version.
 */
function bringOver(root: string, dir: string): void {
  const old = path.join(root, '.illuminate');
  if (fs.existsSync(dir) || !fs.existsSync(path.join(old, 'maps'))) return;
  const flows = fs.readdirSync(path.join(old, 'maps')).filter((f) => f.endsWith('.json')).flatMap((f) => {
    try {
      const text = fs.readFileSync(path.join(old, 'maps', f), 'utf8');
      return (JSON.parse(text) as { meta?: MapMeta }).meta?.ux ? [{ f, text }] : [];
    } catch {
      return []; // not a file of ours
    }
  });
  if (!flows.length) return;
  const base = path.dirname(dir);
  // Beside each flow: its drawings, and how to reach its screens in the running app.
  for (const kind of ['drawings', 'plans']) {
    for (const { f } of flows) {
      const from = path.join(old, kind, f);
      if (!fs.existsSync(from)) continue;
      fs.mkdirSync(path.join(base, kind), { recursive: true });
      fs.copyFileSync(from, path.join(base, kind, f));
    }
  }
  const screens = path.join(old, 'screens');
  for (const f of fs.existsSync(screens) ? fs.readdirSync(screens) : []) {
    if (!flows.some(({ text }) => text.includes(f.replace(/\.[a-z]+$/, '')))) continue;
    fs.mkdirSync(path.join(base, 'screens'), { recursive: true });
    fs.copyFileSync(path.join(screens, f), path.join(base, 'screens', f));
  }
  // The flows last, all at once: their folder being there is what says this was done.
  const tmp = `${dir}.tmp`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  for (const { f, text } of flows) fs.writeFileSync(path.join(tmp, f), text);
  fs.renameSync(tmp, dir);
}

export function createStore(root: string) {
  const base = path.join(root, '.evoke');
  const dir = path.join(base, 'flows');
  bringOver(root, dir);

  const ensure = () => {
    fs.mkdirSync(dir, { recursive: true });
    const ignore = path.join(base, '.gitignore');
    // Flows are worth committing; scratch output is not.
    if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, 'fixes/\nws-modules/\n');
  };
  const file = (id: string) => {
    if (!ID.test(id)) throw new Error(`Not a flow's id: ${id}`);
    return path.join(dir, `${id}.json`);
  };

  return {
    dir,
    get(id: string): StoredMap | null {
      let raw: { meta?: MapMeta; map?: CodeMap & Record<'nodes' | 'edges', { id: string; proposed?: unknown; removed?: unknown }[]>; ux?: Partial<SavedUx> };
      let map: CodeMap | undefined;
      try {
        raw = JSON.parse(fs.readFileSync(file(id), 'utf8'));
        map = raw.map;
        // The first version could draw what was only planned on the flow itself; a plan is a version of the flow now.
        const planned = new Set([...raw.map!.nodes, ...raw.map!.edges].filter((x) => x.proposed || x.removed).map((x) => x.id));
        if (planned.size) map = removeFromMap(raw.map!, planned);
      } catch {
        return null;
      }
      const parsed = parseMap(map);
      if (!parsed.ok || !raw.meta?.ux) return null;
      // A hand-edited file loses only what doesn't look right.
      const list = <T extends { id: string }>(x: T[] | undefined): T[] => (Array.isArray(x) ? x.filter((i) => i && typeof i.id === 'string') : []);
      const yours = (Array.isArray(raw.ux?.yours) ? raw.ux.yours : []).filter((v) => typeof v?.name === 'string' && [v.change?.add, v.change?.gone, v.change?.link, v.change?.cut].every(Array.isArray));
      const board = raw.ux?.board;
      return { meta: raw.meta, map: parsed.map, ux: { yours, edits: list(raw.ux?.edits), ...(board && typeof board === 'object' && !Array.isArray(board) ? { board } : {}) } };
    },
    save(stored: StoredMap): void {
      ensure();
      const target = file(stored.meta.id);
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(stored, null, 2)}\n`);
      fs.renameSync(tmp, target);
    },
    list(): MapMeta[] {
      if (!fs.existsSync(dir)) return [];
      return fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.json'))
        .flatMap((f) => {
          try {
            const meta = (JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { meta?: MapMeta }).meta;
            return meta?.ux ? [meta] : [];
          } catch {
            return [];
          }
        })
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    },
    /** A new id for a flow, unique among saved files and ids already handed out. */
    newId(question: string, taken: ReadonlySet<string> = new Set()): string {
      const base = slugify(question);
      for (let i = 1; ; i++) {
        const id = i === 1 ? base : `${base}-${i}`;
        if (!taken.has(id) && !fs.existsSync(file(id))) return id;
      }
    },
  };
}

export type Store = ReturnType<typeof createStore>;
