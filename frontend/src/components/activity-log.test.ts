// The Activity tab as a person uses it: what stays on screen while it refreshes by itself, and that a press is never lost to a refresh.
// Made-up accounts and entries only.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { ActivityEntry } from '../types/api.ts';
import { type FakeEl, fire, installFakeDom, page, press, release } from '../utils/fake-dom.ts';

const fake = {
  /** The newest entry of the server; it sends 100 at a time */
  top: 250,
  users: ['sam@example.com'],
  days: 180,
  older: async (): Promise<void> => {},
  reads: [] as { before?: number }[],
  saved: [] as unknown[],
  yes: true,
  read: async (q: { before?: number; facets?: boolean }): Promise<unknown> => {
    fake.reads.push(q);
    if (q.before != null) await fake.older();
    const first = q.before != null ? q.before - 1 : fake.top;
    const entries = Array.from({ length: Math.min(100, first) }, (_, i) => entry(first - i));
    return {
      entries, next: first > 100 ? first - 99 : null,
      ...(q.facets ? { facets: { users: fake.users.map((username, i) => ({ id: i + 1, username, deleted: false })) } } : {}),
      settings: { retentionDays: fake.days, userVisits: false, signinInfo: true },
    };
  },
};
const entry = (id: number): ActivityEntry => ({
  id, time: '2026-01-02 10:00:00', lastTime: '2026-01-02 10:00:00', count: 1, actor: 'user', userId: 1, username: 'sam@example.com',
  deleted: false, action: 'auth.signin', object: null, detail: null, result: 'ok', reason: null, ip: null, location: null, ua: null,
} as unknown as ActivityEntry);

(globalThis as Record<string, unknown>).__fake = fake;
const STUBS: Record<string, string> = {
  '/api/activity.ts': `export const fetchActivity = (q) => __fake.read(q);
    export const saveActivitySettings = async (p) => { __fake.saved.push(p); return p; };`,
  '/utils/dialog.ts': 'export const ask = async () => __fake.yes;',
  '/utils/toast.ts': 'export const toast = () => {};',
};
registerHooks({
  load: (url, ctx, next) => {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    const hit = Object.keys(STUBS).find((k) => url.endsWith(k));
    return hit ? { format: 'module', source: STUBS[hit], shortCircuit: true } : next(url, ctx);
  },
});
installFakeDom();
const { installPointerHold } = await import('../utils/pointer-hold.ts');
const { activityLog, resetActivityLog } = await import('./activity-log.ts');
const { ACTIVITY_REFRESH_MS } = await import('../domain/activity.ts');
installPointerHold(() => {});

let view: ReturnType<typeof activityLog> | null = null;
const el = (id: string): FakeEl => {
  const x = page.getElementById(id);
  assert.ok(x, `#${id} is on the page`);
  return x;
};
const all = (sel: string): FakeEl[] => page.querySelectorAll(sel);
const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};
const go = async (ms: number): Promise<void> => {
  mock.timers.tick(ms);
  await settle();
  mock.timers.tick(0);
  await settle();
};
/** Draws the tab as a redraw of the app does (the menu, the AI status) */
const draw = async (): Promise<void> => {
  view?.stop();
  view = activityLog();
  page.body.replaceChildren(view.el as unknown as FakeEl);
  await settle();
};
const click = async (id: string): Promise<void> => {
  const x = el(id);
  press(x);
  release(x);
  await go(0);
};
/** The settings stay open or closed between the tests (as between two visits of the tab) */
const openSettings = async (): Promise<void> => {
  if (!page.getElementById('act-days')) await click('act-settings');
};
const firstRow = (): string => all('.act-main')[0]?.id ?? '';

beforeEach(async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  Object.assign(fake, { top: 250, users: ['sam@example.com'], days: 180, older: async () => {}, reads: [], saved: [], yes: true });
  resetActivityLog();
  await draw();
});
afterEach(() => {
  view?.stop();
  mock.timers.reset();
});

test('a redraw of the app keeps the page of the list and its entries; leaving the page reads afresh', async () => {
  assert.equal(firstRow(), 'act-row-250');
  await click('act-next');
  assert.equal(firstRow(), 'act-row-230');
  const reads = fake.reads.length;
  await draw();
  assert.equal(firstRow(), 'act-row-230');
  assert.equal(fake.reads.length, reads);
  resetActivityLog();
  await draw();
  assert.equal(firstRow(), 'act-row-250');
});

test('a refresh with a new entry keeps the days being typed and the focus', async () => {
  await openSettings();
  const days = el('act-days');
  days.focus();
  days.value = '30';
  fire(days, 'input');
  fake.top += 1;
  await go(ACTIVITY_REFRESH_MS);
  assert.equal(firstRow(), 'act-row-251');
  assert.equal(el('act-days').value, '30');
  assert.equal(page.activeElement.id, 'act-days');
});

test('every toolbar control keeps the focus when it is pressed with the keyboard', async () => {
  const ids = page.querySelectorAll('.act-bar button').map((b) => b.id).filter((id) => id.startsWith('act-'));
  assert.ok(ids.length >= 7, ids.join());
  for (const id of [...ids, ...ids]) {
    el(id).focus();
    fire(el(id), 'click', { detail: 0 });
    await go(0);
    assert.equal(page.activeElement, el(id), id);
  }
});

test('fewer days ask first; Cancel saves nothing and keeps the number', async () => {
  await openSettings();
  el('act-days').value = '30';
  fire(el('act-days'), 'input');
  fake.yes = false;
  await click('act-days-save');
  assert.deepEqual([fake.saved, el('act-days').value], [[], '30']);
  fake.yes = true;
  await click('act-days-save');
  assert.deepEqual(fake.saved, [{ retentionDays: 30 }]);
});

test('when earlier entries cannot be read the list stays, and Retry reads them again', async () => {
  for (let i = 0; i < 4; i++) await click('act-next');
  assert.equal(firstRow(), 'act-row-170');
  fake.older = async () => { throw new Error('offline'); };
  await click('act-more');
  assert.equal(firstRow(), 'act-row-170');
  assert.equal(all('.act-err').length, 1);
  fake.older = async () => {};
  await click('act-retry');
  assert.equal(all('.act-err').length, 0);
  assert.equal(firstRow(), 'act-row-150');
});

test('a refresh that arrives while an entry is pressed waits: the click opens the entry, the new one comes right after', async () => {
  const row = el('act-row-248');
  press(row);
  fake.top += 1;
  // the hold ends after a second at the latest: the answer arrives within it
  const seen = fake.reads.length;
  mock.timers.tick(ACTIVITY_REFRESH_MS - 1000);
  press(row);
  await go(1000 - 1);
  press(row);
  await go(1);
  assert.equal(fake.reads.length, seen + 1);
  assert.equal(firstRow(), 'act-row-250', 'not drawn under the pressed button');
  assert.equal(release(row), true);
  assert.equal(row.getAttribute('aria-expanded'), 'true');
  await go(0);
  assert.equal(firstRow(), 'act-row-251');
  assert.equal(el('act-row-248').getAttribute('aria-expanded'), 'true');
});

test('a toolbar that waited for its select is not drawn under the press that takes the focus away', async () => {
  const users = el('act-user');
  users.focus();
  fake.users.push('mia@example.com');
  users.value = '1';
  fire(users, 'change');
  await settle();
  assert.equal(el('act-user').querySelectorAll('option').length, 4, 'an open select is left alone');
  const failed = el('act-res-fail');
  press(failed);
  await go(20);
  assert.equal(release(failed), true);
  await go(0);
  assert.equal(el('act-res-fail').getAttribute('aria-pressed'), 'true');
  assert.equal(el('act-user').querySelectorAll('option').length, 5);
});
