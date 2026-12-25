// v3.9: the opening notes of an empty AI chat (domain/chat-starters.ts). Run with `node --experimental-strip-types --test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecordSummary } from '../types/api.ts';
import { LATELY, practiceNow, starterIds } from './chat-starters.ts';

let id = 0;
const rec = (correct: number, total: number, ...banks: Array<[number, string, boolean?]>): RecordSummary => ({
  id: ++id, at: '2026-12-25 08:00', banks: banks.map(([bid, name, deleted]) => ({ id: bid, name, deleted: deleted === true })), sheets: [],
  mode: 'all', total, correct, percent: total ? Math.round((100 * correct) / total) : 0, seconds: 60, answered: total, detail: true,
});

test('the bank of the newest record, and how it went lately', () => {
  assert.deepEqual(practiceNow([rec(3, 4, [1, 'General knowledge']), rec(4, 10, [2, 'Kitchen basics']), rec(5, 6, [1, 'General knowledge'])]),
    { bank: 'General knowledge', pct: 80 });
});

test('only the newest records of the bank count', () => {
  const now = Array.from({ length: LATELY }, () => rec(9, 10, [1, 'A']));
  assert.equal(practiceNow([...now, rec(0, 100, [1, 'A'])])?.pct, 90);
});

test('a deleted bank is not spoken of: the next one is', () => {
  assert.equal(practiceNow([rec(1, 1, [1, 'Gone', true]), rec(1, 2, [2, 'Here'])])?.bank, 'Here');
  assert.equal(practiceNow([rec(1, 1, [1, 'Gone', true])]), null);
});

test('a round over several banks says nothing about one of them', () => {
  const mixed = rec(2, 10, [1, 'General knowledge'], [2, 'Kitchen basics']);
  assert.deepEqual(practiceNow([mixed, rec(7, 7, [1, 'General knowledge'])]), { bank: 'General knowledge', pct: 100 });
  assert.equal(practiceNow([mixed]), null);
});

test('questions that were not checked do not count, and a round without an answer is left out', () => {
  const open = (correct: number, answered: number | null): RecordSummary => ({ ...rec(correct, 20, [1, 'A']), answered });
  assert.equal(practiceNow([open(5, 5)])?.pct, 100);
  assert.equal(practiceNow([open(0, 0), open(4, 5)])?.pct, 80);
  assert.equal(practiceNow([open(0, 0)]), null);
  assert.equal(practiceNow([open(10, null)])?.pct, 50, 'a record from before v0.5 knows only the total');
});

test('nothing read yet, no record, or an empty one: no practice to speak of', () => {
  for (const r of [null, [], [rec(0, 0, [1, 'A'])]]) assert.equal(practiceNow(r), null);
});

test('three notes; the first one is for somebody new or for somebody who practises', () => {
  assert.deepEqual(starterIds(null), ['firstWeek', 'similar', 'mnemonic']);
  assert.deepEqual(starterIds({ bank: 'A', pct: 50 }), ['plan', 'similar', 'mnemonic']);
});
