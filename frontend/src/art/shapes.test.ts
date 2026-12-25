// v3.9: the shapes of the drawings (shapes.ts): arcs, smooth lines, points of light, the coasts on a globe.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arcD, coastsD, dashD, landsD, onEllipse, outside, smoothD, sparkD, type XY } from './shapes.ts';

const nums = (d: string): number[] => (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
/** The points a path goes through (without the control points of its curves) */
const through = (d: string): Array<[number, number]> =>
  [...d.matchAll(/([MLCQ])([^MLCQZ]*)/g)].map((m) => { const v = nums(m[2]!); return [v[v.length - 2]!, v[v.length - 1]!]; });
const from0 = ([x, y]: XY): number => Math.hypot(x, y);
const count = (d: string, c: string): number => d.split(c).length - 1;

test('arcD, onEllipse: they begin and end where they are told to and stay on the ellipse', () => {
  const p = through(arcD(0, 0, 100, 50, 0, 90));
  assert.deepEqual([p[0], p[p.length - 1]], [[100, 0], [0, 50]]);
  assert.match(arcD(0, 0, 10, 10, 0, 90, 'L'), /^L/);
  for (const q of through(arcD(0, 0, 100, 100, 10, 350))) assert.ok(Math.abs(from0(q) - 100) < 0.02);
  assert.deepEqual(onEllipse(1, 2, 10, 5, 180), [-9, 2]);
});

test('smoothD: through every point, closed on demand, or as the next piece of a path', () => {
  const pts = [[0, 0], [10, 5], [20, 0]] as const;
  assert.deepEqual(through(smoothD(pts)), pts.map((q) => [...q]));
  assert.deepEqual(through(smoothD(pts, true)), [...pts.map((q) => [...q]), [0, 0]]);
  assert.match(smoothD(pts, true), / Z$/);
  assert.match(smoothD(pts, false, 'L'), /^L0 0 C/);
});

test('outside: the middle is in, one step past each end is out; a turned ellipse turns its long side', () => {
  const free = outside(50, 40, 20, 10);
  assert.deepEqual([free(50, 40), free(69.9, 40), free(70.1, 40), free(50, 49.9), free(50, 50.1)], [false, false, true, false, true]);
  const up = outside(0, 0, 20, 10, 90);
  assert.deepEqual([up(0, 19.9), up(19.9, 0)], [false, true]);
  const slant = outside(0, 0, 20, 5, -45);
  assert.deepEqual([slant(12, -12), slant(12, 12)], [false, true], '-45 degrees: the long side points to the upper right');
});

test('dashD: every dash a line of its own, and a gap where the ring closes', () => {
  const d = dashD(63, 41, 5, 3);
  assert.equal(count(d, 'M'), 45);
  assert.equal(count(dashD(10, 10, 90, 90), 'M'), 2);
  const p = through(d), first = p[0]!, last = p[p.length - 1]!;
  assert.ok(Math.hypot(first[0] - last[0], first[1] - last[1]) > 2);
});

test('sparkD: four tips straight up, right, down and left, all as long as asked for', () => {
  const v = nums(sparkD(10, 20, 6));
  assert.deepEqual([v.slice(0, 2), v.slice(4, 6), v.slice(8, 10), v.slice(12, 14), v.slice(16, 18)], [[10, 14], [16, 20], [10, 26], [4, 20], [10, 14]]);
  assert.match(sparkD(10, 20, 6), / Z$/);
});

test('landsD: closed coasts on the globe, none past its edge, only those of the side one looks at', () => {
  const here = landsD(100);
  assert.ok(here.length >= 5, 'Africa, Europe, Greenland and both Americas are seen from over the Atlantic');
  for (const d of here) {
    assert.match(d, /^M.* Z$/);
    for (const q of through(d)) assert.ok(from0(q) <= 100.02, `${q}`);
  }
  assert.ok(landsD(100, 180, 0).length < here.length, 'over the Pacific there is less land');
  const big = landsD(200);
  here.forEach((d, i) => through(d).forEach(([x, y], k) => {
    const [X, Y] = through(big[i]!)[k]!;
    assert.ok(Math.abs(X - 2 * x) < 0.03 && Math.abs(Y - 2 * y) < 0.03);
  }));
});

test('coastsD: a coast ends at the edge of the globe or closes; no line runs beside the edge', () => {
  for (const r of [7, 19, 30, 34]) for (const fine of [false, true]) {
    const rim = 2, { land, line } = coastsD(r, -28, 16, rim, fine);
    assert.ok(count(land, 'M') >= 4 && count(land, 'M') === count(land, 'Z'), 'every land is a closed surface');
    for (const q of through(land)) assert.ok(from0(q) <= r + 0.02, `past the edge: ${q}`);
    for (const piece of line.split(/(?=M)/)) {
      const p = through(piece), closed = /Z\s*$/.test(piece), inner = closed ? p : p.slice(1, -1);
      if (!closed) for (const q of [p[0]!, p[p.length - 1]!]) assert.ok(Math.abs(from0(q) - r) < 0.02, `an end in the middle of the sea: ${q}`);
      for (const q of inner) assert.ok(from0(q) <= r - rim + 0.02, `beside the edge: ${q}`);
    }
  }
});

test('coastsD: twice the globe, twice the coasts; from every side a drawing without a hole', () => {
  const one = nums(coastsD(30, -28, 16, 2, true).line), two = nums(coastsD(60, -28, 16, 4, true).line);
  assert.equal(one.length, two.length);
  one.forEach((v, i) => assert.ok(Math.abs(two[i]! - 2 * v) < 0.03));
  for (let lon = -180; lon < 180; lon += 24) for (const lat of [-80, -35, 0, 35, 80]) {
    const { land, line } = coastsD(30, lon, lat);
    assert.doesNotMatch(land + line, /NaN|Infinity|undefined|e-/, `${lon} ${lat}`);
    for (const q of through(land)) assert.ok(from0(q) <= 30.02, `${lon} ${lat}: ${q}`);
  }
});
