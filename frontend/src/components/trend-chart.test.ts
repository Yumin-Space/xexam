// The line of the latest results: which result a point is, and the widths its board is drawn at. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { RecordSummary } from '../types/api.ts';
import { type FakeEl, installFakeDom, page } from '../utils/fake-dom.ts';

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });
installFakeDom();
/** The browser tells the board that was drawn last its width */
let measure = (): void => {};
Object.assign(globalThis, {
  matchMedia: () => ({ matches: false }), requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
  ResizeObserver: class { constructor(fn: () => void) { measure = fn; } observe(): void {} disconnect(): void {} },
});
const { trendChart } = await import('./trend-chart.ts');
const { fitBoard } = await import('./chalk-board.ts');
const { noteServerNow } = await import('../state/server-clock.ts');

let id = 0;
const rec = (at: string, percent = 80): RecordSummary =>
  ({ id: ++id, at, banks: [{ id: 1, name: 'Sums', deleted: false }], sheets: [], mode: 'all', total: 10, correct: 8, percent, seconds: 60, answered: 10, detail: true });
/** `rows`: newest first */
function draw(rows: RecordSummary[]): FakeEl {
  const box = trendChart(rows, (r) => `#/records/${r.id}`) as unknown as FakeEl;
  page.body.replaceChildren(box);
  return box;
}
const names = (box: FakeEl): (string | null)[] => box.querySelectorAll('.tr-pt').map((b) => b.getAttribute('aria-label'));

beforeEach(() => {
  mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 25, 9) });
  noteServerNow(undefined);
});
afterEach(() => mock.timers.reset());

test('every point says which result it is: the time where a day has several, the year where it is another one', () => {
  const box = draw([rec('2026-12-25 08:00'), rec('2026-12-25 07:30'), rec('2026-12-24 20:00'), rec('2025-12-25 08:00')]);
  const [old, one, first, second] = names(box);
  assert.match(old!, /2025/);
  assert.doesNotMatch(one!, /2026|20:00/, 'the only one of its day, of this year');
  assert.match(first!, /07:30/);
  assert.match(second!, /08:00/);
  assert.equal(box.querySelector('.tr-day')!.textContent, second!.split(', Sums')[0], 'the words under the line say the same');
});

test('the spoken list names the results that are shown, not those there is no room for', () => {
  const box = draw(Array.from({ length: 12 }, (_, i) => rec(`2026-12-${25 - i} 08:00`, 50 + i)));
  const list = box.querySelector('.tr-pts')!, board = box.querySelector('.tr-board')!;
  const spoken = (): number => list.getAttribute('aria-label')!.match(/\d+%/g)!.length;
  for (const w of [700, 240]) {
    board.clientWidth = w;
    measure();
    assert.equal(spoken(), names(box).length, `${w} px`);
  }
  assert.ok(spoken() < 12);
});

test('each kind of board begins at its own last width', () => {
  const at: number[] = [];
  const board = (kind: 'home' | 'trend' | 'meter', w: number): void => {
    const el = document.createElement('div');
    page.body.replaceChildren(el as unknown as FakeEl);
    at.length = 0;
    fitBoard(el, kind, (x) => at.push(x));
    (el as unknown as FakeEl).clientWidth = w;
    measure();
  };
  board('home', 300);
  board('meter', 640);
  board('home', 300);
  assert.deepEqual(at, [300], 'drawn once, right from the start');
  board('meter', 640);
  assert.deepEqual(at, [640]);
});
