// Pictures the person attaches to what they say: a sketch or another app's screen to go by, a logo to put on a screen.
// They are kept in the project (`.evoke/images/`), so the agent can open them and a drawing can show them like any other
// picture in the repo. What a picture is for is in the person's words, and the agent's to work out.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { repoImage } from '@evoke/core';

export const IMAGES_DIR = '.evoke/images';
/** A picture they attached: where it is, from the repo's root, and what the file was called. */
export type Attached = { file: string; name: string };

/** What kind of picture these bytes are, going by the bytes: a file's name can say anything. */
export function pictureKind(b: Buffer): 'png' | 'jpg' | 'gif' | 'webp' | 'svg' | null {
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (/^GIF8[79]a/.test(b.toString('latin1', 0, 6))) return 'gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  // After what may come before it: the XML line, comments and a doctype.
  if (/^\uFEFF?\s*(?:<\?xml[^>]*>\s*|<!--[\s\S]*?-->\s*|<!DOCTYPE svg[^>]*>\s*)*<svg[\s>]/i.test(b.toString('utf8', 0, 4000))) return 'svg';
  return null;
}

/** Keeps a picture, once however often it is attached. Null when it isn't one. */
export function keepImage(root: string, bytes: Buffer): string | null {
  const kind = pictureKind(bytes);
  if (!kind) return null;
  const file = `${IMAGES_DIR}/${crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16)}.${kind}`;
  fs.mkdirSync(path.join(root, IMAGES_DIR), { recursive: true });
  fs.writeFileSync(path.join(root, file), bytes);
  return file;
}

/** The pictures a message says it comes with; null when one of them isn't there. */
export function attachedTo(root: string, raw: unknown): Attached[] | null {
  if (!Array.isArray(raw)) return [];
  const out: Attached[] = [];
  for (const x of raw as ({ file?: unknown; name?: unknown } | null)[]) {
    const file = typeof x?.file === 'string' ? x.file : '';
    if (!/^\.evoke\/images\/[a-f0-9]{16}\.(png|jpg|gif|webp|svg)$/.test(file) || !repoImage(root, file).ok) return null;
    const name = typeof x?.name === 'string' ? x.name.replace(/[\p{Cc}`"“”]/gu, '').trim().slice(0, 80) : '';
    if (!out.some((o) => o.file === file)) out.push({ file, name });
  }
  return out;
}

/** What a picture is called when it is pasted: that says nothing about it. */
const NAMELESS = /^(image|blob|clipboard)?(\.\w+)?$/i;
/** The pictures by where they are, for the agent. */
export const imageList = (images: readonly Attached[]): string => images.map((i) => `\`${i.file}\`${NAMELESS.test(i.name) ? '' : ` ("${i.name}")`}`).join(', ');
