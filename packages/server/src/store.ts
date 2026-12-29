// Flows on disk, in the target project: `.illuminate/maps/<id>.json`. Each file is the flow as the code has it (a map made
// of screens, core's format.ts) with the conversation on its page and the versions people made of it. Maps of the code
// that the original illuminate saved in the same folder are left alone, and never listed or opened.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseMap, removeFromMap, slugify, type CodeMap } from '@illuminate/core';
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
  /** It is a flow, not a map of the code from the original illuminate. */
  ux?: true;
};
/** The person's own versions of the flow, and what was said and done on its page. */
export type SavedUx = { yours: FlowVersion[]; edits: UxEdit[] };
export type StoredMap = { meta: MapMeta; map: CodeMap; ux?: SavedUx };

const ID = /^[a-z0-9-]{1,80}$/;

export function createStore(root: string) {
  const base = path.join(root, '.illuminate');
  const dir = path.join(base, 'maps');
  // This tool used to be called codemap and kept its folder at `.codemap/`. Move it over once, so saved work carries on.
  const legacy = path.join(root, '.codemap');
  if (!fs.existsSync(base) && fs.existsSync(path.join(legacy, 'maps'))) fs.renameSync(legacy, base);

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
      return { meta: raw.meta, map: parsed.map, ux: { yours, edits: list(raw.ux?.edits) } };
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
