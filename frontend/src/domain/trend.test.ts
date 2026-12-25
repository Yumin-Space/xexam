// The days of the record list and the line of the latest results. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { groupByDay, sayDay, trendLayout } from './trend.ts';

test('the rows of a page by day, in their order', () => {
  const rows = ['2026-12-25 02:46', '2026-12-23 22:51', '2026-12-23 01:06'].map((at) => ({ at }));
  assert.deepEqual(groupByDay(rows).map((g) => [g.day, g.rows.length]), [['2026-12-25', 1], ['2026-12-23', 2]]);
  assert.deepEqual(groupByDay([]), []);
});

test('today, yesterday (also over the new year), this year, another year', () => {
  const now = new Date(2027, 0, 1, 0, 5);
  assert.equal(sayDay('2027-01-01', now), 'today');
  assert.equal(sayDay('2026-12-31', now), 'yesterday');
  assert.equal(sayDay('2026-12-30', now), 'dateYear');
  assert.equal(sayDay('2026-12-23', new Date(2026, 11, 25)), 'date');
});

test('the points stand inside the board, each with room for a finger, side by side', () => {
  for (const w of [230, 292, 342, 700, 1030]) {
    const lay = trendLayout([20, 35, 71, 85, 100, 100, 70, 85, 71, 85, 100, 85], w);
    for (const p of lay.pts) {
      assert.ok(p.width >= 24, `${w}: ${p.width}`);
      assert.ok(p.left >= 0 && p.left + p.width <= w && p.y >= 30 && p.y <= lay.h - 10);
    }
    lay.pts.slice(1).forEach((p, i) => assert.ok(Math.abs(p.left - lay.pts[i]!.left - p.width) < 0.01));
    assert.equal(lay.from + lay.pts.length, 12);
  }
});

test('a narrow board keeps the newest results, a wide one all twelve', () => {
  assert.equal(trendLayout(Array(12).fill(80), 342).pts.length, 12);
  const small = trendLayout(Array(12).fill(80), 240);
  assert.ok(small.pts.length < 12 && small.pts.length >= 7);
  assert.equal(small.from, 12 - small.pts.length);
});

test('better is higher, and the scale goes down as far as the results do', () => {
  const y = (v: number[]): number[] => trendLayout(v, 400).pts.map((p) => p.y);
  const [a, b, c] = y([70, 80, 100]) as [number, number, number];
  assert.ok(a > b && b > c);
  assert.equal(trendLayout([70, 80, 90], 400).good.y, b);
  // a 0 % stands on the ground, not under it
  assert.ok(y([0, 50, 100])[0]! <= 102);
});

test('the number of the newest result keeps off the line and inside the board', () => {
  const at = (v: number[]): { over: boolean; y: number; h: number } => {
    const lay = trendLayout(v, 342);
    return { over: lay.label.y < lay.pts[v.length - 1]!.y, y: lay.label.y, h: lay.h };
  };
  assert.equal(at([90, 100, 70]).over, false);
  assert.equal(at([90, 70, 100]).over, true);
  assert.equal(at([70, 70, 70]).over, true);
  assert.ok(at([100, 100, 0]).y <= at([100, 100, 0]).h - 2);
  assert.ok(at([0, 0, 100]).y >= 20);
});
