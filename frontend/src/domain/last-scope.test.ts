// Made-up banks and records only. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BankSummary, RecordSummary } from '../types/api.ts';
import { sheetKey } from './choice.ts';
import { choiceOf, lastScope } from './last-scope.ts';

const bank = (id: number, sheets: Record<string, number>): BankSummary =>
  ({ id, name: `Demo ${id}`, sheets: Object.entries(sheets).map(([name, usable]) => ({ name, usable })) }) as unknown as BankSummary;
const record = (banks: number[], sheets: string[], total: number, mode = 'all'): RecordSummary =>
  ({ banks: banks.map((id) => ({ id, name: `Demo ${id}`, deleted: false })), sheets, total, mode }) as unknown as RecordSummary;
const sheetsOf = (records: RecordSummary[] | null, banks: BankSummary[]): Record<number, string[]> | null => {
  const s = lastScope(records, banks);
  return s && Object.fromEntries(s.banks.map((b) => [b.id, b.sheets]));
};

test('the sheets of the newest record are found again, only in its own banks', () => {
  const banks = [bank(1, { A: 40, B: 40 }), bank(2, { A: 40 })];
  assert.deepEqual(sheetsOf([record([1], ['A'], 40), record([2], ['A'], 40)], banks), { 1: ['A'] });
  assert.equal(lastScope([record([1], ['A'], 40)], banks)!.total, 40);
});

test('nothing is offered without a record, for a deleted bank, a renamed sheet or a sheet without questions', () => {
  const banks = [bank(1, { A: 40, C: 0 })];
  assert.equal(lastScope(null, banks), null);
  assert.equal(lastScope([], banks), null);
  assert.equal(lastScope([record([9], ['A'], 40)], banks), null);
  assert.equal(lastScope([record([1], ['Old'], 40)], banks), null);
  assert.equal(lastScope([record([1], ['C'], 40)], banks), null);
  // one of two banks is left
  assert.deepEqual(sheetsOf([record([1, 9], ['A'], 40)], banks), { 1: ['A'] });
});

test('a round of the wrong answers of a result is passed over', () => {
  const banks = [bank(1, { A: 40 }), bank(2, { A: 40 })];
  assert.deepEqual(sheetsOf([record([2], ['A'], 3, 'retry'), record([1], ['A'], 40)], banks), { 1: ['A'] });
});

test('a small sheet that a random draw missed by chance is ticked too, a sheet left out on purpose is not', () => {
  const ten = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`S${i}`, 30]));
  const names = Object.keys(ten);
  assert.deepEqual(sheetsOf([record([1], names.slice(0, 8), 20)], [bank(1, ten)]), { 1: names });
  assert.deepEqual(sheetsOf([record([1], ['S0'], 20)], [bank(1, ten)]), { 1: ['S0'] });
});

test('a small sheet is not ticked when its questions would have been in the record', () => {
  // every question of A was asked, or nearly every one: B was left out on purpose
  for (const [a, b, total] of [[40, 2, 40], [5, 4, 5], [300, 3, 300], [40, 2, 38], [40, 2, 60]] as const) {
    assert.deepEqual(sheetsOf([record([1], ['A'], total)], [bank(1, { A: a, B: b })]), { 1: ['A'] }, `${total} of ${a} + ${b}`);
  }
  // half of them: missing both questions of B happens in one of four draws
  assert.deepEqual(sheetsOf([record([1], ['A'], 20)], [bank(1, { A: 40, B: 2 })]), { 1: ['A', 'B'] });
});

test('the browser that saved the newest record knows more: a bank that gave no question, how many were wanted', () => {
  const banks = [bank(1, { A: 40, B: 2 }), bank(2, { A: 40 })];
  const note = { record: 7, sheets: [sheetKey(1, 'A'), sheetKey(2, 'A'), sheetKey(9, 'A')], n: 30, weak: false };
  const saved = { ...record([1], ['A'], 20), id: 7 };
  const s = lastScope([saved], banks, note)!;
  assert.deepEqual([s.banks.map((b) => [b.id, b.sheets]), s.total], [[[1, ['A']], [2, ['A']]], 30]);
  assert.deepEqual(choiceOf(s), { sheets: note.sheets.slice(0, 2), n: 30, weak: false });
  // another record is the newest one now (saved on another device), or nothing of the choice is left
  assert.deepEqual(lastScope([{ ...saved, id: 8 }], banks, note)!.banks.map((b) => b.id), [1]);
  assert.equal(lastScope([saved], [bank(3, { A: 40 })], note), null);
});

test('a notebook round keeps the banks', () => {
  assert.deepEqual(lastScope([record([1], ['A'], 6, 'weak')], [bank(1, { A: 40, B: 40 })]), { banks: [{ id: 1, name: 'Demo 1', sheets: ['A', 'B'] }], weak: true, total: 6 });
});
