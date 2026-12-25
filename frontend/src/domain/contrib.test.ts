import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecordSummary } from '../types/api.ts';
import { contribOf as contrib, levelOf, moveDay, weeksIn } from './contrib.ts';
import { daysOf } from './week.ts';

const rec = (at: string, total = 10, correct = 7, answered: number | null = null): RecordSummary =>
  ({ id: 1, at, banks: [], sheets: [], mode: 'all', total, correct, percent: 0, seconds: 60, answered, detail: true });
const contribOf = (records: RecordSummary[], now: Date, weeks: number) => contrib(daysOf(records, null), now, weeks);
// a Friday
const NOW = new Date(2026, 11, 25, 12);

test('levelOf: five levels by the questions of a day', () => {
  assert.deepEqual([0, 1, 9, 10, 24, 25, 49, 50, 400].map(levelOf), [0, 1, 1, 2, 2, 3, 3, 4, 4]);
});

test('contribOf: whole weeks from a Sunday, today last, nothing after today', () => {
  const g = contribOf([], NOW, 3);
  assert.equal(g.days[0]!.date, '2026-12-06', 'a Sunday');
  assert.equal(g.days.length, 2 * 7 + 6);
  assert.equal(g.days.at(-1)!.date, '2026-12-25');
  assert.equal(g.active, 0);
  assert.equal(contribOf([], new Date(2026, 11, 27, 1), 2).days.length, 8, 'on a Sunday the last week holds one day');
  assert.equal(contribOf([], new Date(2026, 11, 26, 23), 2).days.length, 14, 'on a Saturday it is full');
});

test('contribOf: the rounds of a day are added up; days outside the span do not count', () => {
  const g = contribOf([rec('2026-12-24 20:00', 20, 16), rec('2026-12-24 08:00', 10, 4, 6), rec('2026-11-01 08:00')], NOW, 3);
  assert.deepEqual(g.days.at(-2), { date: '2026-12-24', rounds: 2, questions: 26, correct: 20, level: 3 });
  assert.equal(g.active, 1);
});

test('contribOf: a month is named above its first full week, over a year boundary, never in the last column', () => {
  const g = contribOf([], new Date(2027, 0, 13), 8);
  assert.deepEqual(g.months, [{ col: 2, date: '2026-12-06' }, { col: 6, date: '2027-01-03' }]);
  assert.deepEqual(contribOf([], new Date(2027, 0, 5), 3).months, [], 'the room of two columns is needed');
});

test('contribOf: a year is 53 columns with each day once (summer time changes no day)', () => {
  const { days, months } = contribOf([], NOW, 53);
  assert.equal(new Set(days.map((d) => d.date)).size, 52 * 7 + 6);
  assert.equal(months.length, 12);
});

test('weeksIn: as many columns as fit, a year at most', () => {
  assert.equal(weeksIn(3 * 13 - 3, 10, 3), 3);
  assert.equal(weeksIn(3 * 13 - 4, 10, 3), 2);
  assert.equal(weeksIn(5000, 11, 3), 53);
  assert.equal(weeksIn(0, 10, 3), 1);
});

test('moveDay: days up and down, weeks left and right, never out of the graph', () => {
  assert.deepEqual(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].map((k) => moveDay(10, k, 20)), [9, 11, 3, 17, 0, 19]);
  assert.equal(moveDay(19, 'ArrowDown', 20), 19);
  assert.equal(moveDay(3, 'ArrowLeft', 20), 3);
  assert.equal(moveDay(3, 'Enter', 20), null);
});
