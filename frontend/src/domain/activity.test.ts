import assert from 'node:assert/strict';
import { test } from 'node:test';
import { actionFilter, activityPage, addressText, deviceLabel, detailText, entryTime, hardMinutesLeft, looksLikeProxy, mergeWindow, userFilter } from './activity.ts';

test('deviceLabel: browser and system, unknown agents cut, none = null', () => {
  assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'), 'Chrome · Windows');
  assert.equal(deviceLabel('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0'), 'Edge · Windows');
  assert.equal(deviceLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Version/17.0 Mobile Safari/604.1'), 'Safari · iOS');
  assert.equal(deviceLabel('Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Gecko/20100101 Firefox/120.0'), 'Firefox · Linux');
  assert.equal(deviceLabel('x'.repeat(100)), 'x'.repeat(40));
  assert.equal(deviceLabel(''), null);
  assert.equal(deviceLabel(null), null);
});

test('detailText: key reuse reads old -> new, others key: value, long text cut', () => {
  assert.equal(detailText({ oldHost: 'old.example.com', newHost: 'api.example.com' }), 'old.example.com → api.example.com');
  assert.equal(detailText({ count: 2, keys: ['a', 'b'] }), 'count: 2; keys: a, b');
  assert.equal(detailText(null), '');
  assert.ok(detailText({ host: 'h'.repeat(400) }).length <= 160);
});

test('filters: user and action values', () => {
  assert.equal(userFilter(''), undefined);
  assert.equal(userFilter('system'), 'system');
  assert.equal(userFilter('anon'), 'anon');
  assert.equal(userFilter('7'), 7);
  assert.equal(userFilter('-1'), undefined);
  assert.deepEqual(actionFilter('g:auth'), { group: 'auth' });
  assert.deepEqual(actionFilter('a:page.view'), { action: 'page.view' });
  assert.deepEqual(actionFilter(''), {});
});

test('hardMinutesLeft: from the time left, so the zone of the server does not matter', () => {
  assert.equal(hardMinutesLeft(5 * 60_000), 5);
  assert.equal(hardMinutesLeft(5 * 3600_000), null);
  assert.equal(hardMinutesLeft(0), null);
  assert.equal(hardMinutesLeft(null), null);
});

const e = (id: number, count = 1, lastTime = '2026-01-02 10:00:00'): { id: number; count: number; lastTime: string } => ({ id, count, lastTime });

test('mergeWindow: new entries in front, a changed count replaces the shown entry, older ones stay', () => {
  const list = [e(3), e(2), e(1)];
  const same = mergeWindow(list, [e(3), e(2)], true);
  assert.equal(same.changed, false);
  assert.equal(same.hole, false);
  const r = mergeWindow(list, [e(5), e(3, 40, '2026-01-02 10:20:00'), e(2)], true);
  assert.deepEqual(r.list.map((x) => [x.id, x.count]), [[5, 1], [3, 40], [2, 1], [1, 1]]);
  assert.equal(r.changed, true);
});

test('mergeWindow: an empty list takes the first entries; more than a window of new ones is a hole', () => {
  const first = mergeWindow([], [e(8), e(7)], false);
  assert.deepEqual([first.list.map((x) => x.id), first.changed, first.hole], [[8, 7], true, false]);
  assert.equal(mergeWindow([], [], false).changed, false);
  assert.equal(mergeWindow([e(3)], [e(9), e(8)], true).hole, true);
  assert.equal(mergeWindow([e(3)], [e(9), e(8)], false).hole, false);
});

test('entryTime: a merged entry shows its latest time, with the date when that is another day', () => {
  assert.equal(entryTime({ time: '2026-01-02 10:00:00', lastTime: '2026-01-02 10:00:00', count: 1 }), '2026-01-02 10:00:00');
  assert.equal(entryTime({ time: '2026-01-02 10:00:00', lastTime: '2026-01-02 10:20:00', count: 4 }), '2026-01-02 10:00:00 → 10:20:00');
  assert.equal(entryTime({ time: '2026-01-02 23:50:00', lastTime: '2026-01-03 00:20:00', count: 4 }), '2026-01-02 23:50:00 → 2026-01-03 00:20:00');
});

test('looksLikeProxy: one private address on three or more entries', () => {
  assert.equal(looksLikeProxy(['172.18.0.2', '172.18.0.2', '172.18.0.2', null]), true);
  assert.equal(looksLikeProxy(['172.18.0.2', '172.18.0.2']), false);
  assert.equal(looksLikeProxy(['203.0.113.7', '203.0.113.7', '203.0.113.7']), false);
  assert.equal(looksLikeProxy(['10.0.0.1', '10.0.0.2', '10.0.0.1']), false);
});

test('addressText: IP, place and device while the eye is open; the device alone while closed', () => {
  assert.equal(addressText('203.0.113.5', 'Example City', 'Safari · iOS', true), '203.0.113.5 · Example City · Safari · iOS');
  assert.equal(addressText('203.0.113.5', null, 'Edge · Windows', true), '203.0.113.5 · Edge · Windows');
  assert.equal(addressText(null, null, null, true), '— · —');
  assert.equal(addressText('203.0.113.5', 'Example City', null, true), '203.0.113.5 · Example City · —');
  // eye closed: no IP and no place, whatever the row holds
  assert.equal(addressText('203.0.113.5', 'Example City', 'Safari · macOS', false), 'Safari · macOS');
  assert.equal(addressText(null, null, null, false), '—');
});

test('activityPage: clamps the page, counts from / to, an empty list is one empty page', () => {
  assert.deepEqual(activityPage(0, 1), { page: 1, pages: 1, start: 0, end: 0, from: 0, to: 0 });
  assert.deepEqual(activityPage(45, 1, 20), { page: 1, pages: 3, start: 0, end: 20, from: 1, to: 20 });
  assert.deepEqual(activityPage(45, 3, 20), { page: 3, pages: 3, start: 40, end: 45, from: 41, to: 45 });
  assert.equal(activityPage(45, 9, 20).page, 3);
  assert.equal(activityPage(45, 0, 20).page, 1);
  assert.equal(activityPage(45, Number.NaN, 20).page, 1);
  assert.equal(activityPage(40, 2, 20).pages, 2);
});
