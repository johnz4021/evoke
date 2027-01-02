// A stand-in for Claude that draws things to operate, for the tests of frames that have a script and their preview: in an
// empty project, three frames that share two values.
import type { Agent, AgentRequest } from '../src/agent';
import { DESIGN_REPORT_SCHEMA, DRAWINGS_SCHEMA, FLOW_SCHEMA } from '../src/schemas';

export const DIAL = {
  id: 'dial', name: 'How wide the gap is', about: 'They set the gap.', frame: 'plain', size: { width: 360 },
  html: '<div><h3>Gap</h3><input id="gap" type="range" min="0" max="200" data-part="the gap"><p id="says"></p><button id="more">Ten more</button></div>',
  script: `const gap = document.querySelector('#gap');
gap.addEventListener('input', () => evoke.set({ gap: Number(gap.value) }));
document.querySelector('#more').addEventListener('click', () => { evoke.set({ gap: evoke.values.gap + 10 }); evoke.tell('pressed Ten more'); });
evoke.on((v) => { gap.value = v.gap; document.querySelector('#says').textContent = v.gap + ' px'; });`,
};
export const COURSE = {
  id: 'course', name: 'The course', about: 'What the gap makes of it.', frame: 'plain', size: { width: 520, height: 260 },
  html: '<svg id="s" viewBox="0 0 488 228" width="488" height="228"></svg>',
  script: `const s = document.querySelector('#s');
const el = (n, a) => { const e = document.createElementNS('http://www.w3.org/2000/svg', n); for (const k in a) e.setAttribute(k, a[k]); return e; };
let drag = null;
evoke.on((v) => {
  if (!drag) s.replaceChildren(el('rect', { id: 'left', x: 0, y: 150, width: 140, height: 40, fill: 'var(--c1)', 'data-part': 'first ledge' }), el('rect', { id: 'right', y: 150, width: 140, height: 40, fill: 'var(--c2)', 'data-part': 'second ledge', style: 'cursor:ew-resize' }));
  s.querySelector('#right').setAttribute('x', 140 + v.gap);
});
s.addEventListener('pointerdown', (e) => { if (e.target.id === 'right') { drag = { x: e.clientX, gap: evoke.values.gap }; s.setPointerCapture(e.pointerId); } });
s.addEventListener('pointermove', (e) => { if (drag) evoke.set('gap', Math.max(0, Math.round(drag.gap + e.clientX - drag.x))); });
s.addEventListener('pointerup', () => { drag = null; });`,
};
export const NOTE = { id: 'note', name: 'What it is for', about: 'A still one.', frame: 'plain', size: { width: 300 }, html: '<div><h3>Can they make the jump?</h3><p>Up to 120 px they can.</p></div>' };
export const BOARD = {
  name: 'First jump',
  flow: {
    look: { frame: 'plain', css: '' }, values: { gap: 80, levels: [{ gap: 80 }, { gap: 100 }] },
    screens: [NOTE, DIAL, COURSE], arrows: [{ from: 'note', to: 'dial', label: '' }, { from: 'dial', to: 'course', label: 'sets it' }],
  },
};

export function boardAgent(o: { asked?: AgentRequest[]; turn?: (req: AgentRequest) => Promise<unknown> } = {}): Agent {
  return async (req) => {
    o.asked?.push(req);
    const out = (output: unknown) => ({ output, sessionId: 'board', cost: 0 });
    if (req.schema === FLOW_SCHEMA) return out({ title: 'A first jump', screens: [], arrows: [] });
    if (req.schema === DRAWINGS_SCHEMA) return out({ screens: [] });
    if (req.schema !== DESIGN_REPORT_SCHEMA) throw new Error('Not scripted');
    if (o.turn) return out(await o.turn(req));
    if (req.prompt.includes('Your version')) return out({ concept: 'Noted.' });
    const got = await req.draw?.([BOARD]);
    return out({ concept: got?.problems.length ? got.problems.join('\n') : 'Drag the [second ledge](box:course "second ledge") to where the jump feels right.' });
  };
}
