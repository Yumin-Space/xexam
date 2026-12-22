// v3.5 style fixes that no other test pins: spaces between blocks, field padding, the note row of a record, the keyboard ring
// on the category bar, the paper plane by the room left. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const css = (f: string): string => readFileSync(new URL(`../styles/${f}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

test('the record of an exam with unfinished questions: the note has its own row, other records keep the four rows', () => {
  const c = css('records');
  assert.match(c, /\.score\.rec-score \{ grid-template-columns: auto minmax\(0, 1fr\); grid-template-areas: "big says" "meta meta" "acts acts" "hints hints"; \}/);
  assert.match(c, /\.score\.rec-score:has\(\.rec-opennote\) \{ grid-template-areas: "big says" "note note" "meta meta" "acts acts" "hints hints"; \}/);
  // Without :has() support the note still spans both columns, so it cannot push the summary off the screen
  assert.match(c, /\.rec-score \.rec-opennote \{ grid-column: 1 \/ -1; margin: 0; \}/);
});

test('the icon of the unfinished-exam card is placed from its text block, so it stays on the title line', () => {
  const c = css('home');
  assert.match(c, /\.home-resume \.rs-text \{ position: relative;/);
  assert.match(c, /\.home-resume \.rs-ico \{ position: absolute; left: -28px; top: 2px;/);
  assert.match(readFileSync(new URL('../pages/study.ts', import.meta.url), 'utf8'), /h\('div', \{ class: 'rs-text', title: detail \},\s*icon\(ICON_RESUME, 'ico rs-ico'\),/);
});

test('the shorter word of the exam / practice tag is centred in it', () => {
  assert.match(css('quiz'), /\.qkind \.same-w \{ justify-items: center; \}/);
});

test('fields with their own class have inner padding', () => {
  for (const [f, sel] of [['banks', '.bkc-input'], ['logs', '.act-sel'], ['profile', '.pf-tz']] as const) {
    const rule = new RegExp(`(?:^|\\n)\\${sel} \\{([^}]*)\\}`).exec(css(f))?.[1] ?? '';
    assert.match(rule, /padding: 6px 10px;/, sel);
  }
});

test('the activity card: the user name gives way before the action breaks inside a word, in both narrow blocks', () => {
  const c = css('logs');
  assert.equal(c.split('grid-template-columns: minmax(0, auto) minmax(min-content, 1fr) auto;').length - 1, 2);
  assert.equal(c.split('.act-act { grid-area: act; word-break: keep-all; overflow-wrap: break-word; }').length - 1, 2);
});

test('blocks keep a space between them', () => {
  assert.match(css('main'), /\.page-head:has\(> \.btn:not\(\.quiet\), \.page-acts \.btn:not\(\.quiet\)\) \{ margin-bottom: calc\(var\(--sp-3\) \+ 9px\); \}/);
  assert.match(css('main'), /\.page-head:has\(> \.btn:not\(\.quiet\), \.page-acts \.btn:not\(\.quiet\)\) \{ margin-bottom: calc\(var\(--sp-2\) \+ 8px\); \}/, 'landscape phones');
  assert.match(css('main'), /:where\(\.err > p\) \+ \.acts \{ margin-top: 8px; \}/);
  assert.match(css('ai-settings'), /\.ais-svc-ok \{ flex-basis: 100%; margin-bottom: 12px;/);
  assert.match(css('ai-settings'), /\.ais-note \+ \.ais-slots \{ margin-top: 12px; \}/);
  assert.match(css('ai-settings'), /\.ais-subgroup \+ :is\(\.err, \.acts\) \{ margin-top: 16px; \}/);
  // On wide windows the hidden "Default" line of the theme control stands between the heading and the cards
  assert.match(css('settings'), /:is\(\.set-sechead, \.set-themeseg, \.set-themeseg-def\) \+ \.set-cards, \.set-sechead \+ :is\(\.set-themeseg, \.set-switch, \.set-reset\) \{ margin-top: 12px; \}/);
});

test('the focus ring of a tick box on the blue category bar takes the bar text colour', () => {
  assert.match(css('main'), /\.home-cathead \.home-catbox:focus-visible, \.us-cat-row \.us-cat-box:focus-visible \{ outline-color: var\(--cat-ink\); \}/);
});

test('the paper plane of the Home tile is drawn only when at least 60 px are left for it', () => {
  const c = css('dashboard');
  assert.match(c, /\.dash-doodle-box \{[^}]*flex: 1 1 0;[^}]*container-type: inline-size;/);
  assert.match(c, /@container \(max-width: 60px\) \{ html\[data-hand\] \.dash-doodle \{ display: none; \} \}/);
  assert.match(readFileSync(new URL('../pages/dashboard.ts', import.meta.url), 'utf8'), /h\('span', \{ class: 'dash-doodle-box' \}, planeDoodle\(\)\)/);
});
