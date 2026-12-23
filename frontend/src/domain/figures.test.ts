// v3.7 pictures of questions and explanations: which pictures a side shows in a language, their address, and the arithmetic of the
// full-screen viewer. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Figure, Question } from '../types/api.ts';
import { containWidth, figuresOf, figureUrl, maxWidth, noteTotals, opened, openWidth, settle, zoomAt } from './figures.ts';

const fig = (at: Figure['at'], lang: Figure['lang'], hash: string): Figure => ({ at, lang, hash, w: 1080, h: 1350 });
const text = (explanation: string) => ({ explanation, mnemonic: '', note: '' });
const question = (figures: Figure[] | undefined, explain: Record<string, unknown> = {}): Question =>
  ({ lang: 'en', explanation: '', mnemonic: '', note: '', explain, figures }) as unknown as Question;
const hashes = (list: Figure[]): string => list.map((f) => f.hash).join(' ');

test('a question without pictures shows none, on either side', () => {
  for (const q of [question(undefined), question([])]) {
    assert.deepEqual(figuresOf(q, 'stem', 'en'), []);
    assert.deepEqual(figuresOf(q, 'explain', 'en'), []);
  }
});

test('the wanted language first, all its pictures in the order of the file, never the other side', () => {
  const q = question([fig('stem', 'en', 's-en'), fig('stem', 'zh', 's-zh1'), fig('stem', 'zh', 's-zh2'), fig('explain', 'zh', 'x-zh')]);
  assert.equal(hashes(figuresOf(q, 'stem', 'zh')), 's-zh1 s-zh2');
  assert.equal(hashes(figuresOf(q, 'stem', 'en')), 's-en');
  assert.equal(hashes(figuresOf(q, 'explain', 'zh')), 'x-zh');
  assert.equal(hashes(figuresOf(question([fig('explain', 'zh', 'x')]), 'stem', 'zh')), '', 'an explanation picture is never a question picture');
});

test('question side: without the wanted language English, then Chinese, then Japanese', () => {
  assert.equal(hashes(figuresOf(question([fig('stem', 'en', 'en'), fig('stem', 'zh', 'zh')]), 'stem', 'ja')), 'en');
  assert.equal(hashes(figuresOf(question([fig('stem', 'zh', 'zh'), fig('stem', 'ja', 'ja')]), 'stem', 'en')), 'zh');
  assert.equal(hashes(figuresOf(question([fig('stem', 'ja', 'ja')]), 'stem', 'en')), 'ja');
});

test('explanation side: the language of the text that is really shown comes next, then Chinese, Japanese, English', () => {
  const all = [fig('explain', 'en', 'en'), fig('explain', 'zh', 'zh')];
  // Japanese is wanted, its text is missing and the English one is shown: the English picture belongs to it
  assert.equal(hashes(figuresOf(question(all, { en: text('why') }), 'explain', 'ja')), 'en');
  assert.equal(hashes(figuresOf(question(all, { en: text('why'), zh: text('因为') }), 'explain', 'ja')), 'zh');
  // The Japanese text exists, only its picture is missing
  assert.equal(hashes(figuresOf(question(all, { ja: text('理由') }), 'explain', 'ja')), 'zh');
  // A picture without any explanation text
  assert.equal(hashes(figuresOf(question([fig('explain', 'en', 'en')]), 'explain', 'zh')), 'en');
});

test('import preview: the totals count the notes that are not listed too', () => {
  const notes = (n: number, code: string) => Array.from({ length: n }, () => ({ cell: 'A2', code }));
  assert.deepEqual(noteTotals([{}]), { refused: 0, look: 0, more: 0 });
  assert.deepEqual(noteTotals([{ figureNotes: [...notes(2, 'format'), ...notes(1, 'small')] }, { figureNotes: notes(3, 'cropped') }]), { refused: 2, look: 4, more: 0 });
  // 45 refused and 18 to look at: the list ends inside the refused ones
  assert.deepEqual(noteTotals([{ figureNotes: notes(30, 'format'), figureNotesMore: 33, figureNotesRefused: 45 }]), { refused: 45, look: 18, more: 33 });
  assert.deepEqual(noteTotals([{ figureNotes: notes(30, 'small'), figureNotesMore: 970, figureNotesRefused: 0 }]), { refused: 0, look: 1000, more: 970 });
});

test('the address holds the bank and the hash', () => {
  assert.equal(figureUrl(7, '0123456789abcdef0123456789abcdef'), '/api/figure?bank=7&hash=0123456789abcdef0123456789abcdef');
});

// ---- the viewer ----
const pic = { w: 1080, h: 1350 };
const phone = { w: 390, h: 844 };
const sideways = { w: 844, h: 390 };
const near = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test('opening size: the whole picture, but at least as wide as the screen or 480 px, never larger than the file', () => {
  near(openWidth(pic, phone), 390);
  near(containWidth(pic, sideways), 312);
  near(openWidth(pic, sideways), 480);
  near(openWidth({ w: 60, h: 60 }, phone), 60);
  assert.deepEqual(opened(pic, phone), { x: 0, y: (844 - 487.5) / 2, width: 390 });
  assert.deepEqual(opened(pic, sideways), { x: 182, y: 0, width: 480 }, 'higher than the screen: starts at its top');
});

test('a moved or enlarged picture stays in view, without a gap at an edge', () => {
  const large = { x: 500, y: -9000, width: 1000 };
  const p = settle(pic, phone, large);
  assert.equal(p.x, 0);
  near(p.y, 844 - 1250);
  assert.equal(settle(pic, phone, { x: 0, y: 0, width: 1 }).width, containWidth(pic, phone));
  assert.equal(settle(pic, phone, { x: 0, y: 0, width: 1e6 }).width, maxWidth(pic, phone));
});

test('zooming keeps the point under the finger', () => {
  const from = opened(pic, phone);
  const to = zoomAt(pic, phone, from, 975, 200, 400);
  near(to.width, 975);
  near((200 - to.x) / to.width, (200 - from.x) / from.width);
  near((400 - to.y) / to.width, (400 - from.y) / from.width);
});
