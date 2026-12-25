import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { DARK_BAR, LIGHT_BAR, PAPER_BAR, barColor, setPaper, themeToKeep } from './theme-color.ts';

const LIGHT_META = '(prefers-color-scheme: light)';
const DARK_META = '(prefers-color-scheme: dark)';

test('a forced theme sets both metas to its colour', () => {
  for (const sys of [true, false]) {
    assert.equal(barColor('light', LIGHT_META, sys), LIGHT_BAR);
    assert.equal(barColor('light', DARK_META, sys), LIGHT_BAR);
    assert.equal(barColor('dark', LIGHT_META, sys), DARK_BAR);
    assert.equal(barColor('dark', DARK_META, sys), DARK_BAR);
  }
});

test('follow system restores each meta to its own colour', () => {
  assert.equal(barColor('system', LIGHT_META, true), LIGHT_BAR);
  assert.equal(barColor('system', DARK_META, false), DARK_BAR);
});

test('a meta without media follows the system theme', () => {
  assert.equal(barColor('system', null, true), DARK_BAR);
  assert.equal(barColor('system', null, false), LIGHT_BAR);
});

test('v3.9: the light bar is white like the page while the hand-written look is shown', () => {
  setPaper(true);
  assert.deepEqual([barColor('light', DARK_META, true), barColor('system', LIGHT_META, true), barColor('system', null, false)], [PAPER_BAR, PAPER_BAR, PAPER_BAR]);
  assert.deepEqual([barColor('dark', LIGHT_META, false), barColor('system', DARK_META, false)], [DARK_BAR, DARK_BAR]);
  setPaper(false);
  assert.equal(barColor('system', LIGHT_META, false), LIGHT_BAR);
  // ... which are the colours of the two pages
  const read = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.match(read('art/ink.css'), new RegExp(`html\\[data-ink\\] \\{[^}]*--page: ${PAPER_BAR};`));
});

test('v3.9: the key on the sign-in page leaves nothing to save once the look is the one it was', () => {
  assert.equal(themeToKeep('system', true, 'light'), 'light');
  assert.equal(themeToKeep('system', true, 'dark'), null, 'pressed twice: the theme goes on following the system');
  assert.equal(themeToKeep('system', false, 'dark'), 'dark');
  assert.equal(themeToKeep('dark', false, 'light'), 'light');
  assert.equal(themeToKeep('dark', false, 'dark'), null);
});
