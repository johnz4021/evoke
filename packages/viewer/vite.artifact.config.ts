// Builds the same page as an artifact (dist-artifact/): no server behind it, so what talks to one is swapped for the
// artifact's database and comments (src/artifact). Everything else is the page as it is.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { buildSync } from 'esbuild';
import { defineConfig, type Plugin } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const swapped: Record<string, string> = { './api': 'src/artifact/api.ts', '../api': 'src/artifact/api.ts', './stop': 'src/artifact/controls.tsx', './ux-menu': 'src/artifact/controls.tsx', './working': 'src/artifact/working.ts' };
const swap: Plugin = {
  name: 'evoke-artifact',
  enforce: 'pre',
  resolveId(id, from) {
    if (id === 'virtual:frame') return '\0frame';
    return from?.startsWith(here('src/')) && !from.startsWith(here('src/artifact/')) && swapped[id] ? here(swapped[id]) : null;
  },
  load(id) {
    if (id !== '\0frame') return null;
    const [out] = buildSync({ entryPoints: [here('src/frame.ts')], bundle: true, minify: true, format: 'iife', target: 'es2022', write: false }).outputFiles;
    return `export default ${JSON.stringify(out!.text)}`;
  },
};

/** The licences of the packages that end up in the page, beside it: the skill carries the built page (scripts/skill.mjs). */
const licences: Plugin = {
  name: 'evoke-licences',
  generateBundle() {
    const found = new Map<string, string>();
    for (const id of this.getModuleIds()) {
      const m = /^\0?(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//.exec(id);
      if (!m || found.has(m[2]!)) continue;
      const file = fs.readdirSync(m[1]!).find((f) => /^(licen[cs]e|copying)/i.test(f));
      if (!file) throw new Error(`${m[2]} is in the page but has no licence file`);
      const { version } = JSON.parse(fs.readFileSync(path.join(m[1]!, 'package.json'), 'utf8')) as { version: string };
      found.set(m[2]!, `${m[2]}@${version}\n\n${fs.readFileSync(path.join(m[1]!, file), 'utf8').trim()}\n`);
    }
    this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_LICENSES', source: `Packages in evoke.js, evoke.css and fonts/, with their licences.\n\n${[...found.keys()].sort().map((k) => found.get(k)).join(`\n${'-'.repeat(78)}\n\n`)}` });
  },
};

export default defineConfig({
  root: here('artifact'),
  base: './',
  plugins: [swap, react(), licences],
  resolve: { alias: { '@evoke/core': here('../core/src/page.ts') } },
  build: { outDir: here('dist-artifact'), emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { output: { entryFileNames: 'evoke.js', assetFileNames: (a) => (a.name?.endsWith('.css') ? 'evoke.css' : 'fonts/[name][extname]') } } },
});
