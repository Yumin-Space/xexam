// v3.1: the paper-plane icon of a User management row. Pure: from one user's row of `GET /api/users/push` to the icon's tone and
// the tip / accessible-name text (key + plural count + parameters). Green only when notifications work on at least one device.
import type { PushUserRow } from '../types/api.ts';

export type PlaneTone = 'on' | 'off';
export interface PlaneState {
  tone: PlaneTone;
  /** catalog key, filled with `tn(key, count, { k, n, name })` (the `_one` form is used when count is 1) */
  key: 'users.act.pushOn' | 'users.act.pushOnNone' | 'users.act.pushOff';
  /** the number the plural form follows: the signed-in devices */
  count: number;
  /** devices with notifications on / signed-in devices */
  k: number;
  n: number;
}

export function planeState(row: Pick<PushUserRow, 'accountPush' | 'devices' | 'pushDevices'> | null | undefined): PlaneState {
  const n = Math.max(0, row?.devices ?? 0);
  const k = Math.min(n, Math.max(0, row?.pushDevices ?? 0));
  if (!row || !row.accountPush) return { tone: 'off', key: 'users.act.pushOff', count: n, k, n };
  if (k >= 1) return { tone: 'on', key: 'users.act.pushOn', count: n, k, n };
  // the account setting is on but no device has it working yet: grey; "on for 0 of n devices" (not "off", which would hide that
  // the account setting is on, e.g. while notifications are required), or "no signed-in devices yet" when nobody is signed in
  return n === 0 ? { tone: 'off', key: 'users.act.pushOnNone', count: 0, k: 0, n: 0 } : { tone: 'off', key: 'users.act.pushOn', count: n, k: 0, n };
}
