// The Service log while the reader is scrolled up: a redraw and "Show earlier lines" never take away lines that are on screen.
// Made-up lines only.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';
import { type FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

const fake = {
  last: 1000,
  fail: false,
  boot: 'a',
  read: async (after: number | null, boot: string | null): Promise<unknown> => {
    if (fake.fail) throw new Error('offline');
    const from = Math.max(boot === fake.boot ? after ?? 0 : 0, fake.last - 2000) + 1;
    const lines = Array.from({ length: fake.last - from + 1 }, (_, i) => (
      { seq: from + i, time: '2026-01-02 10:00:00', level: 'info', target: 'demo::api', message: `line ${from + i}` }));
    return { lines, last: fake.last, dropped: false, boot: fake.boot };
  },
};
(globalThis as Record<string, unknown>).__fake = fake;
const STUBS: Record<string, string> = {
  '/api/logs.ts': 'export const fetchLogs = (a, b) => __fake.read(a, b);',
  '/state/actions.ts': `export const render = () => {}; export const onSignedIn = () => {};
    export const onRouteChange = (fn) => { __fake.route = fn; };`,
  '/state/app-back.ts': 'export const goHash = () => {}; export const noteUrl = () => {};',
  '/components/activity-log.ts': 'export const activityLog = () => null; export const resetActivityLog = () => {};',
};
registerHooks({
  load: (url, ctx, next) => {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    const hit = Object.keys(STUBS).find((k) => url.endsWith(k));
    return hit ? { format: 'module', source: STUBS[hit], shortCircuit: true } : next(url, ctx);
  },
});
installFakeDom();
(globalThis as unknown as { location: { hash: string } }).location.hash = '#/logs?tab=service';
const { S } = await import('../state/store.ts');
const { renderLogs } = await import('./logs.ts');
Object.assign(S, { route: { name: 'logs' }, phase: 'ready', authView: null, user: { id: 1, role: 'admin' } });

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const go = async (ms: number): Promise<void> => {
  mock.timers.tick(ms);
  await settle();
};
const draw = async (): Promise<void> => {
  page.body.replaceChildren(renderLogs() as unknown as FakeEl);
  await settle();
};
/** The number of drawn lines and the first one */
const drawn = (): [number, number] => {
  const lines = page.querySelectorAll('.lg-line');
  return [lines.length, Number(lines[0]?.dataset.seq)];
};
/** The box scrolled to its end, or up */
const scrollTo = (end: boolean): void => {
  const box = page.querySelector('.lg-box') as FakeEl;
  Object.assign(box, { scrollHeight: 5000, clientHeight: 400, scrollTop: end ? 4600 : 600 });
  fire(box, 'scroll');
};

test('scrolled up: a redraw keeps every drawn line, "Show earlier lines" adds 300 above them; at the end the newest 300 remain', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  await draw();
  assert.deepEqual(drawn(), [300, 701]);
  scrollTo(false);
  fake.last = 1350;
  await go(2000);
  assert.deepEqual(drawn(), [650, 701]);

  // a failed read, then a good one with more lines: the list is drawn from scratch
  fake.fail = true;
  await go(2000);
  fake.fail = false;
  fake.last = 1400;
  await go(4000);
  assert.deepEqual(drawn(), [700, 701]);
  // a redraw of the app (the menu)
  await draw();
  assert.deepEqual(drawn(), [700, 701]);

  fire(page.getElementById('lg-earlier') as FakeEl, 'click');
  assert.deepEqual(drawn(), [1000, 401]);

  // back at the end: the older lines go with the next new ones (300 and the 300 asked for stay)
  scrollTo(true);
  fake.last = 1410;
  await go(2000);
  assert.deepEqual(drawn(), [600, 811]);

  // another filter starts again with the newest lines, also for a reader further up
  scrollTo(false);
  const search = page.getElementById('lg-search') as FakeEl;
  search.value = 'line';
  fire(search, 'input');
  await go(150);
  assert.deepEqual(drawn(), [300, 1111]);

  // a restarted backend counts from 1 again
  Object.assign(fake, { boot: 'b', last: 1500 });
  await go(2000);
  assert.deepEqual(drawn(), [300, 1201]);
  mock.timers.reset();
});
