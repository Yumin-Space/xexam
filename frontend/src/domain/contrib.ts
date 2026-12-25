// v3.9 Home, system look: the study days as a contribution graph, a column per week (Sunday first), a square per day.
// Pure: no DOM, no clock of its own.
import { dayKey, daysBefore, type Days, type DayStat } from './week.ts';

/** A whole year: 52 weeks and the one that is not over */
export const YEAR_WEEKS = 53;

type Level = 0 | 1 | 2 | 3 | 4;

/** How green a day is: by the number of its questions */
export const levelOf = (questions: number): Level =>
  questions >= 50 ? 4 : questions >= 25 ? 3 : questions >= 10 ? 2 : questions > 0 ? 1 : 0;

export interface ContribDay extends DayStat {
  /** "2026-12-25" */
  date: string;
  level: Level;
}

export interface Contrib {
  /** From the Sunday of the first week up to today, so day `i` stands in column floor(i / 7), row i % 7; no day after today */
  days: ContribDay[];
  /** The columns that carry the name of a month: its first full week; `date` is that week's Sunday */
  months: { col: number; date: string }[];
  /** The study days among them */
  active: number;
}

/** How many weeks fit into `width`, at least one and at most a year; `gap` stands between two columns only */
export const weeksIn = (width: number, cell: number, gap: number): number =>
  Math.min(YEAR_WEEKS, Math.max(1, Math.floor((width + gap) / (cell + gap))));

export function contribOf(by: Days, now: Date, weeks: number): Contrib {
  const days: ContribDay[] = [];
  const months: Contrib['months'] = [];
  for (let back = now.getDay() + 7 * (weeks - 1); back >= 0; back--) {
    const d = daysBefore(now, back);
    const date = dayKey(d);
    const stat = by.get(date) ?? { rounds: 0, questions: 0, correct: 0 };
    // (a name needs the room of two columns: a month that has only just begun is named a week later)
    const col = days.length / 7;
    if (d.getDay() === 0 && d.getDate() <= 7 && col <= weeks - 2) months.push({ col, date });
    days.push({ date, ...stat, level: levelOf(stat.questions) });
  }
  return { days, months, active: days.filter((d) => d.rounds > 0).length };
}

/** The day an arrow key leads to: up and down a day, left and right a week, Home and End the ends of the graph; null: not such a key */
export function moveDay(from: number, key: string, count: number): number | null {
  const to = key === 'ArrowUp' ? from - 1 : key === 'ArrowDown' ? from + 1 : key === 'ArrowLeft' ? from - 7 : key === 'ArrowRight' ? from + 7
    : key === 'Home' ? 0 : key === 'End' ? count - 1 : null;
  return to === null ? null : to >= 0 && to < count ? to : from;
}
