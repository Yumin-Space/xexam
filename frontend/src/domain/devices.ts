// Signed-in devices (v3.1): the pure rules behind the device list of Settings and User management. No DOM, no network.
import type { Device } from '../types/api.ts';
import { deviceLabel } from './activity.ts';

/** `Chrome · Windows` style name of a device (from its User-Agent), plus " · Home Screen app" for an installed app */
export function deviceName(d: Pick<Device, 'ua' | 'app'>, appLabel: string, unknown: string): string {
  const base = deviceLabel(d.ua) ?? unknown;
  return d.app ? `${base} · ${appLabel}` : base;
}

/**
 * v3.8: a short name of the device that wrote the unfinished session last: the thing first (`iPhone · Safari`), then its browser,
 * or that it is the installed app. An unknown User-Agent gives `unknown`.
 */
export function placeName(d: Pick<Device, 'ua' | 'app'>, appLabel: string, unknown: string): string {
  const parts = (deviceLabel(d.ua) ?? '').split(' · ');
  const browser = parts.length === 2 ? parts[0]! : null;
  const os = parts.length === 2 ? parts[1]! : null;
  if (!browser || !os) return deviceName(d, appLabel, unknown);
  const thing = os === 'iOS' ? /iPhone|iPad|iPod/.exec(d.ua ?? '')?.[0] ?? os : os === 'macOS' ? 'Mac' : os;
  return `${thing} · ${d.app ? appLabel : browser}`;
}

export type AgoUnit = 'now' | 'min' | 'hour' | 'day';

/** v3.8: how long ago a server time (unix seconds) was, in one unit; a clock that is a little behind reads "just now" */
export function agoOf(at: number, nowS: number): { unit: AgoUnit; n: number } {
  const s = Math.max(0, Math.floor(nowS - at));
  if (s < 60) return { unit: 'now', n: 0 };
  if (s < 3600) return { unit: 'min', n: Math.floor(s / 60) };
  if (s < 86_400) return { unit: 'hour', n: Math.floor(s / 3600) };
  return { unit: 'day', n: Math.floor(s / 86_400) };
}

export type DeviceStateKey = 'devices.state.active' | 'devices.state.expired' | 'devices.state.signedOut';

/** The catalog key of the state tag */
export function deviceStateKey(d: Pick<Device, 'state'>): DeviceStateKey {
  return d.state === 'active' ? 'devices.state.active' : d.state === 'expired' ? 'devices.state.expired' : 'devices.state.signedOut';
}

/** Current device first, then the most recently active, then the newest row; the input is not changed */
export function sortDevices(list: readonly Device[]): Device[] {
  return [...list].sort((a, b) => {
    if (a.current !== b.current) return a.current ? -1 : 1;
    if (a.activeAt !== b.activeAt) return a.activeAt < b.activeAt ? 1 : -1;
    return b.id - a.id;
  });
}

/** What the sign-out action of a row is: nothing (the current device, or already signed out), a sign-out, or "Stop" for an expired row (D20) */
export type DeviceAction = 'none' | 'signOut' | 'stop';

export function deviceAction(d: Pick<Device, 'current' | 'state'>): DeviceAction {
  if (d.current || d.state === 'signedOut') return 'none';
  return d.state === 'expired' ? 'stop' : 'signOut';
}

/** The devices a "sign out all" would reach: not the current one, still active or expired */
export function signOutTargets(list: readonly Device[]): Device[] {
  return list.filter((d) => deviceAction(d) !== 'none');
}
