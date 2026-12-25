// Made-up banks only. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BankSummary } from '../types/api.ts';
import { bankOfKey, isSheetKey, recordSheets, sheetKey, stillThere, wholeNotebook } from './choice.ts';

const bank = (id: number, sheets: Record<string, number>): BankSummary =>
  ({ id, name: `Demo ${id}`, sheets: Object.entries(sheets).map(([name, usable]) => ({ name, usable })) }) as unknown as BankSummary;
const q = (b: number, sheet: string): { bank: number; sheet: string } => ({ bank: b, sheet });

test('a sheet key is told from a sheet name', () => {
  assert.equal(isSheetKey(sheetKey(12, 'Any name')), true);
  assert.equal(bankOfKey(sheetKey(12, '3')), 12);
  for (const name of ['Any name', '12', '', '\u0001A']) assert.equal(isSheetKey(name), false, name);
});

test('sheets that are gone or empty leave the choice, the rest stays', () => {
  const c = { sheets: [sheetKey(1, 'A'), sheetKey(1, 'B'), sheetKey(2, 'A')], n: 10, weak: false };
  assert.deepEqual(stillThere(c, [bank(1, { A: 3, B: 0 })]), { sheets: [sheetKey(1, 'A')], n: 10, weak: false });
  assert.equal(stillThere(c, [bank(3, { A: 3 })]), null);
  assert.deepEqual(wholeNotebook([bank(1, { A: 3, B: 0 }), bank(2, { A: 1 })], 10), { sheets: [sheetKey(1, 'A'), sheetKey(2, 'A')], n: 10, weak: true });
});

test('a record names the ticked sheets of the banks that its questions came from', () => {
  const c = { sheets: [sheetKey(1, 'A'), sheetKey(1, 'B'), sheetKey(2, 'C')], n: 2, weak: false };
  assert.deepEqual(recordSheets('all', [q(1, 'B')], c), ['A', 'B']);
  assert.deepEqual(recordSheets('all', [q(1, 'B'), q(2, 'C')], c), ['A', 'B', 'C']);
  // earlier questions again, a round of the notebook, an unknown choice: the sheets of the questions
  for (const mode of ['retry', 'weak'] as const) assert.deepEqual(recordSheets(mode, [q(1, 'B')], c), ['B']);
  assert.deepEqual(recordSheets('all', [q(1, 'B'), q(1, 'B')], null), ['B']);
});
