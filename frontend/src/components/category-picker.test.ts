// v3.4: the category picker and its name dialog (source checks: the module needs a browser to run; the pure rules are in
// domain/categories.test.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
const picker = src('./category-picker.ts');
/** The code without comments (the checks below must not match prose) */
const code = picker.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('there is no "new category" option in the select', () => {
  assert.doesNotMatch(code, /__new/);
  assert.doesNotMatch(code, /value: 'new'/);
});

test('"New category" is an icon button with the catpick-new class', () => {
  assert.match(code, /iconButton\(\{ icon: 'plus', tone: 'quiet', label: t\('banks\.catpick\.new'\), showLabel: true/);
  assert.match(code, /classList\.add\('catpick-new'\)/);
  assert.match(code, /newBtn\.id = o\.id \+ '-new'/);
});

test('the name dialog is labelled, cleaned, checked for duplicates and carries catpick-dlg', () => {
  assert.match(code, /className: 'catpick-dlg'/);
  assert.match(code, /h\('label', \{ class: 'fld-l', for: 'catpick-name' \}, t\('banks\.cat\.namePh'\)\)/);
  assert.match(code, /cleanCategoryName\(input\.value\)/);
  assert.match(code, /validCategoryName\(name\)/);
  assert.match(code, /nameTakenLocally\(name, S\.categories\)/);
  assert.match(code, /t\('banks\.catpick\.taken'\)/);
});

test('after a create the focus goes to the select looked up by id; the widget never calls render()', () => {
  assert.match(code, /document\.getElementById\(o\.id\)\?\.focus\(\)/);
  assert.doesNotMatch(code, /\brender\(/);
});

test('no hard-coded UI text: every string shown goes through t()', () => {
  assert.doesNotMatch(code, /(textContent|\.append\()[^\n]*'[A-Z][a-z]+ [a-z]/);
  assert.match(code, /t\('banks\.catpick\.label'\)/);
});

test('formDialog adds className to the dialog', () => {
  const dlg = src('../utils/dialog.ts');
  assert.match(dlg, /className\?: string/);
  assert.match(dlg, /'dlg dlg-wide' \+ \(o\.className \? ' ' \+ o\.className : ''\)/);
});

test('a redraw that drops a deleted category reports the fallback to null (the owner sends what the select shows)', () => {
  assert.match(code, /if \(was != null && current == null\) o\.onChange\?\.\(null\)/);
});
