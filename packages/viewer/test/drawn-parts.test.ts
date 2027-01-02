// Finding what a reply names on a drawing (drawn-parts.ts), with stand-ins for the few things of a page it looks at.
import { describe, expect, it } from 'vitest';
import { findPart } from '../src/drawn-parts';

const element = (tagName: string, textContent: string, more: object = {}) => ({
  tagName, textContent, getAttribute: () => null, closest: () => null, getBoundingClientRect: () => ({ x: 10, y: 20, width: 100, height: 30 }), ...more,
});
const page = (...all: object[]) => ({ body: { querySelectorAll: () => all, querySelector: () => null, getBoundingClientRect: () => ({ x: 0, y: 5 }) } }) as unknown as Document;

describe('something a reply names on a drawing', () => {
  it('is found by its words, also beside a list, whose items have a number for a value', () => {
    const doc = page(element('LI', 'Hand-Built Mugs, 120 minutes', { value: 0 }), element('H3', 'Hand-Built Mugs'), element('PROGRESS', '', { value: 0.4 }));
    expect(findPart(doc, 'Hand-Built Mugs')).toEqual({ x: 10, y: 15, w: 100, h: 30 });
    expect(findPart(doc, 'Nothing like it')).toBeNull();
  });
  it('can be what a field holds or asks for', () => {
    const doc = page(element('INPUT', '', { value: '', placeholder: 'Ada Park' }), element('INPUT', '', { value: '555 0100' }));
    expect(findPart(doc, 'Ada Park')).not.toBeNull();
    expect(findPart(doc, '555 0100')).not.toBeNull();
  });
  it('is the shape the drawing named, not the picture that shape is in', () => {
    const svg = element('svg', '', { getBoundingClientRect: () => ({ x: 0, y: 5, width: 500, height: 300 }) });
    const doc = page(svg, element('rect', '', { getAttribute: (n: string) => (n === 'data-part' ? 'second ledge' : null), closest: (s: string) => (s === '.ill-bar' ? null : svg) }));
    expect(findPart(doc, 'second ledge')).toEqual({ x: 10, y: 15, w: 100, h: 30 });
  });
});
