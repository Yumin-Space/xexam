// v3.8, what the quiz page and the review cards promise in their styles and texts (read from the files).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import quiz from '../i18n/catalog/quiz.ts';

const read = (p: string): string => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const css = (name: string): string => read(`../styles/${name}.css`);

test('the browser skips review cards outside the screen, but not one that shows a tip', () => {
  const c = css('review');
  assert.match(c, /content-visibility: auto; contain-intrinsic-height: auto \d+px;/);
  assert.match(c, /\.rv:hover, \.rv:focus-within \{ content-visibility: visible; \}/);
  assert.match(c, /\n\.rv:has\(\.tip-open\) \{ content-visibility: visible; \}/);
});

test('hotspot choices look like answers, not like the filter chips of the answer sheet', () => {
  assert.match(read('../pages/quiz.ts'), /h\('button', \{ class: 'chip', type: 'button', 'aria-pressed': 'false', 'data-focus': `hs-\$\{i\}-\$\{j\}`/);
});

test('a checked option has its text first and its tags floating after it', () => {
  assert.match(css('main'), /\.opt\.review \.body \.tags \{ float: right;/);
  const r = read('../components/review.ts');
  assert.ok(r.indexOf("view.optionText(oi)") < r.indexOf("{ class: 'tags' }"));
});

test('wide screens: the action bar stays in the window, and the answer sheet fits it', () => {
  const c = css('quiz');
  assert.match(c, /@media \(min-width: 881px\) and \(min-height: 501px\) \{\n {2}\.wrap\.qz \.paper \{ padding-bottom: 0; \}\n {2}\.paper > \.pfoot \{ position: sticky; bottom: 0;/);
  assert.match(c, /max-height: calc\(100vh - 98px\);/);
  // the bar covers the foot of the card at every width: the verdict is brought above it at every width too
  assert.match(read('../pages/quiz.ts'), /\n {6}showVerdict\(paper, v, pfoot\);/);
});

test('taking the exam again keeps its time limit, on the result page and in the record', () => {
  assert.match(read('../pages/result.ts'), /startExam\(shuffle\(R\.results\.map\(\(r\) => r\.q\)\), R\.mode, R\.kind, \{ limit: R\.limit \}\)/);
  assert.match(read('../pages/records.ts'), /startExam\(shuffle\(retakeQs\), mode, kind, \{ limit: rec\.limit \?\? null \}\)/);
});

test('the key hints name Enter, and the finish dialog says that unchecked questions stay out of the notebook', () => {
  for (const c of [quiz.en, quiz.zh, quiz.ja]) {
    assert.match(c['quiz.keys.pickPractice'], /Enter/);
    assert.match(c['quiz.keys.pickExam'], /Enter/);
    assert.match(c['quiz.practice.finish.openBody'], /notebook|错题本|間違いノート/);
  }
});
