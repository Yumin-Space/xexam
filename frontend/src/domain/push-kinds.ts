// v3.2: the notification types (kinds) and their sending windows. Pure helpers for the "Notification types" card.
// A window is whole local hours: `from` 0..23, `to` 1..24, never equal; from < to is [from, to), from > to runs past
// midnight (22:00 ~ 06:00), 00:00 ~ 24:00 is the whole day.
import type { PushKindId, PushKindSetting } from '../types/api.ts';

/** The switchable kinds, in the order the server lists them */
export const PUSH_KINDS: readonly PushKindId[] = ['remind', 'bank', 'grant', 'version'];

/** The choices of the "from" select: 00:00 .. 23:00 */
export const FROM_HOURS: readonly number[] = Array.from({ length: 24 }, (_, i) => i);
/** The choices of the "to" select: 01:00 .. 24:00 */
export const TO_HOURS: readonly number[] = Array.from({ length: 24 }, (_, i) => i + 1);

/** The defaults (the server's): all on; reminders 08:00 ~ 24:00, the others the whole day */
export const KIND_DEFAULTS: Readonly<Record<PushKindId, PushKindSetting>> = {
  remind: { enabled: true, from: 8, to: 24 },
  bank: { enabled: true, from: 0, to: 24 },
  grant: { enabled: true, from: 0, to: 24 },
  version: { enabled: true, from: 0, to: 24 },
};

/** Whether `from` / `to` are a window the server accepts */
export const validWindow = (from: number, to: number): boolean =>
  Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from <= 23 && to >= 1 && to <= 24 && from !== to;

/** 00:00 ~ 24:00 */
export const windowIsAllDay = (from: number, to: number): boolean => from === 0 && to === 24;

/** The window runs past midnight (its end is on the next day) */
export const windowWraps = (from: number, to: number): boolean => from > to;

/** Hour label "08:00" for a select option */
export const hourLabel = (h: number): string => `${String(h).padStart(2, '0')}:00`;

/** A server entry made safe to render: a missing or bad entry (an older server) shows the kind's default */
export function kindView(id: PushKindId, k: Partial<PushKindSetting> | null | undefined): PushKindSetting {
  const d = KIND_DEFAULTS[id];
  const enabled = typeof k?.enabled === 'boolean' ? k.enabled : d.enabled;
  const from = Number(k?.from);
  const to = Number(k?.to);
  return validWindow(from, to) ? { enabled, from, to } : { enabled, from: d.from, to: d.to };
}

/** The body for one changed bound (the other bound kept); `null` when the result is not a valid window */
export function windowChange(cur: PushKindSetting, side: 'from' | 'to', value: number): { from: number; to: number } | null {
  const next = side === 'from' ? { from: value, to: cur.to } : { from: cur.from, to: value };
  return validWindow(next.from, next.to) ? next : null;
}
