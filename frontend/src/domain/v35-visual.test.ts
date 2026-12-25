// v3.5 changes of the look: what a stylesheet or a page must keep so that they stay. Run with
// `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const src = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const css = (f: string): string => src(`styles/${f}.css`).replace(/\/\*[\s\S]*?\*\//g, '');

const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string): number => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

test('the finish buttons say "Saving" over their hidden label, in all three places', () => {
  const page = src('pages/quiz.ts');
  assert.equal(page.split('savingLook(').length - 1, 3);
  assert.match(css('quiz'), /\.btn\.is-saving > :not\(\.saving-l\) \{ visibility: hidden; \}/);
  assert.match(css('quiz'), /\.saving-l \{ position: absolute; inset: 0;/, 'the button keeps its width');
});

test('landscape phones: the reason for a grey Start button has its own line', () => {
  const [base = '', land = ''] = css('home').split('@media (orientation: landscape) and (max-height: 500px) {');
  // v3.8: a line of its own at every size; sideways it may also wrap (the plain scope text is cut there)
  assert.match(base, /\n\.home-scoperow:has\(> :is\(\.home-scope-warn, \.home-scope-line\)\) \{ flex: 1 0 100%; order: -1; \}/);
  assert.match(land, /\.home-scope:is\(\.home-scope-warn, \.home-scope-line\) \{ white-space: normal; \}/);
  assert.match(src('pages/study.ts'), /classList\.toggle\('home-scope-line', n === 0\)/);
});

test('phones: the actions of a bank are tightened after the 44 px rules, and still wrap', () => {
  const c = css('banks');
  const tight = c.indexOf('.bk-act { padding-inline: 4px; gap: 4px; }');
  assert.ok(tight > c.indexOf('.bk-act { height: 44px; }'));
  assert.match(c, /\.bk-bankacts \{ grid-column: 2 \/ -1; grid-row: 2; display: flex; flex-wrap: wrap;/);
});

test('activity log: the wide columns change only while addresses are hidden, and the card layouts win', () => {
  const c = css('logs');
  assert.match(c, /\.act-head, \.act-main \{ display: grid; grid-template-columns: var\(--act-cols, 10rem 6\.5rem 8rem minmax\(8rem, 1fr\) 6rem minmax\(10rem, 18rem\)\);/);
  assert.match(c, /\.act-body\.act-noip \{ --act-cols: [^;]+; \}/);
  assert.equal(c.split('--act-cols').length - 1, 2);
  const page = src('components/activity-log.ts');
  assert.match(page, /classList\.toggle\('act-noip', !ipOn\(\)\)/);
  assert.match(page, /role: 'status' \}, t\('common\.loading'\)\)/);
});

test('the theme previews have fixed colours, and the menu shows in both', () => {
  const rules = [...css('settings').matchAll(/([^{}\n]*\.set-sw\.(light|dark)) \{([^}]*)\}/g)];
  assert.deepEqual(rules.map((m) => m[1]), ['.set-sw.light', '.set-sw.dark'], 'one rule each, none per theme');
  for (const m of rules) {
    const v = Object.fromEntries([...m[3]!.matchAll(/(--sw-\w+): (#[0-9A-F]{6});/g)].map((x) => [x[1]!, x[2]!]));
    assert.deepEqual(Object.keys(v), ['--sw-bg', '--sw-side', '--sw-text', '--sw-acc']);
    assert.notEqual(v['--sw-bg'], v['--sw-side']);
  }
});

test('dark theme: field borders and switched-off tracks have at least 3:1, in both dark blocks', () => {
  const vals = [...css('main').matchAll(/--field-line: ([^;]+);/g)].map((m) => m[1]!);
  assert.equal(vals.length, 3);
  assert.equal(vals[1], vals[2]);
  assert.ok(contrast(vals[1]!, '#000000') >= 3);
  assert.ok(contrast(vals[1]!, '#FFFFFF') >= 3, 'the white knob on the off track');
});
