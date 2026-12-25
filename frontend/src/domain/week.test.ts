import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecordSummary, StudyDay } from '../types/api.ts';
import { daysOf, partOfDay, weekOf as week } from './week.ts';

const rec = (at: string, total = 10, correct = 7, answered: number | null = null): RecordSummary =>
  ({ id: 1, at, banks: [], sheets: [], mode: 'all', total, correct, percent: 0, seconds: 60, answered, detail: true });
const weekOf = (records: RecordSummary[], now: Date) => week(daysOf(records, null), now);

test('weekOf: the questions of today, all rounds together, and the days in a row over a year boundary', () => {
  const w = weekOf([rec('2027-01-01 08:00'), rec('2027-01-01 00:05', 20, 15), rec('2026-12-31 23:59', 20, 15), rec('2026-12-31 07:00', 5, 5)], new Date(2027, 0, 1, 12));
  assert.deepEqual(w, { today: 30, streak: 2 });
});

test('weekOf: the days in a row go on while today is still open, and end at a gap', () => {
  const now = new Date(2026, 11, 25, 9);
  assert.deepEqual(weekOf([rec('2026-12-24 10:00'), rec('2026-12-23 10:00'), rec('2026-12-21 10:00')], now), { today: 0, streak: 2 });
  assert.equal(weekOf([rec('2026-12-23 10:00')], now).streak, 0, 'yesterday was missed');
  assert.deepEqual(weekOf([], now), { today: 0, streak: 0 });
});

test('unanswered questions do not count', () => {
  assert.equal(weekOf([rec('2026-12-25 08:00', 20, 3, 5)], new Date(2026, 11, 25, 9)).today, 5);
  assert.deepEqual(daysOf([rec('2026-12-25 08:00', 20, 3, 5), rec('2026-12-25 09:00', 4, 4)], null).get('2026-12-25'), { rounds: 2, questions: 9, correct: 7 });
});

test('a day on which nothing was answered is no study day: an exam handed in empty ends the days in a row', () => {
  const now = new Date(2026, 11, 25, 9);
  const recs = [rec('2026-12-25 08:00'), rec('2026-12-24 08:00', 20, 0, 0), rec('2026-12-23 08:00')];
  assert.deepEqual([...daysOf(recs, null).keys()], ['2026-12-25', '2026-12-23']);
  assert.equal(weekOf(recs, now).streak, 1);
  const days: StudyDay[] = [['2026-12-23', 1, 10, 7], ['2026-12-24', 1, 0, 0], ['2026-12-25', 1, 10, 7]];
  assert.deepEqual([...daysOf([], days).keys()], ['2026-12-23', '2026-12-25']);
});

test('the days of the server count, not the records that are still kept, and never both', () => {
  const now = new Date(2026, 11, 25, 9);
  const days: StudyDay[] = [['2026-12-23', 4, 40, 30], ['2026-12-24', 2, 20, 10], ['2026-12-25', 1, 8, 5]];
  const by = daysOf([rec('2026-12-25 08:00', 8, 5)], days);
  assert.deepEqual(week(by, now), { today: 8, streak: 3 });
  assert.deepEqual(by.get('2026-12-23'), { rounds: 4, questions: 40, correct: 30 });
  assert.equal(daysOf([rec('2026-12-25 08:00')], []).size, 0, 'a server that counts, and has none');
});

test('partOfDay: morning from 5, afternoon from 12, evening from 18, night from 23 to 5', () => {
  assert.deepEqual([0, 4, 5, 11, 12, 17, 18, 22, 23].map(partOfDay), [3, 3, 0, 0, 1, 1, 2, 2, 3]);
});
