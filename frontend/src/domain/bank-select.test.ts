// What deleting the checked sheets of Bank management means (BL-3).
import assert from 'node:assert/strict';
import test from 'node:test';
import { deletionPlan, importChoice, partlySelected, pickableSheets, selectionCount, sheetSelKey, type SelBank } from './bank-select.ts';

const banks: SelBank[] = [
  { id: 1, ai: false, sheets: ['Ovens', 'Knives', 'Sinks'] },
  { id: 2, ai: false, sheets: ['Only'] },
  { id: 3, ai: true, sheets: ['AI'] },
];
const k = (b: number, s: string): string => sheetSelKey(b, s);

test('nothing checked: nothing to do', () => {
  assert.deepEqual(deletionPlan([], banks), { banks: [], parts: [] });
  assert.equal(selectionCount([], banks), 0);
});

test('every sheet of a bank goes whole; a partly checked bank loses only its sheets', () => {
  assert.deepEqual(deletionPlan([k(1, 'Ovens'), k(1, 'Knives'), k(1, 'Sinks')], banks), { banks: [1], parts: [] });
  assert.deepEqual(deletionPlan([k(1, 'Knives'), k(1, 'Ovens')], banks), { banks: [], parts: [{ id: 1, sheets: ['Ovens', 'Knives'] }] });
  // a one-sheet bank checked is the whole bank
  assert.deepEqual(deletionPlan([k(2, 'Only')], banks), { banks: [2], parts: [] });
});

test('an AI bank only goes whole; mixed selections keep the list order', () => {
  assert.deepEqual(deletionPlan([k(3, 'AI')], banks), { banks: [3], parts: [] });
  assert.deepEqual(deletionPlan([k(3, 'AI'), k(1, 'Sinks'), k(2, 'Only')], banks), { banks: [2, 3], parts: [{ id: 1, sheets: ['Sinks'] }] });
});

test('keys of banks or sheets that are not listed are ignored; counts and the tri-state', () => {
  const keys = [k(1, 'Ovens'), k(9, 'Ghost'), k(1, 'Nope'), k(2, 'Only')];
  assert.equal(selectionCount(keys, banks), 2);
  assert.deepEqual(deletionPlan(keys, banks), { banks: [2], parts: [{ id: 1, sheets: ['Ovens'] }] });
  assert.equal(partlySelected(keys, banks[0]!), true);
  assert.equal(partlySelected(keys, banks[1]!), false);
  assert.equal(partlySelected([], banks[0]!), false);
  assert.equal(sheetSelKey(1, 'a'), '1\u0000a');
});

test('a sheet that is retired as a whole does not count: everything visible checked is the whole bank', () => {
  const sheets = [{ name: 'Garden', usable: 3 }, { name: 'Kitchen', usable: 2 }, { name: 'Old sheet', usable: 0 }];
  const b: SelBank = { id: 1, ai: false, sheets: pickableSheets(sheets) };
  const both = [k(1, 'Garden'), k(1, 'Kitchen')];
  assert.deepEqual(deletionPlan(both, [b]), { banks: [1], parts: [] });
  assert.equal(selectionCount([...both, k(1, 'Old sheet')], [b]), 2, 'the count is what the card lists');
  assert.equal(partlySelected(both, b), false);
  assert.deepEqual(deletionPlan([k(1, 'Garden')], [b]), { banks: [], parts: [{ id: 1, sheets: ['Garden'] }] });
  // nothing usable left: the bank can still be selected and deleted
  assert.deepEqual(pickableSheets([{ name: 'Old A', usable: 0 }, { name: 'Old B', usable: 0 }]), ['Old A', 'Old B']);
});

test('the Excel import choice: the first bank it can update, never a vanished one, "new" without any', () => {
  assert.deepEqual(importChoice([{ id: 4 }, { id: 6 }], 'update', null), { mode: 'update', updateId: 4 });
  assert.deepEqual(importChoice([{ id: 4 }, { id: 6 }], 'update', 6), { mode: 'update', updateId: 6 });
  assert.deepEqual(importChoice([{ id: 4 }], 'update', 6), { mode: 'new', updateId: 4 }, 'the target is gone');
  assert.deepEqual(importChoice([{ id: 4 }], 'new', 6), { mode: 'new', updateId: 4 });
  // only AI banks (they are not passed in): nothing to update
  assert.deepEqual(importChoice([], 'update', 3), { mode: 'new', updateId: null });
  assert.deepEqual(importChoice([], 'update', null), { mode: 'new', updateId: null });
});
