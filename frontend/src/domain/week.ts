// v3.9 Home: the study days. Pure: no DOM, no clock of its own (`now`: state/server-clock.ts, the clock of the records).
import type { RecordSummary, StudyDay } from '../types/api.ts';

export interface Week {
  /** Questions of today */
  today: number;
  /** Study days in a row, up to today (or up to yesterday while today is still open) */
  streak: number;
}

const two = (n: number): string => String(n).padStart(2, '0');
export const dayKey = (d: Date): string => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const daysBefore = (now: Date, n: number): Date => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
/** Morning from 5 o'clock, afternoon from 12, evening from 18, night from 23: 0 to 3 */
export const partOfDay = (hour: number): 0 | 1 | 2 | 3 => (hour < 5 || hour >= 23 ? 3 : hour < 12 ? 0 : hour < 18 ? 1 : 2);

export interface DayStat {
  rounds: number;
  questions: number;
  correct: number;
}

/** What was done on each study day ("2026-12-25"). A day on which no question was answered (an exam handed in empty) is not one */
export type Days = ReadonlyMap<string, DayStat>;

/**
 * `days`: as the server counts them. The records alone (`days` null: an older server) reach only as far back as they are kept, and a deleted one
 * takes its day with it; `records[].at` is "YYYY-MM-DD HH:MM"
 */
export function daysOf(records: readonly RecordSummary[], days: readonly StudyDay[] | null): Days {
  const by = new Map<string, DayStat>();
  const add = (day: string, rounds: number, questions: number, correct: number): void => {
    if (questions <= 0) return;
    const d = by.get(day);
    by.set(day, { rounds: rounds + (d?.rounds ?? 0), questions: questions + (d?.questions ?? 0), correct: correct + (d?.correct ?? 0) });
  };
  if (days) for (const d of days) add(...d);
  else for (const r of records) add(r.at.slice(0, 10), 1, r.answered ?? r.total, r.correct);
  return by;
}

export function weekOf(by: Days, now: Date): Week {
  const today = by.get(dayKey(now));
  let streak = 0;
  for (let i = today ? 0 : 1; by.has(dayKey(daysBefore(now, i))); i++) streak++;
  return { today: today?.questions ?? 0, streak };
}
