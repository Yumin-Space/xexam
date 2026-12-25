import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verdictScroll } from './quiz-scroll.ts';

test('the verdict is above the bar already: the page does not move', () => {
  assert.equal(verdictScroll({ top: 500, bottom: 532, marked: 300, bar: 600, topH: 44 }), 0);
});

test('393 x 752: the verdict goes above the bar, with the answer line under it', () => {
  const by = verdictScroll({ top: 707, bottom: 739, marked: 380, bar: 695, topH: 91 });
  assert.equal(by, 739 + 12 - 695 + 80);
});

test('the marked option stays on screen when the answer line would push it away', () => {
  assert.equal(verdictScroll({ top: 600, bottom: 632, marked: 160, bar: 600, topH: 44 }), 108);
});

test('360 x 640: seeing the verdict wins over the marked option', () => {
  const by = verdictScroll({ top: 791, bottom: 823, marked: 240, bar: 583, topH: 44 });
  assert.equal(by, 252);
  assert.ok(823 - by <= 583);
});

test('the verdict never goes under the top row, however low the window is', () => {
  const by = verdictScroll({ top: 200, bottom: 232, marked: 100, bar: 60, topH: 40 });
  assert.equal(200 - by, 48);
});
