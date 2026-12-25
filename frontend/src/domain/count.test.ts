// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { effectiveCount, wishOf } from './count.ts';
import { MAX_QUIZ } from './grading.ts';

test('a wish of 20 asks 6 in a scope of 6 and 20 again in a scope of 300', () => {
  assert.equal(effectiveCount(20, 6), 6);
  assert.equal(effectiveCount(20, 300), 20);
  assert.equal(effectiveCount(null, 300), 300);
  assert.equal(effectiveCount(null, 0), 0);
});

test('starting does not read the shown number back as a wish (it would turn 20 into "all")', () => {
  const page = readFileSync(new URL('../pages/study.ts', import.meta.url), 'utf8');
  const start = page.slice(page.indexOf('function start('), page.indexOf('TL-1: the exam time limit: a tick box'));
  assert.ok(start.length > 100);
  assert.doesNotMatch(start, /readCount/);
});

test('typed: empty, 0, no number, or the whole scope and more mean all of them', () => {
  assert.equal(wishOf('5', 6), 5);
  for (const raw of ['6', '7', '', '0', '-3', 'x']) assert.equal(wishOf(raw, 6), null, raw);
});

test('no quiz is longer than the server takes', () => {
  assert.equal(effectiveCount(null, MAX_QUIZ + 5), MAX_QUIZ);
  assert.equal(effectiveCount(MAX_QUIZ + 1, MAX_QUIZ + 5), MAX_QUIZ);
  assert.equal(wishOf(String(MAX_QUIZ), MAX_QUIZ + 5), null);
});
