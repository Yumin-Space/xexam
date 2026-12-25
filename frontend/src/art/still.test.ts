// v3.9: the 13 small pictures under the questions (still.ts) stay exactly as the owner approved them. They share their shapes and the pen with
// all other drawings, so any change there may redraw them unnoticed: this test holds their lines, one fingerprint per picture.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { installFakeDom, type FakeEl } from '../utils/fake-dom.ts';

installFakeDom();
const { still } = await import('./still.ts');

/** Atom, molecule, helix, ruler and pencil, compasses, books and globe, set square and hourglass, telescope, Earth, ringed planet, comet, solar
 *  system, galaxy. Only a decision of the owner changes this list */
const APPROVED = [
  '039376cda4e6', '16e75e47a2ea', '5a742b9425a8', 'e1aaeb9165e7', 'a9a061266173', '8f82f767490f', '83d6f0c279e3', 'c7bfa76f41ab',
  'b3985d15aedc', '759028ad6ec8', '0daf8a543504', '74b34f488648', '2bc345093386',
];

const lines = (n: number): string[] => (still(n) as unknown as FakeEl).querySelectorAll('path')
  .map((p) => `${p.getAttribute('class')!.trim()}|${p.getAttribute('d')}|${p.getAttribute('stroke-width') ?? ''}`);
const print = (n: number): string => createHash('sha256').update(lines(n).join('\n')).digest('hex').slice(0, 12);

test('each picture under the questions has exactly the lines the owner approved', () => {
  APPROVED.forEach((want, i) => assert.equal(print(i), want,
    `picture ${i + 1} has changed: draw it with the lines it had (pen.ts, "old"), or ask the owner first`));
});

test('there are 13 of them, all different, and question 14 begins again with the first', () => {
  assert.equal(new Set(APPROVED).size, 13);
  assert.deepEqual([13, 14, 25, 26].map(print), [APPROVED[0], APPROVED[1], APPROVED[12], APPROVED[0]]);
});

test('the pen that draws them is as wide and as grey as it was', () => {
  const css = readFileSync(new URL('./ink.css', import.meta.url), 'utf8');
  /** The last value the style sheet gives to a class of the pen */
  const last = (cls: string, prop: string): string | undefined =>
    [...css.matchAll(new RegExp(`html\\[data-ink\\] ${cls.replace(/\./g, '\\.')} \\{([^}]*)\\}`, 'g'))]
      .flatMap((m) => [...m[1]!.matchAll(new RegExp(`(?:^|[;\\s])${prop}: ([^;]+);`, 'g'))].map((v) => v[1]!)).pop();
  assert.deepEqual(['a-ink', 'a-again', 'a-fine', 'a-soft', 'a-shade', 'a-dark'].map((c) => last(`.a-pic .${c}`, 'stroke-width')), ['1.6', '1.1', '1.2', '1', '.8', '.8']);
  assert.deepEqual([last('.a-pic .a-shade', 'opacity'), last('.a-pic .a-glass', 'opacity'), last('.a-still', 'opacity')], ['.3', '.7', '.45']);
});
