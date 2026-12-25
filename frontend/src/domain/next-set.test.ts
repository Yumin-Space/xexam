// Made-up banks and questions only. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BankSummary, Mode, Progress, Question, RecordSummary } from '../types/api.ts';
import { sheetKey, type Choice } from './choice.ts';
import { nextSet, scoreSay, type NextSources } from './next-set.ts';

const q = (id: string, bank: number, sheet: string): Question => ({ id, bank, sheet, kind: 'single' }) as unknown as Question;
const many = (n: number, bank: number, sheet: string): Question[] => Array.from({ length: n }, (_, i) => q(`${bank}-${sheet}-${i}`, bank, sheet));
const summary = (id: number, sheets: Record<string, number>): BankSummary =>
  ({ id, name: `Demo ${id}`, sheets: Object.entries(sheets).map(([name, usable]) => ({ name, usable })) }) as unknown as BankSummary;
const progress = (questions: Record<string, { attempts: number; wrong: number; streak: number }>): Progress => ({ masterStreak: 2, questions }) as unknown as Progress;

const A = many(20, 1, 'A');
const B = many(20, 1, 'B');
const other = many(20, 2, 'A');
const src = (over: Partial<NextSources> = {}): NextSources => ({
  questions: [...A, ...B, ...other], banks: [summary(1, { A: 20, B: 20 }), summary(2, { A: 20 })], records: null, progress: null, ...over,
});
const done = (qs: Question[], mode: Mode = 'all', exam = false): { qs: Question[]; mode: Mode; exam: boolean } => ({ qs, mode, exam });
const seen = (qs: Question[], wrong = 0): Progress => progress(Object.fromEntries(qs.map((x) => [x.id, { attempts: 1, wrong, streak: 0 }])));

/** Answers the questions of a set, so many of them wrong, on top of what was there */
const answered = (p: Progress | null, qs: readonly Question[], wrong = 0): Progress =>
  progress({ ...(p as unknown as { questions: Record<string, { attempts: number; wrong: number; streak: number }> } | null)?.questions, ...Object.fromEntries(qs.map((x, i) => [x.id, { attempts: 1, wrong: i < wrong ? 1 : 0, streak: i < wrong ? 0 : 1 }])) });

test('five sets in a row keep both sheets and the size, though one sheet was done before', () => {
  const warm = many(22, 1, 'Warm'), mixed = many(29, 1, 'Mixed');
  const all = { questions: [...warm, ...mixed], banks: [summary(1, { Warm: 22, Mixed: 29 })] };
  const choice: Choice = { sheets: [sheetKey(1, 'Warm'), sheetKey(1, 'Mixed')], n: 15, weak: false };
  let p = answered(null, warm);
  let last = { ...done(mixed.slice(0, 15)), choice };
  p = answered(p, last.qs);
  const from: Array<Set<string>> = [];
  for (let i = 0; i < 5; i++) {
    const n = nextSet(last, src({ ...all, progress: p }))!;
    assert.equal(n.qs.length, 15);
    assert.equal(n.fresh, i === 0 ? 14 : 0);
    assert.ok(!n.qs.slice().some((x) => last.qs.includes(x)), 'none of those just asked while there are others');
    assert.deepEqual(n.choice, choice);
    from.push(new Set(n.qs.map((x) => x.sheet)));
    last = { ...done(n.qs), choice: n.choice };
    p = answered(p, n.qs);
  }
  assert.ok(from.every((s) => s.has('Warm')), 'the sheet that was done before is still asked');
});

test('a notebook over two banks: the round after 10 of the first bank asks the other bank too', () => {
  const left = many(14, 1, 'A'), right = many(4, 2, 'A');
  const p = answered(answered(null, left, 14), right, 4);
  const s = src({ questions: [...left, ...right], banks: [summary(1, { A: 14 }), summary(2, { A: 4 })], progress: p });
  const choice: Choice = { sheets: [sheetKey(1, 'A'), sheetKey(2, 'A')], n: 10, weak: true };
  const n = nextSet({ ...done(left.slice(0, 10), 'weak'), choice }, s)!;
  assert.deepEqual([n.qs.length, n.mode, n.qs.filter((x) => x.bank === 2).length], [10, 'weak', 4]);
  // earlier questions of that round again: the notebook goes on after them
  const again = nextSet({ ...done(left.slice(0, 2), 'retry'), choice }, s)!;
  assert.deepEqual([again.qs.length, again.mode], [10, 'weak']);
});

test('20 of 22: the next set has 20 again, first the two that were left out', () => {
  const s = many(22, 1, 'A');
  const choice: Choice = { sheets: [sheetKey(1, 'A')], n: 20, weak: false };
  const n = nextSet({ ...done(s.slice(0, 20)), choice }, src({ questions: s, banks: [summary(1, { A: 22 })], progress: answered(null, s.slice(0, 20)) }))!;
  assert.deepEqual([n.qs.length, n.fresh, new Set(n.qs).size], [20, 2, 20]);
  assert.ok(s.slice(20).every((x) => n.qs.includes(x)));
});

test('as many questions again from the same bank, none of the ones just asked', () => {
  const qs = [...A.slice(0, 4), ...B.slice(0, 4)];
  const n = nextSet(done(qs), src())!;
  assert.equal(n.qs.length, 8);
  assert.equal(n.mode, 'all');
  assert.equal(n.fresh, 8);
  assert.ok(n.qs.every((x) => x.bank === 1 && !qs.includes(x)));
  assert.equal(new Set(n.qs.map((x) => x.id)).size, 8);
});

test('questions never answered come first, then the others fill it up', () => {
  const n = nextSet(done(A.slice(0, 10)), src({ banks: [summary(1, { A: 20 })], questions: A, progress: seen(A.slice(0, 17)) }))!;
  assert.equal(n.qs.length, 10);
  assert.equal(n.fresh, 3);
  assert.ok(A.slice(17).every((x) => n.qs.includes(x)));
});

test('nothing else to ask: no set; a few left: filled up with those just asked', () => {
  const one = { banks: [summary(1, { A: 20 })], questions: A };
  assert.equal(nextSet(done(A), src(one)), null);
  assert.equal(nextSet(done(A.slice(0, 18)), src(one))!.qs.length, 18);
  // its bank was deleted
  assert.equal(nextSet(done(A.slice(0, 5)), src({ banks: [summary(2, { A: 20 })] })), null);
});

test('an exam has one bank; a practice may mix them', () => {
  const qs = [...A.slice(0, 3), ...other.slice(0, 3)];
  assert.equal(nextSet(done(qs, 'all', true), src()), null);
  assert.equal(nextSet(done(qs), src())!.qs.length, 6);
  assert.equal(nextSet(done(A.slice(0, 3), 'all', true), src())!.qs.length, 3);
});

test('after a notebook round: the notebook again', () => {
  const n = nextSet(done(A.slice(0, 5), 'weak'), src({ progress: seen(A.slice(0, 8), 1) }))!;
  assert.equal(n.qs.length, 5);
  assert.deepEqual([n.mode, n.fresh, A.slice(5, 8).every((x) => n.qs.includes(x))], ['weak', 0, true]);
  assert.equal(nextSet(done(A.slice(0, 5), 'weak'), src({ progress: seen(A.slice(0, 5), 1) })), null);
});

test('after the wrong answers of a result: the choice of the round before, in its size, never another bank', () => {
  const record = { banks: [{ id: 1, name: 'Demo 1', deleted: false }], sheets: ['A', 'B'], total: 12, mode: 'all' } as unknown as RecordSummary;
  const n = nextSet(done(A.slice(0, 2), 'retry'), src({ records: [record] }))!;
  assert.deepEqual([n.qs.length, n.mode], [12, 'all']);
  assert.equal(nextSet(done(A.slice(0, 2), 'retry'), src()), null);
  // (not known: the newest record that has the bank of these questions)
  const newer = { ...record, banks: [{ id: 2, name: 'Demo 2', deleted: false }], sheets: ['A'], total: 9 };
  const again = nextSet(done(A.slice(0, 2), 'retry'), src({ records: [newer, record] }))!;
  assert.deepEqual([again.qs.length, new Set(again.qs.map((x) => x.bank))], [12, new Set([1])]);
  assert.equal(nextSet(done(A.slice(0, 2), 'retry'), src({ records: [newer] })), null);
});

test('the sentence beside the score', () => {
  const say = (good: number, wrong: number, open: number): string => scoreSay({ pct: Math.round((100 * good) / (good + wrong + open)), good, wrong, open });
  assert.equal(say(8, 0, 0), 'perfect');
  assert.equal(say(8, 2, 0), 'strong');
  assert.equal(say(6, 4, 0), 'half');
  assert.equal(say(5, 4, 1), 'start');
  assert.equal(say(5, 0, 5), 'rest');
  assert.equal(say(0, 0, 5), 'none');
});
