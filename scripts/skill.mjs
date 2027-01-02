// Puts the built page (packages/viewer/dist-artifact) into the skill, so the skill works from a copy of its folder alone.
// claude.ai wraps the page in a document of its own, so page.html is only what goes inside one.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const from = path.join(root, 'packages/viewer/dist-artifact');
const to = path.join(root, 'skill/evoke/page');
const search = /<meta name="claude:search"[^>]*>/.exec(fs.readFileSync(path.join(from, 'index.html'), 'utf8'))?.[0];
if (!search) throw new Error('The built page has no claude:search description');

fs.rmSync(to, { recursive: true, force: true });
fs.cpSync(from, to, { recursive: true, filter: (f) => path.basename(f) !== 'index.html' });
fs.writeFileSync(path.join(to, 'page.html'), `<title>Evoke</title>\n${search}\n<link rel="stylesheet" href="./evoke.css">\n<div id="root"></div>\n<script type="module" src="./evoke.js"></script>\n`);
console.log(fs.readdirSync(to, { recursive: true }).join('\n'));
