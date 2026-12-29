// What can be attached to a message, and when a paste is a picture (attach.tsx).
import { describe, expect, it } from 'vitest';
import { meansFiles, sorted } from '../src/attach';

const file = (type: string, size = 1000) => ({ type, size });
describe('attaching', () => {
  it('takes pictures, and says why about the rest', () => {
    const [png, pdf, huge] = [file('image/png'), file('application/pdf'), file('image/jpeg', 11_000_000)];
    expect(sorted([png])).toEqual({ good: [png], problem: null });
    expect(sorted([png, pdf])).toMatchObject({ good: [png], problem: expect.stringContaining('Only pictures') });
    expect(sorted([huge])).toMatchObject({ good: [], problem: expect.stringContaining('10 MB') });
  });
  it('tells a pasted picture from text that brings one along', () => {
    expect(meansFiles('', ['image.png'])).toBe(true);
    expect(meansFiles('logo.png', ['logo.png'])).toBe(true);
    expect(meansFiles('a.png\nb.png', ['a.png', 'b.png'])).toBe(true);
    expect(meansFiles('Name\tPrice', ['image.png'])).toBe(false);
  });
});
