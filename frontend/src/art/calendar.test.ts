import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecordSummary } from '../types/api.ts';
import { daysOf } from '../domain/week.ts';
import { calendarDays, DAY_MARK, markAt, viewOf } from './calendar.ts';

const rec = (at: string, total: number, correct: number): RecordSummary => ({ at, total, answered: total, correct } as RecordSummary);

test('four whole weeks, Monday first, the week of today last', () => {
  const days = calendarDays(daysOf([], null), new Date(2026, 11, 25, 9));
  assert.equal(days.length, 28);
  assert.equal(days[0]!.date, '2026-11-30');
  assert.equal(days[27]!.date, '2026-12-27');
  assert.deepEqual(days.slice(0, 3).map((d) => d.label), ['30', '1', '2']);
  assert.deepEqual(days.filter((d) => d.today).map((d) => d.date), ['2026-12-25']);
  assert.deepEqual(days.filter((d) => d.ahead).map((d) => d.label), ['26', '27']);
});

test('on a Monday the last row begins with today, on a Sunday it ends with it', () => {
  assert.equal(calendarDays(daysOf([], null), new Date(2026, 11, 21))[21]!.today, true);
  assert.equal(calendarDays(daysOf([], null), new Date(2026, 11, 27, 23, 59))[27]!.today, true);
});

test('the year changes inside the four weeks', () => {
  const days = calendarDays(daysOf([], null), new Date(2027, 0, 8));
  assert.equal(days.find((d) => d.date.endsWith('-01-01'))!.date, '2027-01-01');
});

test('a day adds up its rounds, a day outside the four weeks is left out', () => {
  const days = calendarDays(daysOf([rec('2026-12-24 21:10', 20, 16), rec('2026-12-24 07:00', 6, 5), rec('2026-11-29 10:00', 9, 9)], null), new Date(2026, 11, 25));
  const d = days.find((x) => x.date === '2026-12-24')!;
  assert.deepEqual([d.rounds, d.questions, d.correct], [2, 26, 21]);
  assert.equal(days.filter((x) => x.rounds > 0).length, 1);
});

test('the picture beside the calendar: the planets from 5 o\'clock, the galaxy from 12, the solar system from 18, the Milky Way from 23 to 5', () => {
  assert.deepEqual([0, 4, 5, 11, 12, 17, 18, 22, 23].map(viewOf), ['milkyway', 'milkyway', 'planets', 'planets', 'galaxy', 'galaxy', 'system', 'system', 'milkyway']);
});

test('the mark of a day at another place is the same drawing, moved', () => {
  const nums = (d: string): number[] => d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const at = nums(markAt(100, 40)), here = nums(DAY_MARK);
  assert.equal(at.length, here.length);
  here.forEach((v, i) => assert.ok(Math.abs(at[i]! - v - (i % 2 ? 40 : 100)) < 0.011, `${i}: ${v} -> ${at[i]}`));
  assert.equal(markAt(0, 0).replace(/-?\d+(\.\d+)?/g, '#'), DAY_MARK.replace(/-?\d+(\.\d+)?/g, '#'));
});
