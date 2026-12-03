import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canStrike, readStrikes, strikeToggle, withoutQuestion, withStrike, writeStrikes, type Strikes } from './strike.ts';
import type { Question } from '../types/api.ts';

const q = (id: string, kind: Question['kind']): Question => ({
  kind, tag: '', stem: id, options: kind === 'hotspot' ? [] : [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }, { key: 'C', text: 'c' }],
  items: kind === 'hotspot' ? [{ text: 'x', choices: ['y', 'n'] }] : [], answer: ['A'], translation: '', zh: null, explanation: '', mnemonic: '', note: '',
  id, sheet: 'S', row: 1, bank: 1,
});
const qs = [q('s', 'single'), q('m', 'multi'), q('h', 'hotspot')];

test('withStrike adds and removes a key, keeps keys sorted and drops an empty question', () => {
  let s = withStrike({}, 's', 'C', true);
  s = withStrike(s, 's', 'A', true);
  assert.deepEqual(s, { s: ['A', 'C'] });
  s = withStrike(s, 's', 'A', false);
  assert.deepEqual(s, { s: ['C'] });
  s = withStrike(s, 's', 'C', false);
  assert.deepEqual(s, {});
});

test('withStrike never mutates its input', () => {
  const s: Strikes = { s: ['B'] };
  withStrike(s, 's', 'A', true);
  withStrike(s, 's', 'B', false);
  assert.deepEqual(s, { s: ['B'] });
});

test('withoutQuestion removes only that question and never mutates its input', () => {
  const s: Strikes = { s: ['B'], m: ['A'] };
  assert.deepEqual(withoutQuestion(s, 's'), { m: ['A'] });
  assert.deepEqual(s, { s: ['B'], m: ['A'] });
});

test('strikeToggle on a picked key asks to unpick it (single and multi)', () => {
  assert.deepEqual(strikeToggle({}, 's', ['B'], 'B'), { on: true, unpick: true });
  assert.deepEqual(strikeToggle({}, 'm', ['A', 'C'], 'C'), { on: true, unpick: true });
});

test('strikeToggle on an unpicked key never touches the answer', () => {
  assert.deepEqual(strikeToggle({}, 's', ['A'], 'B'), { on: true, unpick: false });
  assert.deepEqual(strikeToggle({}, 's', undefined, 'B'), { on: true, unpick: false });
});

test('strikeToggle on a struck key restores it without unpick', () => {
  assert.deepEqual(strikeToggle({ s: ['B'] }, 's', ['B'], 'B'), { on: false, unpick: false });
});

test('canStrike is false for hotspot only', () => {
  assert.equal(canStrike({ kind: 'single' }), true);
  assert.equal(canStrike({ kind: 'multi' }), true);
  assert.equal(canStrike({ kind: 'hotspot' }), false);
});

test('readStrikes drops unknown questions, unknown keys, hotspot questions, checked questions and picked keys', () => {
  const raw = { s: ['A', 'B', 'Z'], m: ['A', 'B'], h: ['A'], gone: ['A'] };
  const r = readStrikes(raw, qs, { s: ['A'] }, new Set(['m']));
  assert.deepEqual(r, { s: ['B'] });
});

test('readStrikes on a single question keeps only keys that exist in its options', () => {
  assert.deepEqual(readStrikes({ s: ['C', 'A', 'C', 'D'] }, qs, {}, new Set()), { s: ['A', 'C'] });
});

test('readStrikes never throws on junk (null, array, number, nested objects, non-string keys)', () => {
  for (const raw of [null, undefined, [], 5, 'x', { s: 5 }, { s: { A: 1 } }, { s: [1, null, {}, ['A']] }, { __proto__: { s: ['A'] } }]) {
    assert.deepEqual(readStrikes(raw, qs, {}, new Set()), {});
  }
});

test('writeStrikes omits checked questions and returns undefined when nothing is struck', () => {
  assert.deepEqual(writeStrikes({ s: ['B'], m: ['A'] }, new Set(['m'])), { s: ['B'] });
  assert.equal(writeStrikes({ m: ['A'] }, new Set(['m'])), undefined);
  assert.equal(writeStrikes({}, new Set()), undefined);
});
