import assert from 'node:assert/strict';
import test from 'node:test';
import type { Device } from '../types/api.ts';
import { agoOf, deviceAction, deviceName, deviceStateKey, placeName, signOutTargets, sortDevices } from './devices.ts';

const dev = (o: Partial<Device>): Device => ({
  id: 1, current: false, state: 'active', ua: null, app: false, createdAt: '2026-01-01 00:00:00', signinAt: null, signinIp: null,
  signinLocation: null, activeAt: '2026-01-01 00:00:00', activeIp: null, activeLocation: null, push: false, ...o,
});

test('deviceName: browser and system, the unknown text, the app suffix', () => {
  const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
  assert.equal(deviceName({ ua, app: false }, 'App', '?'), 'Safari · iOS');
  assert.equal(deviceName({ ua, app: true }, 'Home Screen app', '?'), 'Safari · iOS · Home Screen app');
  assert.equal(deviceName({ ua: null, app: false }, 'App', 'Unknown device'), 'Unknown device');
  assert.equal(deviceName({ ua: '  ', app: true }, 'App', 'Unknown device'), 'Unknown device · App');
});

test('deviceStateKey covers the three states', () => {
  assert.equal(deviceStateKey(dev({ state: 'active' })), 'devices.state.active');
  assert.equal(deviceStateKey(dev({ state: 'expired' })), 'devices.state.expired');
  assert.equal(deviceStateKey(dev({ state: 'signedOut' })), 'devices.state.signedOut');
});

test('sortDevices: current first, then last active (newest first), then id (newest first); input untouched', () => {
  const list = [
    dev({ id: 1, activeAt: '2026-01-01 10:00:00' }),
    dev({ id: 2, activeAt: '2026-01-03 10:00:00' }),
    dev({ id: 3, activeAt: '2026-01-03 10:00:00' }),
    dev({ id: 4, activeAt: '2025-12-01 10:00:00', current: true }),
  ];
  const before = list.map((d) => d.id);
  assert.deepEqual(sortDevices(list).map((d) => d.id), [4, 3, 2, 1]);
  assert.deepEqual(list.map((d) => d.id), before);
  assert.deepEqual(sortDevices([]), []);
});

test('deviceAction: nothing for the current or a signed-out device, Stop for expired, sign-out for active', () => {
  assert.equal(deviceAction(dev({ current: true })), 'none');
  assert.equal(deviceAction(dev({ state: 'signedOut' })), 'none');
  assert.equal(deviceAction(dev({ state: 'expired' })), 'stop');
  assert.equal(deviceAction(dev({ state: 'active' })), 'signOut');
  assert.equal(deviceAction(dev({ state: 'expired', current: true })), 'none');
});

test('signOutTargets keeps only the rows a bulk sign-out reaches', () => {
  const list = [dev({ id: 1, current: true }), dev({ id: 2 }), dev({ id: 3, state: 'expired' }), dev({ id: 4, state: 'signedOut' })];
  assert.deepEqual(signOutTargets(list).map((d) => d.id), [2, 3]);
});

test('v3.8 placeName: the thing first, then its browser or that it is the app; an unknown agent as before', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
  const windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  const name = (ua: string | null, app = false): string => placeName({ ua, app }, 'App', '?');
  assert.deepEqual([name(iphone), name(iphone, true), name(iphone.replaceAll('iPhone', 'iPad')), name(windows), name(mac)],
    ['iPhone · Safari', 'iPhone · App', 'iPad · Safari', 'Windows · Chrome', 'Mac · Safari']);
  assert.deepEqual([name(null), name('curl/8.0'), name('curl/8.0', true)], ['?', 'curl/8.0', 'curl/8.0 · App']);
});

test('v3.8 agoOf: one unit; a clock that is behind the server reads "just now"', () => {
  const ago = (s: number): string => { const a = agoOf(1000, 1000 + s); return `${a.unit} ${a.n}`; };
  assert.deepEqual([-500, 0, 59.9, 60, 3599, 3600, 86_399, 86_400, 200_000].map(ago), ['now 0', 'now 0', 'now 0', 'min 1', 'min 59', 'hour 1', 'hour 23', 'day 1', 'day 2']);
});
