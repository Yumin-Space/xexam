// v3.5 style fixes that no other test pins: spaces between blocks, field padding, the note row of a record, the keyboard ring
// on the category bar, the drawing on Home's big tile by the room left. Run with `node --experimental-strip-types --test` (npm test).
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

test('the activity card: name and action share a line the result cannot narrow, in both narrow blocks', () => {
  const c = css('logs');
  assert.equal(c.split('.act-main::before { content: ""; order: 2; flex: 0 0 100%; margin-top: -4px; }').length - 1, 2);
  assert.equal(c.split('.act-act { order: 3; word-break: keep-all; overflow-wrap: break-word; }').length - 1, 2);
});

test('blocks keep a space between them', () => {
  assert.match(css('main'), /\.page-head:has\(> \.btn:not\(\.quiet\), \.page-acts \.btn:not\(\.quiet\)\) \{ margin-bottom: calc\(var\(--sp-3\) \+ 7px\); \}/);
  assert.match(css('main'), /\.page-head:has\(> \.btn:not\(\.quiet\), \.page-acts \.btn:not\(\.quiet\)\) \{ margin-bottom: calc\(var\(--sp-2\) \+ 8px\); \}/, 'landscape phones');
  assert.match(css('main'), /:where\(\.err > p\) \+ \.acts \{ margin-top: 8px; \}/);
  assert.match(css('ai-settings'), /\.ais-svc-ok \{ flex-basis: 100%; margin-bottom: 12px;/);
  assert.match(css('ai-settings'), /\.ais-slots \{ display: grid; gap: 12px; margin: 12px 0 0;/);
  assert.match(css('ai-settings'), /\.ais-subgroup \+ :is\(\.err, \.acts\) \{ margin-top: 16px; \}/);
  // On wide windows the hidden "Default" line of the theme control stands between the heading and the cards
  assert.match(css('settings'), /:is\(\.set-sechead, \.set-themeseg, \.set-themeseg-def\) \+ \.set-cards, \.set-sechead \+ :is\(\.set-themeseg, \.set-switch, \.set-reset\) \{ margin-top: 12px; \}/);
});

test('the focus ring of a tick box on the blue category bar takes the bar text colour', () => {
  assert.match(css('main'), /\.home-cathead \.home-catbox:focus-visible, \.us-cat-row \.us-cat-box:focus-visible \{ outline-color: var\(--cat-ink\); \}/);
});

test('the drawing on the big tile of Home (v3.9: a comet, in the hand-written look only) is left out when less than 60 px are left for it', () => {
  const c = css('dashboard');
  assert.match(c, /\.dash-doodle-box \{ display: none;[^}]*flex: 1 1 0;[^}]*container-type: inline-size;/);
  assert.match(c, /@container \(max-width: 60px\) \{ html\[data-hand\] \.dash-doodle \{ display: none; \} \}/);
  assert.match(readFileSync(new URL('../pages/dashboard.ts', import.meta.url), 'utf8'), /h\('span', \{ class: 'dash-doodle-box' \}, art\(\)\.heroArt\?\.\(\) \?\? null\)/);
});

test('v3.8: the cover of the quiz: both buttons at least 44 px high, one under the other when they do not fit', () => {
  const c = css('quiz');
  assert.match(c, /\.timeup-acts \{ display: flex; flex-wrap: wrap; gap: 10px;/);
  assert.match(c, /\.timeup-acts \.btn \{ flex: 1 1 auto; min-height: 44px; \}/);
});

test('AI settings: on wide screens the lines under a model row start at the pickers, not in the column of the family mark', () => {
  const c = css('ai-settings');
  // The same selector as the general rule (a weaker one loses to it, and the lines are squeezed into 24 px)
  const line = '.ais-slot > :not(.ais-slot-h):not(.ais-slot-pick)';
  const wide = c.slice(c.indexOf('@media (min-width: 901px) {\n  .ais-slot,'.replace('\n', c.includes('\r\n') ? '\r\n' : '\n')));
  assert.ok(c.includes(`${line} { grid-column: 2; margin: 0; }`), 'the general rule');
  assert.match(wide, /^@media[^\n]*\s+\.ais-slot, \.ais-slots-head \{ display: grid; grid-template-columns: 178px 24px /);
  assert.ok(wide.includes(`${line} { grid-column: 3 / -1; }`), 'the rule of the wide row');
});

test('v3.8: the AI+ badge shines without repainting: only a transform moves, and both stops reach the moving layer', () => {
  const c = css('main');
  assert.match(c, /@keyframes ai-shine \{ 0%, 100% \{ transform: none; \} 50% \{ transform: translateX\(-50%\); \} \}/);
  assert.match(c, /\.ai-badge:not\(\.off\)::before \{[^}]*animation: ai-shine/);
  assert.match(c, /@media \(prefers-reduced-motion: reduce\) \{ \.ai-badge:not\(\.off\)::before \{ animation: none; \} \}/);
  assert.match(c, /html\.is-hidden \.ai-badge:not\(\.off\)::before \{ animation-play-state: paused; \}/);
  assert.ok(!/animation: ai-shine/.test(/\.ai-badge \{([^}]*)\}/.exec(c)?.[1] ?? ''));
});

test('v3.8: rules of removed page parts stay out of main.css', () => {
  const c = css('main');
  for (const name of ['chipnum', 'hist', 'top', 'rows', 'inline']) assert.ok(!new RegExp(`\\.${name}(?![\\w-])`).test(c), `.${name}`);
});

test('v3.8: a pressed control is shaded over its own colour, a disabled one is not', () => {
  const c = css('main');
  const rule = /\.btn:active:not\(:disabled\):not\(\[aria-disabled="true"\]\)[^{]*\{([^}]*)\}/.exec(c)?.[1] ?? '';
  assert.match(rule, /background-image: linear-gradient/);
  assert.ok(!/background:|(?<!-)color:/.test(rule));
});

test('v3.8: every control of Exam & practice has an id: the page is drawn again while somebody uses it, and only by its id it keeps the focus', () => {
  const s = readFileSync(new URL('../pages/study.ts', import.meta.url), 'utf8');
  const controls = [...s.matchAll(/h\('(?:input|button)', \{([\s\S]*?)(?:onclick|onchange|\}\))/g)].map((m) => m[1]!);
  assert.ok(controls.length >= 17, String(controls.length));
  assert.deepEqual(controls.filter((c) => !/\bid: /.test(c)), []);
});
