// A reply names what it is about in the flow as links, `[words](box:<id>)`, or something on one of its screens
// (`[words](box:<id> "<its text>")`): they show as chips in the text that outline it while pointed at, and show it when
// clicked. So the reply points at the screens at the moment it is read.
import { createContext, useContext, type ReactNode } from 'react';

/** What a reply's links can do: whether a screen is there, showing it, and outlining it. Without this, links are plain text. */
export const FlowRefs = createContext<{ known: (id: string) => boolean; show: (id: string, part: string | null) => void; point: (at: { id: string; part: string | null } | null) => void } | null>(null);

export function FlowRef({ id, part = null, children }: { id: string; part?: string | null; children: ReactNode }) {
  const refs = useContext(FlowRefs);
  if (!refs?.known(id)) return <span>{children}</span>;
  const on = () => refs.point({ id, part });
  const off = () => refs.point(null);
  return (
    <button type="button" className="flow-ref" title="Show it" onMouseEnter={on} onMouseLeave={off} onFocus={on} onBlur={off} onClick={() => { off(); refs.show(id, part); }}>
      {children}
    </button>
  );
}
