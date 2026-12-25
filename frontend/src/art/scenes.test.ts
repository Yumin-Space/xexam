// v3.9: what a reader would call a slip of the pen in the pictures (scenes.ts, cosmos.ts, pen.ts): rays across the orbits, stars that touch each
// other or a planet, a way that runs into the moon, a corner in a circle. Numbers only, no pictures: how they look is seen on the page.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installFakeDom, type FakeEl } from '../utils/fake-dom.ts';

installFakeDom();
const { fullMoon, milkyWay, saturn, stars } = await import('./cosmos.ts');
const { pen } = await import('./pen.ts');
const { emptyScene, endScene, heroScene, hourScene, hourWide, scoreScene, waitingScene } = await import('./scenes.ts');
const { outside } = await import('./shapes.ts');

type XY = [number, number];
interface Line { cls: string; d: string }
const paths = (pic: unknown): Line[] => (pic as FakeEl).querySelectorAll('path').map((p) => ({ cls: p.getAttribute('class')!.trim(), d: p.getAttribute('d')! }));
const nums = (d: string): number[] => (d.match(/-?\d*\.?\d+/g) ?? []).map(Number);
/** Every point of a path, control points included */
const points = (d: string): XY[] => [...d.matchAll(/[MLC]([^MLCZh]*)/g)].flatMap((m) => { const v = nums(m[1]!); return v.flatMap((x, i): XY[] => (i % 2 ? [] : [[x, v[i + 1]!]])); });
/** The strokes of a path, each from its own M on */
const strokes = (d: string): string[] => d.split(/(?=M)/).filter(Boolean);
const dots = (pic: unknown): XY[] => paths(pic).filter((p) => p.cls.startsWith('a-dots')).flatMap((p) => points(p.d));
const gapOf = ([a, b]: XY, [x, y]: XY): number => Math.hypot(a - x, b - y);

const ALL: Record<string, SVGSVGElement> = {
  ...Object.fromEntries((['planets', 'galaxy', 'system', 'milkyway'] as const).flatMap((v) => [[`hour ${v}`, hourScene(v)], [`wide ${v}`, hourWide(v)]])),
  low: scoreScene('low'), mid: scoreScene('mid'), top: scoreScene('top'),
  records: emptyScene('records'), wrong: emptyScene('wrong'), forbidden: emptyScene('forbidden'), waiting: waitingScene(), hero: heroScene(), end: endScene(),
};

test('every picture comes out the same each time (it is drawn once and copied) and holds only clean numbers', () => {
  for (const v of ['planets', 'galaxy', 'system', 'milkyway'] as const) {
    assert.deepEqual(paths(hourScene(v)), paths(hourScene(v)));
    assert.deepEqual(paths(hourWide(v)), paths(hourWide(v)));
  }
  for (const [name, pic] of Object.entries(ALL)) for (const { d } of paths(pic)) assert.match(d, /^M[-\d. MLCZh]+$/, name);
});

test('no ray of the sun reaches the first orbit', () => {
  for (const [name, x, y] of [['hour system', 66, 56], ['wide system', 310, 106], ['records', 100, 36]] as const) {
    const all = paths(ALL[name]!), orbits = all.find((p) => p.cls === 'a-fine a-soft')!, rays = all.find((p) => p.cls === 'a-fine')!;
    const orbit = points(orbits.d).map(([a, b]): XY => [a - x, b - y]);
    for (const ray of strokes(rays.d)) {
      const p = points(ray), end: XY = [p[p.length - 1]![0] - x, p[p.length - 1]![1] - y];
      // (the control points of an orbit lie a little outside of it: 2 px of air are more than that)
      const near = Math.min(...orbit.map((q) => gapOf(q, end)));
      assert.ok(near > 2, `${name}: ${near.toFixed(1)} px`);
    }
  }
});

test('stars keep their distance from each other, from the ones with four tips and from what must stay free', () => {
  const tips = [[60, 30, 5], [200, 90, 3]] as const, free = outside(150, 60, 60, 30, -20);
  const p = pen(300, 120, 1);
  stars(p, 300, 120, 400, 5, tips, free, 12);
  const at = dots(p.done());
  assert.ok(at.length > 40, `${at.length}`);
  at.forEach((q, i) => {
    assert.ok(free(...q), `${q}`);
    for (const [x, y, r] of tips) assert.ok(gapOf(q, [x, y]) > r + 11.8);
    for (const o of at.slice(i + 1)) assert.ok(gapOf(q, o) > 11.8);
  });
});

test('the Milky Way begins right of the telescope', () => {
  const p = pen(620, 210, 1);
  milkyWay(p, 620, 206, 2000, 3, [], 176);
  const at = dots(p.done());
  assert.ok(at.length > 400);
  for (const [x] of at) assert.ok(x >= 176);
});

test('the way of the rocket ends before the moon', () => {
  const moon: XY = [148, 28];
  // (the craters lie inside of it: 14 is its radius)
  for (const { d } of paths(ALL.mid!).filter((p) => p.cls === 'a-fine a-soft')) for (const q of points(d)) assert.ok(gapOf(q, moon) < 13 || gapOf(q, moon) > 19, `${q}`);
});

test('the picture at the end of Home stays below the card over it, the locked book has the size of the lock', () => {
  assert.ok(Math.min(...paths(ALL.end!).flatMap((p) => points(p.d)).map(([, y]) => y)) > 7);
  assert.equal((ALL.forbidden! as unknown as FakeEl).getAttribute('viewBox'), '0 0 46 56');
});

test('the shade of a ball lies under its outline', () => {
  for (const ball of [fullMoon, saturn]) {
    const p = pen(120, 60, 1);
    p.at(60, 30, 1, () => ball(p, 20));
    const order = paths(p.done()).map((x) => x.cls), disc = order.indexOf('a-face');
    assert.equal(order[disc + 1], 'a-wash');
    assert.ok(order.indexOf('a-ink', disc) > disc + 1);
  }
});

test('pen: a circle has no corner, a closed curve ends where it began', () => {
  const turn = (a: XY, b: XY, c: XY): number => {
    const v = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
    return Math.abs(Math.atan2(Math.sin(v), Math.cos(v))) * 180 / Math.PI;
  };
  for (let seed = 1; seed < 30; seed++) {
    const p = pen(40, 40, seed);
    p.fine('E20 20 15 15');
    const at = points(paths(p.done())[0]!.d);
    for (let i = 3; i + 1 < at.length; i += 3) assert.ok(turn(at[i - 1]!, at[i]!, at[i + 1]!) < 3, `seed ${seed}, piece ${i / 3}`);
    const q = pen(40, 40, seed);
    q.fine('M10 20 C10 8 30 8 30 20 C30 32 10 32 10 20 Z');
    const loop = points(paths(q.done())[0]!.d);
    assert.deepEqual(loop[loop.length - 1], loop[0]);
  }
});

test('pen: one element for the lines between two filled shapes, and no grey line slips under the ink before it', () => {
  const p = pen(40, 40, 1);
  p.fine('M1 1 L9 1'); p.fine('M1 2 L9 2');
  p.fine('M1 3 L9 3', 'a-soft'); p.fine('M1 4 L9 4', 'a-soft');
  p.fine('M1 5 L9 5'); p.fine('M1 6 L9 6', 'a-soft');
  p.fill('M1 1 L9 9 L1 9 Z', 'a-star'); p.fine('M1 7 L9 7');
  assert.deepEqual(paths(p.done()).map((x) => `${x.cls} ${strokes(x.d).length}`), ['a-fine 2', 'a-fine a-soft 2', 'a-fine 1', 'a-fine a-soft 1', 'a-star 1', 'a-fine 1']);
});

test('pen: reads a number written with an exponent as one number', () => {
  const p = pen(40, 40, 1);
  p.fill('M1e-7 2 L3 -4e-9 L5.5 6 Z', 'a-star');
  assert.equal(paths(p.done())[0]!.d.replace('-0', '0'), 'M0 2L3 0L5.5 6Z');
});
