// The pictures waiting to go with a message on this page (attach.tsx), how they get here, and sending them.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, imageUrl } from './api';
import { meansFiles, sorted, type Attach, type Picture } from './attach';
import type { Attached } from './types';

const read = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new Error(`“${f.name}” couldn’t be read.`));
  r.readAsDataURL(f);
});

let last = 0;
/** `on`: something can be said on this page. */
export function useAttach(on: boolean, onError: (m: string) => void): Attach {
  const [pictures, setPictures] = useState<readonly Picture[]>([]);
  const [over, setOver] = useState(false);
  const add = useCallback((files: Iterable<File>) => {
    const { good, problem } = sorted(files);
    if (problem) onError(problem);
    void Promise.all(good.map(async (f) => ({ id: ++last, name: f.name, url: await read(f), bytes: f })))
      .then((more) => setPictures((was) => [...was, ...more]), (e: Error) => onError(e.message));
  }, [onError]);
  const drop = useCallback((id: number) => setPictures((was) => was.filter((p) => p.id !== id)), []);
  const sendWith = useCallback(async <T,>(send: (images: Attached[]) => Promise<T>) => {
    const images = await Promise.all(pictures.map(async (p) => ({ file: (await api.image(p.bytes)).file, name: p.name })));
    const r = await send(images);
    setPictures((was) => was.filter((p) => !pictures.includes(p)));
    return r;
  }, [pictures]);
  // Anywhere on the page: a picture let go of beside the box would otherwise open in place of the page.
  useEffect(() => {
    if (!on) return;
    const files = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const onOver = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(true); } };
    const onLeave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const onDrop = (e: DragEvent) => { if (files(e)) { e.preventDefault(); setOver(false); add(e.dataTransfer!.files); } };
    const onPaste = (e: ClipboardEvent) => {
      const got = [...(e.clipboardData?.files ?? [])];
      if (got.length && meansFiles(e.clipboardData!.getData('text/plain'), got.map((f) => f.name))) { e.preventDefault(); add(got); }
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('paste', onPaste);
    };
  }, [on, add]);
  return useMemo(() => ({ pictures, add, drop, sendWith, over }), [pictures, add, drop, sendWith, over]);
}

/** The pictures something was said with, each opening whole. */
export function SentPictures({ images }: { images: readonly Attached[] | undefined }) {
  if (!images?.length) return null;
  return (
    <ul className="ux-pictures">
      {images.map((i) => <li key={i.file}><a href={imageUrl(i.file)} target="_blank" rel="noreferrer" title={i.name}><img src={imageUrl(i.file)} alt={i.name || 'The picture you attached'} /></a></li>)}
    </ul>
  );
}
