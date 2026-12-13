// A reply names what it is about on the map as links, `[words](box:<id>)` (a box, arrow or gap): they show as chips in the
// text that light that part of the map while pointed at, and show it (select it and move the camera to it) when
// clicked. So the reply points at the map at the moment it is read, instead of drawing beside it and hoping they look.
// What the reply itself drew is marked new, so its chip says "this was just drawn" rather than "this was already there".
import { createContext, useContext, type ReactNode } from 'react';

/**
 * What a reply's links can do: whether an id is on the map as drawn, showing it, and whether this reply drew it. Without
 * it, links are plain text.
 */
export const MapRefs = createContext<{ known: (id: string) => boolean; show: (id: string) => void; drew?: (id: string) => boolean } | null>(null);

/**
 * Marks a part of the map while its chip is pointed at: outlined in the chip's colour and undimmed, so it stands out
 * even among what the reply already lit. A box, an arrow (and its label), or a gap (drawn as an arrow, `a:<id>`).
 */
function light(id: string, on: boolean) {
  const q = (s: string) => CSS.escape(s);
  const els = document.querySelectorAll(
    [`.react-flow__node[data-id="${q(id)}"] .step`, ...['e:', 'a:'].flatMap((p) => [`.react-flow__edge[data-id="${q(p + id)}"]`, `.link-label[data-id="${q(p + id)}"]`])].join(', '),
  );
  for (const el of els) el.classList.toggle('named', on);
}

export function MapRef({ id, children }: { id: string; children: ReactNode }) {
  const refs = useContext(MapRefs);
  if (!refs?.known(id)) return <span>{children}</span>;
  const drew = refs.drew?.(id) ?? false;
  return (
    <button
      type="button"
      className={drew ? 'map-ref new' : 'map-ref'}
      title={drew ? 'Drawn for this reply. Show it on the map' : 'Show it on the map'}
      onMouseEnter={() => light(id, true)}
      onMouseLeave={() => light(id, false)}
      onFocus={() => light(id, true)}
      onBlur={() => light(id, false)}
      onClick={() => { light(id, false); refs.show(id); }}
    >
      {children}
      {drew && <span className="map-ref-new">new</span>}
    </button>
  );
}
