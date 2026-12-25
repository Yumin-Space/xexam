// v3.9: the study records along time: the days of the list and the hand-drawn line of the latest results. Pure: no DOM, and
// the clock comes from the caller.
import type { RecordSummary } from '../types/api.ts';
import type { Pt } from './sketch.ts';
import { dayKey } from './week.ts';

// ---------------------------------------------------------------- the days of the list

export interface DayGroup<T> {
  /** "2026-12-25" */
  day: string;
  rows: T[];
}

/** The rows of one list page by day, in the order they come */
export function groupByDay<T extends Pick<RecordSummary, 'at'>>(rows: readonly T[]): DayGroup<T>[] {
  const out: DayGroup<T>[] = [];
  for (const r of rows) {
    const day = r.at.slice(0, 10);
    const last = out[out.length - 1];
    if (last?.day === day) last.rows.push(r);
    else out.push({ day, rows: [r] });
  }
  return out;
}

/** A day as people say it: today, yesterday, else its date, with the year only when it is another one */
export function sayDay(day: string, now: Date): 'today' | 'yesterday' | 'date' | 'dateYear' {
  if (day === dayKey(now)) return 'today';
  if (day === dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'yesterday';
  return day.slice(0, 4) === String(now.getFullYear()) ? 'date' : 'dateYear';
}

// ---------------------------------------------------------------- the line of the latest results

/** The most points of the line; with fewer than TREND_MIN records a line says nothing */
export const TREND_MAX = 12;
export const TREND_MIN = 3;
/** The dashed line: from here on a result is a good one (the green of the list) */
export const TREND_GOOD = 80;
/** The narrowest room of a point (px): what a finger hits */
const ZONE_MIN = 24;

const H = 120;
/** The room of the caption above the line, and of the "80%" beside it */
const TOP = 36;
/** Under the lowest point there is room for the number of the newest one */
const BOTTOM = H - 31;
const LEFT = 34;
const RIGHT = 10;

export interface TrendLayout {
  w: number;
  h: number;
  /** The points that fit, oldest first, and where each one is touched */
  pts: Array<Pt & { left: number; width: number }>;
  /** Index of the first shown value */
  from: number;
  /** Height of the dashed line, and where it starts and ends */
  good: { y: number; x1: number; x2: number };
  /** Where the newest result is written: under its point when the line comes down to it, else over it */
  label: Pt;
}

/**
 * Where the points of `values` (percent, oldest first) stand on a board `w` px wide. A narrow board shows only the newest ones that
 * keep their room. The scale ends at 100 and starts at 60 or, with a lower result, at the full twenty below it: results between 70
 * and 100 would otherwise be a flat line.
 */
export function trendLayout(values: readonly number[], w: number): TrendLayout {
  const room = Math.max(ZONE_MIN, w - LEFT - RIGHT);
  const n = Math.min(values.length, TREND_MAX, Math.floor(room / ZONE_MIN));
  const from = values.length - n;
  const shown = values.slice(from);
  const lo = Math.max(0, Math.min(60, Math.floor(Math.min(...shown, 100) / 20) * 20));
  const y = (v: number): number => Math.round((TOP + ((100 - v) / (100 - lo)) * (BOTTOM - TOP)) * 10) / 10;
  const step = room / Math.max(1, n);
  const pts = shown.map((v, i) => ({ x: Math.round((LEFT + step * (i + 0.5)) * 10) / 10, y: y(v), left: LEFT + step * i, width: step }));
  const last = pts[n - 1] ?? { x: LEFT, y: TOP };
  const down = (pts[n - 2]?.y ?? last.y) < last.y;
  return {
    w, h: H, from, pts, label: { x: Math.min(last.x, w - 22), y: last.y + (down ? 23 : -14) },
    good: { y: y(TREND_GOOD), x1: LEFT, x2: w - RIGHT },
  };
}
