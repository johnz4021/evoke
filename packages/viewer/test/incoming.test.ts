// Bring them in asks a question like any other, naming where the changes were proposed.
import { describe, expect, it } from 'vitest';
import { bringInQuestion } from '../src/bring-in';

const change = (mapId: string, title: string) => ({ id: `${mapId}:a`, mapId, title, answerId: 'a', question: 'q', note: 'n', boxes: [], at: '' });

describe('bringing in changes from related maps', () => {
  it('names the map they were proposed on, or says related maps when there are several', () => {
    expect(bringInQuestion([change('j', 'What the person goes through')])).toBe('Bring in the change proposed on "What the person goes through"');
    expect(bringInQuestion([change('j', 'Journey'), change('j', 'Journey')])).toBe('Bring in the changes proposed on "Journey"');
    expect(bringInQuestion([change('j', 'Journey'), change('k', 'Billing')])).toBe('Bring in the changes proposed on the related maps');
  });
});
