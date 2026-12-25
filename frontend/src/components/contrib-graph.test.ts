// Home's graph of the system look on a page that is drawn again while somebody reads it. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { RecordSummary } from '../types/api.ts';
import { type FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });
installFakeDom();
/** The browser tells a new box its width, in the first frame */
let measure = (): void => {};
Object.assign(globalThis, {
  matchMedia: () => ({ matches: false }), getComputedStyle: () => ({ paddingLeft: '12px', paddingRight: '12px' }),
  ResizeObserver: class { constructor(fn: () => void) { measure = fn; } observe(): void {} disconnect(): void {} },
});
const { contribGraph } = await import('./contrib-graph.ts');
const { noteServerNow } = await import('../state/server-clock.ts');
const { pickDay, pickedDay } = await import('../state/picked-day.ts');

/** Friday, 25 December 2026, 9 o'clock */
const NOW = new Date(2026, 11, 25, 9);
const rec = (at: string, total: number): RecordSummary => ({ at, total, answered: null, correct: total } as RecordSummary);
const RECS = [rec('2026-12-25 08:00', 7), rec('2026-12-04 21:00', 31), rec('2026-11-27 21:00', 42)];

/** Home is drawn (again): the old graph loses the focus when it is taken away, the new one gets it back before its first frame */
function draw(recs: readonly RecordSummary[] = RECS): { box: FakeEl; map: FakeEl; key: (k: string) => void; say: () => string } {
  const old = page.getElementById('dash-days');
  const box = contribGraph(recs) as unknown as FakeEl;
  box.clientWidth = 366;
  if (old) fire(old, 'blur');
  page.body.replaceChildren(box);
  const map = box.querySelector('#dash-days')!;
  map.matches = (sel) => sel === ':focus-visible';
  if (old) fire(map, 'focus');
  measure();
  return { box, map, key: (k) => fire(map, 'keydown', { key: k }), say: () => box.querySelector('.cg-say')!.textContent };
}

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: NOW });
  noteServerNow(undefined);
  pickDay(null);
  page.body.replaceChildren();
});
afterEach(() => mock.timers.reset());

test('a redraw in the background: the graph keeps the day the arrow keys have reached, and goes on from there', () => {
  const a = draw(), sum = a.say();
  fire(a.map, 'focus');
  for (let i = 0; i < 3; i++) a.key('ArrowLeft');
  const there = a.say();
  assert.match(there, /31/, 'three weeks back: 4 December');
  const b = draw();
  assert.equal(b.say(), there);
  assert.deepEqual(b.box.querySelectorAll('.on').length, 1);
  b.key('ArrowLeft');
  assert.match(b.say(), /42/, 'one more week back: 27 November');
  // Escape brings the sum back, and a redraw leaves it there
  b.key('Escape');
  assert.equal(b.say(), sum);
  assert.equal(draw().say(), sum);
});

test('another width keeps the day too, as long as the graph reaches back to it', () => {
  const a = draw();
  fire(a.map, 'focus');
  for (let i = 0; i < 3; i++) a.key('ArrowLeft');
  const there = a.say();
  a.box.clientWidth = 200;
  measure();
  assert.equal(a.say(), there);
  a.box.clientWidth = 70;
  measure();
  assert.notEqual(a.say(), there);
  assert.equal(pickedDay(), null);
});

test('the last square is the day of the server, not that of the browser', () => {
  noteServerNow('2026-12-26 04:00', NOW);
  const { box, map, say } = draw([rec('2026-12-26 03:00', 12)]);
  const squares = box.querySelectorAll('.cg-d');
  assert.ok(squares.at(-1)!.classList.contains('cg-l2'));
  fire(map, 'focus');
  assert.equal(pickedDay(), '2026-12-26');
  assert.match(say(), /12/);
});
