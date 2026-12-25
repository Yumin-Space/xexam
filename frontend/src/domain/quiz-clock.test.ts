import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SLEEP_MS, lookAt, usedMs, type ClockLook } from './quiz-clock.ts';

const look = (wall: number, steady: number, hidden = false): ClockLook => ({ wall, steady, hidden });
const HOUR = 3_600_000;

test('on screen a second is a second, in every kind of quiz', () => {
  for (const timed of [false, true]) assert.equal(usedMs(look(1000, 50), look(2000, 1050), timed), 1000);
});

test('a practice and an untimed exam stand still while the page is hidden, a timed exam goes on', () => {
  assert.equal(usedMs(look(0, 0, true), look(8 * HOUR, 8 * HOUR), false), 0);
  assert.equal(usedMs(look(0, 0, true), look(600_000, 600_000), true), 600_000);
  // a phone that slept: its steady clock stood still
  assert.equal(usedMs(look(0, 0, true), look(600_000, 3_000), true), 600_000);
});

test('hidden twice (hidden, then pagehide) adds nothing twice', () => {
  const a = look(0, 0), b = look(5_000, 5_000, true), c = look(5_010, 5_010, true), d = look(HOUR, HOUR);
  assert.equal(usedMs(a, b, false) + usedMs(b, c, false) + usedMs(c, d, false), 5_000);
});

test('a computer that slept with the page in front: only a timed exam counts it', () => {
  assert.equal(usedMs(look(0, 0), look(SLEEP_MS + 1, SLEEP_MS + 1), false), 0);
  assert.equal(usedMs(look(0, 0), look(SLEEP_MS + 1, SLEEP_MS + 1), true), SLEEP_MS + 1);
});

test('a changed device clock neither gives time back nor takes it away', () => {
  for (const timed of [false, true]) {
    assert.equal(usedMs(look(10 * HOUR, 1000), look(9 * HOUR, 2000), timed), 1000);
    assert.equal(usedMs(look(10 * HOUR, 1000), look(11 * HOUR, 2000), timed), 1000);
  }
  assert.equal(usedMs(look(10 * HOUR, 0, true), look(9 * HOUR, 60_000), true), 60_000, 'set back while hidden');
});

test('lookAt: a start time a moment after the last look', () => {
  assert.deepEqual(lookAt(look(1000, 50, true), 1200), look(1200, 250, true));
});
