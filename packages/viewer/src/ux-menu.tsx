// The title of a design page: the flow they are on, and a menu to the project's other flows and to a new one.
import { useEffect, useRef, useState } from 'react';
import { api, pageUrl } from './api';
import { flowsFrom, type FlowLink } from './ux-state';

export function FlowMenu({ mapId, title }: { mapId: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [flows, setFlows] = useState<FlowLink[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    // Asked each time: another one may have been started meanwhile.
    api.list().then((r) => setFlows(flowsFrom(r)), () => setFlows([]));
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); button.current?.focus(); } };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('keydown', key, true); };
  }, [open]);
  const others = (flows ?? []).filter((f) => f.id !== mapId);
  return (
    <div className="ux-menu" ref={box}>
      <button ref={button} className="ux-menu-title" aria-expanded={open} title="Your flows" onClick={() => setOpen(!open)}><strong className="ux-title">{title}</strong><span aria-hidden="true">▾</span></button>
      {open && (
        <nav className="ux-menu-list" aria-label="Your flows">
          <span className="ux-menu-on" aria-current="page">{title}</span>
          {others.map((f) => <a key={f.id} href={pageUrl(f.id, true)}>{f.title}{f.making && <em className="muted small"> being drawn</em>}</a>)}
          <a className="ux-menu-new" href={pageUrl()}>+ New flow</a>
        </nav>
      )}
    </div>
  );
}
