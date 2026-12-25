// A page that stays open over midnight, or over the hour that brings another picture. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { fire, installFakeDom, page } from '../utils/fake-dom.ts';

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });
installFakeDom();
const { applyHandMode } = await import('../components/hand-mode.ts');
const { noteDrawn, watchDay } = await import('./day-watch.ts');
const { noteServerNow } = await import('./server-clock.ts');
const { S } = await import('./store.ts');

let redraws = 0, day = 1;
/** A page is drawn at this time of another day (the server's clock says `there`, "HH:MM" of the same day); then nothing but the time goes on */
function open(h: number, m: number, name: 'home' | 'records' = 'home', there?: string): void {
  day += 3;
  mock.timers.setTime(new Date(2026, 5, day, h, m).getTime());
  noteServerNow(there && `2026-06-${String(day).padStart(2, '0')} ${there}`);
  Object.assign(S, { route: { name } });
  noteDrawn();
  redraws = 0;
}
const minutes = (n: number): void => mock.timers.tick(n * 60_000);
const come = (): void => fire(page.documentElement, 'visibilitychange');

mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date(2026, 5, 1, 9) });
/** Home notes that it is drawn whenever it is drawn; false: it has to wait (an open list), or another page is up */
let draws = true;
watchDay(() => {
  redraws += 1;
  if (draws) noteDrawn();
});

beforeEach(() => applyHandMode(true));
afterEach(() => {
  page.visibilityState = 'visible';
  draws = true;
});

test('as long as nothing changed the page is left alone', () => {
  open(12, 1);
  minutes(5 * 60);
  come();
  assert.equal(redraws, 0);
});

test('midnight: drawn again once, within a minute', () => {
  open(23, 30);
  minutes(29);
  assert.equal(redraws, 0);
  minutes(2);
  assert.equal(redraws, 1);
  minutes(3 * 60);
  assert.equal(redraws, 1);
  open(23, 59, 'records');
  minutes(2);
  assert.equal(redraws, 1, 'the record list says today and yesterday too');
});

test('a page that cannot be drawn just now is asked once, not every minute', () => {
  draws = false;
  open(23, 59);
  minutes(10);
  assert.equal(redraws, 1);
});

test('midnight is that of the server, whose days the records have', () => {
  open(15, 0, 'home', '23:58');
  minutes(3);
  assert.equal(redraws, 1);
  // twelve o'clock at night here is an ordinary minute there
  open(23, 58, 'records', '16:58');
  minutes(3);
  assert.equal(redraws, 0);
});

test('the hours that bring another picture count only on Home, and only with its drawings', () => {
  open(17, 58);
  minutes(3);
  assert.equal(redraws, 1);
  open(17, 58, 'records');
  minutes(3);
  assert.equal(redraws, 0);
  applyHandMode(false);
  open(17, 58);
  minutes(3);
  assert.equal(redraws, 0);
});

test('a hidden page waits until somebody comes back to it, then it is drawn at once', () => {
  open(20, 0);
  page.visibilityState = 'hidden';
  minutes(11 * 60);
  assert.equal(redraws, 0);
  page.visibilityState = 'visible';
  come();
  assert.equal(redraws, 1);
  come();
  assert.equal(redraws, 1);
});
