// Bank categories: grouping order, the tri-state of a category box and moving one place in a list (v3.1).
import assert from 'node:assert/strict';
import test from 'node:test';
import type { BankCategory } from '../types/api.ts';
import { cleanCategoryName, commonCategory, groupBanks, moveInList, nameTakenLocally, pickerOptions, triState, validCategoryName } from './categories.ts';

const bank = (id: number, categoryId: number | null, sort = 0): { id: number; categoryId: number | null; sort: number } => ({ id, categoryId, sort });
const cat = (id: number, sort: number): BankCategory => ({ id, name: `C${id}`, sort });
const ids = (banks: Array<{ id: number }>): number[] => banks.map((b) => b.id);

test('groupBanks gives one plain group when no category exists', () => {
  const r = groupBanks([bank(3, null), bank(1, null)], []);
  assert.equal(r.hasCategories, false);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0]!.category, null);
  assert.deepEqual(ids(r.groups[0]!.banks), [3, 1]);
});

test('groupBanks orders categories by (sort, id) and appends Uncategorised only when not empty', () => {
  const r = groupBanks([bank(1, 20), bank(2, 10), bank(3, null)], [cat(20, 1), cat(10, 1), cat(30, 0)]);
  assert.equal(r.hasCategories, true);
  assert.deepEqual(r.groups.map((g) => g.category?.id ?? null), [30, 10, 20, null]);
  assert.deepEqual(r.groups.map((g) => ids(g.banks)), [[], [2], [1], [3]]);
  const none = groupBanks([bank(1, 10)], [cat(10, 0)]);
  assert.deepEqual(none.groups.map((g) => g.category?.id), [10]);
});

test('groupBanks puts unplaced banks (sort 0) after the placed ones, by id', () => {
  const r = groupBanks([bank(5, 1, 0), bank(2, 1, 2), bank(9, 1, 1), bank(3, 1, 0)], [cat(1, 0)]);
  assert.deepEqual(ids(r.groups[0]!.banks), [9, 2, 3, 5]);
});

test('groupBanks treats a bank of an unknown category as uncategorised and keeps extra fields', () => {
  const r = groupBanks([{ ...bank(1, 99), name: 'x' }], [cat(1, 0)]);
  assert.equal(r.groups[1]!.category, null);
  assert.equal(r.groups[1]!.banks[0]!.name, 'x');
});

test('triState reports all, some and none', () => {
  assert.equal(triState(['a', 'b'], new Set(['a', 'b', 'z'])), 'all');
  assert.equal(triState(['a', 'b'], new Set(['a'])), 'some');
  assert.equal(triState(['a', 'b'], new Set(['z'])), 'none');
  assert.equal(triState([], new Set(['a'])), 'none');
});

test('moveInList moves one place and stops at the ends', () => {
  assert.deepEqual(moveInList([1, 2, 3], 2, -1), [2, 1, 3]);
  assert.deepEqual(moveInList([1, 2, 3], 2, 1), [1, 3, 2]);
  assert.deepEqual(moveInList([1, 2, 3], 1, -1), [1, 2, 3]);
  assert.deepEqual(moveInList([1, 2, 3], 3, 1), [1, 2, 3]);
  assert.deepEqual(moveInList([1, 2, 3], 9, 1), [1, 2, 3]);
});

test('moveInList does not change its input', () => {
  const a = [1, 2];
  moveInList(a, 1, 1);
  assert.deepEqual(a, [1, 2]);
});

test('cleanCategoryName collapses whitespace runs and trims', () => {
  assert.equal(cleanCategoryName('  Walk \t  v34 \n'), 'Walk v34');
  assert.equal(cleanCategoryName('   '), '');
});

test('validCategoryName counts code points 1..60', () => {
  assert.equal(validCategoryName(''), false);
  assert.equal(validCategoryName('a'), true);
  assert.equal(validCategoryName('a'.repeat(60)), true);
  assert.equal(validCategoryName('a'.repeat(61)), false);
  assert.equal(validCategoryName('\u{1F600}'.repeat(60)), true);
  assert.equal(validCategoryName('\u{1F600}'.repeat(61)), false);
});

test('nameTakenLocally folds ASCII case only', () => {
  const cats = [{ id: 1, name: 'Science', sort: 1 }, { id: 2, name: '\u00C4rger', sort: 2 }];
  assert.equal(nameTakenLocally('science', cats), true);
  assert.equal(nameTakenLocally('SCIENCE', cats), true);
  assert.equal(nameTakenLocally('\u00E4rger', cats), false);
  assert.equal(nameTakenLocally('Math', cats), false);
});

const cb = (id: number, categoryId: number | null): { id: number; categoryId: number | null } => ({ id, categoryId });

test('commonCategory: shared / mixed / all uncategorised / empty', () => {
  const cats = [cat(1, 1), cat(2, 2)];
  assert.deepEqual(commonCategory([10, 11], [cb(10, 1), cb(11, 1)], cats), { id: 1, mixed: false });
  assert.deepEqual(commonCategory([10, 11], [cb(10, 1), cb(11, 2)], cats), { id: null, mixed: true });
  assert.deepEqual(commonCategory([10, 11], [cb(10, 1), cb(11, null)], cats), { id: null, mixed: true });
  assert.deepEqual(commonCategory([10, 11], [cb(10, null), cb(11, null)], cats), { id: null, mixed: false });
  assert.deepEqual(commonCategory([], [cb(10, 1)], cats), { id: null, mixed: false });
});

test('commonCategory: a category missing from the list counts as uncategorised', () => {
  const cats = [cat(1, 1)];
  assert.deepEqual(commonCategory([10, 11], [cb(10, 9), cb(11, null)], cats), { id: null, mixed: false });
  assert.deepEqual(commonCategory([10, 11], [cb(10, 9), cb(11, 1)], cats), { id: null, mixed: true });
});

test('pickerOptions: categories by (sort, id), then Uncategorised', () => {
  const r = pickerOptions([cat(5, 2), cat(3, 2), cat(9, 1)], 3);
  assert.deepEqual(r.options, [{ value: '9', cat: 9 }, { value: '3', cat: 3 }, { value: '5', cat: 5 }, { value: '', cat: null }]);
  assert.equal(r.selected, '3');
  assert.equal(pickerOptions([cat(1, 1)], null).selected, '');
});

test('pickerOptions: a vanished value falls back to Uncategorised', () => {
  assert.equal(pickerOptions([cat(1, 1)], 7).selected, '');
});
