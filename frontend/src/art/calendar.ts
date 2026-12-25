// v3.9, the hand-written look: which days the wall calendar shows, the mark of a day with a record, and which picture stands beside it.
// Pure: no DOM, no clock of its own.
import { dayKey, daysBefore, partOfDay, type Days } from '../domain/week.ts';
import type { View } from './scenes.ts';

export interface CalendarDay {
  /** "2026-12-25" */
  date: string;
  /** The number as written: "25" */
  label: string;
  rounds: number;
  questions: number;
  correct: number;
  today: boolean;
  /** After today */
  ahead: boolean;
}

/** Whole weeks, Monday first; the week of `now` is the last one */
export function calendarDays(by: Days, now: Date, weeks = 4): CalendarDay[] {
  const monday = daysBefore(now, (now.getDay() + 6) % 7 + 7 * (weeks - 1));
  const today = dayKey(now);
  return Array.from({ length: weeks * 7 }, (_, i) => {
    const d = daysBefore(monday, -i), date = dayKey(d);
    return {
      date, label: String(d.getDate()),
      ...(by.get(date) ?? { rounds: 0, questions: 0, correct: 0 }), today: date === today, ahead: date > today,
    };
  });
}

const VIEWS = ['planets', 'galaxy', 'system', 'milkyway'] as const satisfies readonly View[];
/** The picture of the hour (0 to 23): morning, afternoon, evening, night */
export const viewOf = (hour: number): View => VIEWS[partOfDay(hour)];

/**
 * The mark of a day with a record: one filled oval, slanted, a little finer towards the lower left and the upper right, the very same for
 * every day (owner: the days must be seen at once, a red mark with a white number, none different from the others). Around (0, 0).
 */
export const DAY_MARK = [
  'M10.8 -8.4C11.8 -7.2 12.3 -5.4 12.3 -3.5C12.3 -1.7 11.8 0.8 10.8 2.7C9.9 4.7 8.3 6.9 6.5 8.3',
  'C4.7 9.7 2.2 10.7 0.0 11.2C-2.1 11.6 -4.6 11.5 -6.4 11.1C-8.2 10.6 -9.8 9.7 -10.8 8.4',
  'C-11.8 7.2 -12.3 5.4 -12.3 3.5C-12.3 1.7 -11.8 -0.8 -10.8 -2.7C-9.9 -4.7 -8.3 -6.9 -6.5 -8.3',
  'C-4.7 -9.7 -2.2 -10.7 0.0 -11.2C2.1 -11.6 4.6 -11.5 6.4 -11.1C8.2 -10.6 9.8 -9.7 10.8 -8.4Z',
].join('');
/** The same mark round (x, y) */
export const markAt = (x: number, y: number): string => {
  let k = 0;
  return DAY_MARK.replace(/-?\d+(?:\.\d+)?/g, (v) => String(Math.round((Number(v) + (k++ % 2 ? y : x)) * 100) / 100));
};
