// Pictures of the running app's screens: one is shown only if it is a picture illuminate took itself, saved under
// `.illuminate/screens/` with a record of what was on it, and both still match. Also which of the project's own pictures
// may be shown (in drawings). No model calls, and nothing is written here: pictures are taken by the server.
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { z } from 'zod';
import { isSafeRelativePath, type MapNode } from './format';
import { isSecretPath } from './repo';

export const SCREENS_DIR = '.illuminate/screens';
export const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.svg': 'image/svg+xml',
};
export const MAX_IMAGE_BYTES = 5_000_000;
const CAPTURE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Something visible on a captured screen: its text and where it is, in CSS pixels of the capture. */
export const CapturedElement = z.object({ tag: z.string(), text: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number() });
/** The record saved beside a capture's image. `sha256` is of the image file. */
export const Capture = z.object({
  id: z.string().regex(CAPTURE_ID),
  /**
   * A screen of the app itself, run privately with sample data (`path`: the address in the app; `dir`: the app's folder
   * in the repo). The other two are from earlier versions.
   */
  source: z.union([z.object({ kind: z.literal('app'), path: z.string(), dir: z.string() }), z.object({ kind: z.literal('page'), url: z.string() }), z.object({ kind: z.literal('file'), file: z.string() })]),
  title: z.string(),
  width: z.number().positive(),
  height: z.number().positive(),
  sha256: z.string(),
  takenAt: z.string(),
  elements: z.array(CapturedElement),
});
export type Capture = z.output<typeof Capture>;
export type CapturedElement = z.output<typeof CapturedElement>;

/** `from`: the address in the app it is a picture of. */
export type ScreenShow = { kind: 'capture'; capture: string; title: string; width: number; height: number; from: string };
export type ScreenCheck = { status: 'confirmed' | 'unconfirmed'; reasons: string[]; show: ScreenShow | null };

export const capturePaths = (root: string, id: string) => ({
  record: path.join(root, SCREENS_DIR, `${id}.json`),
  image: path.join(root, SCREENS_DIR, `${id}.png`),
});

/** A saved capture whose image is still the one that was taken, or why it can't be used. */
export function readCapture(root: string, id: string): { ok: true; capture: Capture } | { ok: false; reason: string } {
  if (!CAPTURE_ID.test(id)) return { ok: false, reason: `"${id}" is not a capture id` };
  const p = capturePaths(root, id);
  let capture: Capture;
  try {
    const parsed = Capture.safeParse(JSON.parse(fs.readFileSync(p.record, 'utf8')));
    if (!parsed.success || parsed.data.id !== id) return { ok: false, reason: `the record of capture ${id} can't be read` };
    capture = parsed.data;
  } catch {
    return { ok: false, reason: `there is no capture ${id}` };
  }
  let image: Buffer;
  try {
    image = fs.readFileSync(p.image);
  } catch {
    return { ok: false, reason: `the image of capture ${id} is missing` };
  }
  if (crypto.createHash('sha256').update(image).digest('hex') !== capture.sha256) return { ok: false, reason: `the image of capture ${id} isn't the one illuminate took` };
  return { ok: true, capture };
}

/** An image file inside the repo that may be shown, as its real path, or why not. */
export function repoImage(root: string, rel: string): { ok: true; path: string; type: string } | { ok: false; reason: string } {
  if (!isSafeRelativePath(rel)) return { ok: false, reason: `${rel} is outside the repo` };
  if (isSecretPath(rel)) return { ok: false, reason: 'secret files are never shown' };
  const type = IMAGE_TYPES[path.extname(rel).toLowerCase()];
  if (!type) return { ok: false, reason: `${rel} is not an image file` };
  const realRoot = fs.realpathSync(root);
  let real: string;
  try {
    real = fs.realpathSync(path.join(realRoot, rel));
  } catch {
    return { ok: false, reason: `${rel} doesn't exist` };
  }
  if (!real.startsWith(realRoot + path.sep)) return { ok: false, reason: `${rel} is outside the repo` };
  const stat = fs.statSync(real);
  if (!stat.isFile()) return { ok: false, reason: `${rel} is not a file` };
  if (stat.size > MAX_IMAGE_BYTES) return { ok: false, reason: `${rel} is too large to show` };
  return { ok: true, path: real, type };
}

export function checkScreen(n: MapNode, root: string): ScreenCheck | null {
  if (!n.screen) return null;
  const got = readCapture(root, n.screen.capture);
  if (!got.ok) return { status: 'unconfirmed', reasons: [got.reason], show: null };
  const c = got.capture;
  const from = c.source.kind === 'page' ? c.source.url : c.source.kind === 'app' ? c.source.path : c.source.file;
  return { status: 'confirmed', reasons: [], show: { kind: 'capture', capture: c.id, title: c.title, width: c.width, height: c.height, from } };
}
