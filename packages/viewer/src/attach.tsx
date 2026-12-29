// Pictures to go with what they say: pasted, dropped anywhere on the page, or picked. They stay here until the message
// is sent, so one taken off again was never saved anywhere. The chat and the box on the canvas share them: both send to
// the same conversation. Here is what shows; use-attach.tsx holds them and sends them.
import { useRef } from 'react';
import type { Attached } from './types';

const KINDS = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];
/** As the server has it (MAX_IMAGE_BYTES). */
const MOST_BYTES = 10_000_000;
export type Picture = { id: number; name: string; /** To show it here. */ url: string; bytes: Blob };
export type Attach = {
  pictures: readonly Picture[];
  add: (files: Iterable<File>) => void;
  drop: (id: number) => void;
  /** Saves them, sends what they go with, and lets go of them once that has arrived. */
  sendWith: <T>(send: (images: Attached[]) => Promise<T>) => Promise<T>;
  /** Files are being dragged over the page. */
  over: boolean;
};

/** Which of these can be attached, and what to say about the others. */
export function sorted<T extends { type: string; size: number }>(files: Iterable<T>): { good: T[]; problem: string | null } {
  const all = [...files];
  const good = all.filter((f) => KINDS.includes(f.type) && f.size <= MOST_BYTES);
  const problem = all.some((f) => !KINDS.includes(f.type)) ? 'Only pictures can be attached: PNG, JPG, GIF, WebP or SVG.'
    : good.length < all.length ? `That picture is too large: ${MOST_BYTES / 1e6} MB at most.` : null;
  return { good, problem };
}
/** Text copied from some apps brings a picture of itself along, and is what was meant. A copied file brings only its name. */
export const meansFiles = (text: string, names: readonly string[]) => text.split(/[\r\n]+/).every((l) => !l.trim() || names.includes(l.trim()));
/** What is attached so far, each with a way to take it off. */
export function Pictures({ attach }: { attach: Attach }) {
  if (!attach.pictures.length) return null;
  return (
    <ul className="ux-pictures" aria-label="Attached pictures">
      {attach.pictures.map((p) => (
        <li key={p.id}><img src={p.url} alt={p.name} title={p.name} /><button type="button" aria-label={`Take off ${p.name}`} title="Take it off" onClick={() => attach.drop(p.id)}>×</button></li>
      ))}
    </ul>
  );
}

export function AttachButton({ attach }: { attach: Attach }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className="ux-attach" aria-label="Attach a picture" title="Attach a picture. You can also paste one, or drop it anywhere on the page." onClick={() => input.current?.click()}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="3" width="14" height="12" rx="2.5" /><circle cx="6.3" cy="7.2" r="1.3" /><path d="m2.6 13.4 3.9-3.6 2.6 2.3 2.7-2.9 3.9 3.8" /></svg>
      </button>
      <input ref={input} type="file" accept={KINDS.join(',')} multiple hidden onChange={(e) => { attach.add([...(e.target.files ?? [])]); e.target.value = ''; }} />
    </>
  );
}

export const DropHere = ({ attach }: { attach: Attach }) => (attach.over ? <div className="ux-drop"><p>Drop it to add it to your message</p></div> : null);
