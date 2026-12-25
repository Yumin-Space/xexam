import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cardsAround, idleOrder, isFar } from './review-window.ts';

test('idle time draws every card once, starting beside the place being read', () => {
  assert.deepEqual(idleOrder(6, 0), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(idleOrder(7, 4), [4, 5, 3, 6, 2, 1, 0]);
  assert.deepEqual([...idleOrder(300, 150)].sort((a, b) => a - b), Array.from({ length: 300 }, (_, i) => i));
  assert.deepEqual([idleOrder(0, 0), idleOrder(3, 99)], [[], [2, 1, 0]]);
});

const H = Array<number>(100).fill(500);

test('a far jump draws about a screen before the card and two after it', () => {
  assert.deepEqual(cardsAround(H, 50, 20_000, 1000), [48, 49, 50, 51, 52, 53, 54]);
  assert.deepEqual(cardsAround(H, 0, -30_000, 1000), [0, 1, 2, 3, 4]);
  assert.deepEqual(cardsAround(H, 99, 30_000, 1000), [97, 98, 99]);
});

test('a near jump draws every card on the way', () => {
  assert.deepEqual(cardsAround(H, 50, 1900, 1000)[0], 46);
  assert.equal(cardsAround(H, 50, -1900, 1000).at(-1), 56);
  assert.deepEqual([isFar(1900, 1000), isFar(-2100, 1000)], [false, true]);
});
