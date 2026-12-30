// Drawings of an app's screens: only drawings get through, and words that aren't the app's are named.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readDrawing, readLook, repoFont, wordsNotIn } from '../src/index';

const texts = (html: string) => readDrawing(html).texts;
const problems = (html: string) => readDrawing(html).problems;

describe('reading a drawing', () => {
  it('finds its words, which of them are samples, and the files it shows', () => {
    const r = readDrawing('<div><h1>What&rsquo;s your name?</h1><p data-sample>Hi <b>Ada</b></p><input placeholder="Your name"><img src="repo:assets/mote.png" alt=""></div>');
    expect(r.problems).toEqual([]);
    expect(r.texts).toEqual([
      { text: 'What’s your name?', sample: false }, { text: 'Hi', sample: true }, { text: 'Ada', sample: true }, { text: 'Your name', sample: false },
    ]);
    expect(r.files).toEqual(['assets/mote.png']);
  });

  it('lets nothing through that could run, load from elsewhere, or lead away', () => {
    for (const bad of [
      '<script>1</script>', '<iframe src="repo:a.html"></iframe>', '<img src="https://example.com/x.png">', '<img src="repo:a.png" onerror="x()">',
      '<a href="https://example.com">Go</a>', '<div style="background:url(//example.com/x)">a</div>', '<link rel="stylesheet">', '<form action="/x"></form>',
      '<!--><script>1</script>-->', '<!-- a --!><script>1</script>-->', '<svg><use href="https://example.com/#a"/></svg>',
    ]) expect(problems(bad), bad).not.toEqual([]);
    expect(problems('<!-- the header --><button>Go</button>')).toEqual([]);
  });

  it('holds a stylesheet to the same', () => {
    expect(readLook('@font-face{font-family:F;src:url("repo:fonts/F.ttf")} .a{color:red}')).toEqual({ files: ['fonts/F.ttf'], problems: [] });
    expect(readLook(`.a{--bed:url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'><path d='M4 4h8' transform='rotate(3)'/></svg>")}`).problems).toEqual([]);
    for (const bad of ['@import "x.css";', '.a{background:url(https://example.com/a)}', '.a{}</style><script>1</script>', '.a{}</STYLE ><img>']) expect(readLook(bad).problems, bad).not.toEqual([]);
  });
});

describe('checking its words', () => {
  const swift = 'Text("What\\u2019s your name?")\nButton("Continue") { }\nText("We’ll text you a " + "code to sign in.")';
  it('finds them however the language writes them', () => {
    expect(wordsNotIn(texts('<h1>What’s your name?</h1><button>Continue</button><p>We’ll text you a code to sign in.</p>'), [swift])).toEqual([]);
  });
  it('names the ones that aren\'t there, but not samples or signs', () => {
    expect(wordsNotIn(texts('<button>Continue to payment</button><i>→</i><p data-sample>Ada</p><p>Cont</p>'), [swift])).toEqual(['Continue to payment', 'Cont']);
  });
});

describe('fonts', () => {
  let root = '';
  beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'evoke-font-')); mkdirSync(join(root, 'fonts')); });
  afterEach(() => rmSync(root, { recursive: true, force: true }));
  it('come from inside the repo, and only fonts', () => {
    writeFileSync(join(root, 'fonts/F.ttf'), 'f');
    writeFileSync(join(root, 'fonts/a.js'), 'f');
    expect(repoFont(root, 'fonts/F.ttf')).toMatchObject({ ok: true, type: 'font/ttf' });
    for (const bad of ['fonts/a.js', '../F.ttf', 'fonts/none.ttf', '.env']) expect(repoFont(root, bad).ok, bad).toBe(false);
  });
});
