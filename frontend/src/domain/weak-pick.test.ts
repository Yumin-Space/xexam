// The short round of the wrong-answer notebook. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Progress, QuestionStat } from '../types/api.ts';
import { byMisses, leftOf, outNow, pickWeak, WEAK_ROUND } from './weak-pick.ts';

const st = (wrong: number, streak: number, at?: string): QuestionStat => ({ attempts: wrong + streak, correct: streak, wrong, streak, ...(at ? { at } : {}) });
const progress = (questions: Record<string, QuestionStat>): Progress => ({ version: 1, questions, history: [], masterStreak: 2 });
const ids = (n: number): Array<{ id: string }> => Array.from({ length: n }, (_, i) => ({ id: 'q' + i }));
const names = (qs: ReadonlyArray<{ id: string }>): string[] => qs.map((q) => q.id).sort();

test('what is one right answer away comes first, then what was missed most often', () => {
  const qs = ids(6);
  const p = progress({ q0: st(9, 0), q1: st(1, 1), q2: st(5, 0), q3: st(2, 1), q4: st(7, 0), q5: st(1, 0) });
  assert.deepEqual(names(pickWeak(qs, p, 2)), ['q1', 'q3']);
  assert.deepEqual(names(pickWeak(qs, p, 4)), ['q0', 'q1', 'q3', 'q4']);
});

test('never more than there are, none twice, and the given list stays as it is', () => {
  const qs = ids(4);
  const before = qs.slice();
  assert.deepEqual(names(pickWeak(qs, null)), names(qs));
  assert.deepEqual(qs, before);
  assert.equal(new Set(pickWeak(ids(40), null).map((q) => q.id)).size, WEAK_ROUND);
  assert.deepEqual(pickWeak(ids(3), null, 0), []);
});

test('equals are drawn at random and asked in random order', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 40; i++) seen.add(pickWeak(ids(30), null, 3).map((q) => q.id).join());
  assert.ok(seen.size > 5);
});

test('how many right answers are missing', () => {
  assert.equal(leftOf(st(3, 0), 2), 2);
  assert.equal(leftOf(st(3, 1), 2), 1);
  assert.equal(leftOf(undefined, 2), 2);
  assert.equal(leftOf(st(3, 5), 2), 1);
});

test('the notebook: missed most often first, then the newest answer, else the order of the bank', () => {
  const p = progress({ q0: st(1, 0, '2026-12-01 10:00'), q1: st(3, 0), q2: st(1, 0, '2026-12-09 10:00'), q3: st(1, 0) });
  assert.deepEqual(byMisses(ids(4), p).map((q) => q.id), ['q1', 'q2', 'q0', 'q3']);
  assert.deepEqual(byMisses(ids(3), null).map((q) => q.id), ['q0', 'q1', 'q2']);
});

test('what a set has taken out of the notebook: only the answer that was still missing counts', () => {
  const p = progress({ q0: st(1, 2), q1: st(1, 1), q2: st(0, 2), q3: st(4, 3), q4: st(2, 0) });
  const set = ids(6).map((q) => ({ q, correct: q.id !== 'q4' }));
  assert.equal(outNow(set, p), 1); // q1 has one to go, q2 was never wrong, q3 had left before, q4 is wrong again, q5 is unknown
  assert.equal(outNow(set.map((r) => ({ ...r, correct: false })), p), 0);
  assert.equal(outNow(set, null), 0);
});
