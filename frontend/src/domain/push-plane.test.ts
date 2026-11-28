import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planeState } from './push-plane.ts';

test('green when the account setting is on and at least one device has notifications', () => {
  assert.deepEqual(planeState({ accountPush: true, devices: 3, pushDevices: 2 }), { tone: 'on', key: 'users.act.pushOn', count: 3, k: 2, n: 3 });
  assert.equal(planeState({ accountPush: true, devices: 1, pushDevices: 1 }).tone, 'on');
});

test('grey when the account setting is off, whatever the devices say', () => {
  assert.equal(planeState({ accountPush: false, devices: 2, pushDevices: 2 }).tone, 'off');
  assert.equal(planeState({ accountPush: false, devices: 2, pushDevices: 2 }).key, 'users.act.pushOff');
});

test('grey "on for 0 of n" when no device has notifications; "on, no signed-in devices yet" with no devices at all', () => {
  assert.deepEqual(planeState({ accountPush: true, devices: 2, pushDevices: 0 }), { tone: 'off', key: 'users.act.pushOn', count: 2, k: 0, n: 2 });
  assert.deepEqual(planeState({ accountPush: true, devices: 0, pushDevices: 0 }), { tone: 'off', key: 'users.act.pushOnNone', count: 0, k: 0, n: 0 });
});

test('no row yet (not loaded, or a user the overview does not know): grey off; counts never exceed the devices', () => {
  assert.equal(planeState(null).tone, 'off');
  assert.equal(planeState(undefined).key, 'users.act.pushOff');
  assert.equal(planeState({ accountPush: true, devices: 1, pushDevices: 5 }).k, 1);
});
