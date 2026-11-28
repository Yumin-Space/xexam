import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FROM_HOURS, KIND_DEFAULTS, PUSH_KINDS, TO_HOURS, hourLabel, kindView, validWindow, windowChange, windowIsAllDay, windowWraps,
} from './push-kinds.ts';

test('kinds in server order; from 00..23, to 01..24', () => {
  assert.deepEqual([...PUSH_KINDS], ['remind', 'bank', 'grant', 'version']);
  assert.equal(FROM_HOURS.length, 24);
  assert.equal(FROM_HOURS[0], 0);
  assert.equal(FROM_HOURS[23], 23);
  assert.equal(TO_HOURS.length, 24);
  assert.equal(TO_HOURS[0], 1);
  assert.equal(TO_HOURS[23], 24);
});

test('defaults: all on, reminders 08-24, the rest the whole day', () => {
  assert.deepEqual(KIND_DEFAULTS.remind, { enabled: true, from: 8, to: 24 });
  for (const k of ['bank', 'grant', 'version'] as const) assert.deepEqual(KIND_DEFAULTS[k], { enabled: true, from: 0, to: 24 });
});

test('validWindow: from 0..23, to 1..24, never equal; wrapping is fine', () => {
  assert.equal(validWindow(0, 24), true);
  assert.equal(validWindow(22, 6), true);
  assert.equal(validWindow(8, 8), false);
  assert.equal(validWindow(0, 0), false);
  assert.equal(validWindow(24, 8), false);
  assert.equal(validWindow(8, 0), false);
  assert.equal(validWindow(-1, 8), false);
  assert.equal(validWindow(1.5, 8), false);
});

test('all day only for 00:00 ~ 24:00; a window past midnight wraps', () => {
  assert.equal(windowIsAllDay(0, 24), true);
  assert.equal(windowIsAllDay(8, 24), false);
  assert.equal(windowWraps(22, 6), true);
  assert.equal(windowWraps(8, 24), false);
});

test('hourLabel pads', () => {
  assert.equal(hourLabel(8), '08:00');
  assert.equal(hourLabel(24), '24:00');
});

test('kindView: missing or bad entries show the kind default', () => {
  assert.deepEqual(kindView('remind', null), { enabled: true, from: 8, to: 24 });
  assert.deepEqual(kindView('version', undefined), { enabled: true, from: 0, to: 24 });
  assert.deepEqual(kindView('bank', { enabled: false, from: 5, to: 5 }), { enabled: false, from: 0, to: 24 });
  assert.deepEqual(kindView('grant', { enabled: false, from: 22, to: 6 }), { enabled: false, from: 22, to: 6 });
});

test('windowChange keeps the other bound and refuses equal hours', () => {
  const cur = { enabled: true, from: 8, to: 24 };
  assert.deepEqual(windowChange(cur, 'from', 22), { from: 22, to: 24 });
  assert.deepEqual(windowChange(cur, 'to', 6), { from: 8, to: 6 });
  assert.equal(windowChange(cur, 'to', 8), null);
  assert.equal(windowChange(cur, 'from', 24), null);
});
