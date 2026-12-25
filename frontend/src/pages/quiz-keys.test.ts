// The keyboard in a quiz after the mouse was used (v3.8): a letter answers whatever control was clicked last, and Enter then means
// that answer, not the control. The real page with made-up questions, without a browser.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { Bank, Question } from '../types/api.ts';
import { FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

registerHooks({
  load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)),
});
installFakeDom();
const mem = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) },
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  requestAnimationFrame: () => 0,
  setInterval: () => 0, // (the clock of the page: the test must be able to end)
  fetch: () => new Promise(() => {}),
});
const { S } = await import('../state/store.ts');
const A = await import('../state/actions.ts');
const { renderQuiz, installQuizKeys } = await import('./quiz.ts');
const { installArt, loadArt } = await import('../art/index.ts');
const { applyHandMode } = await import('../components/hand-mode.ts');
const { h } = await import('../utils/dom.ts');
installArt(async () => ({ pack: { verdict: (_ok, text) => h('p', { class: 'a-verdict' }, text) } }), () => {});
await loadArt();
installQuizKeys();

const question = (id: string, kind: Question['kind'] = 'single'): Question => ({
  id, kind, tag: '', stem: `Sample ${id}`, options: ['A', 'B', 'C'].map((key) => ({ key, text: key })), items: [], answer: kind === 'multi' ? ['A', 'B'] : ['B'],
  translation: '', zh: null, explanation: '', mnemonic: '', note: '', sheet: 'S', row: 1, bank: 1,
});
const qs = [question('q1'), question('q2'), question('q3', 'multi')];
S.bank = { file: '', mtime: '', error: '', sheets: [], questions: qs } as Bank;
S.settings = { ...S.settings, answerFx: false };

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const draw = async (): Promise<void> => {
  page.body.replaceChildren(renderQuiz() as unknown as FakeEl);
  await settle();
};
const start = async (kind: 'practice' | 'exam'): Promise<void> => {
  A.startSession(qs, 'all', kind);
  S.route = { name: 'quiz' };
  await draw();
};
const stand = (focus: string): void => {
  const el = page.querySelector(`[data-focus="${focus}"]`);
  assert.ok(el, focus);
  el.focus();
};
const key = (k: string): void => fire(page.activeElement, 'keydown', { key: k });

test('practice: after a click on Next, a tile or an AI button, B and Enter check the answer', async () => {
  for (const from of ['q-next', 'tile-0', 'chip-all', 'q-flag']) {
    await start('practice');
    stand(from);
    key('b');
    assert.equal(page.activeElement.dataset.focus, 'opt-B', from);
    key('Enter');
    assert.deepEqual([...S.session!.checked], ['q1'], from);
    assert.equal(S.session!.idx, 0, from);
  }
});

test('exam: after a click on a tile, B and Enter go on', async () => {
  await start('exam');
  stand('tile-0');
  key('b');
  key('Enter');
  assert.deepEqual([S.session!.answers.q1, S.session!.idx], [['B'], 1]);
});

test('a letter that takes an answer back leaves the focus on one that is still chosen, so Enter chooses nothing again', async () => {
  await start('practice');
  A.go(2);
  await draw();
  stand('q-next');
  for (const k of ['a', 'b', 'b']) key(k);
  assert.equal(page.activeElement.dataset.focus, 'opt-A');
  key('Enter');
  assert.deepEqual([S.session!.answers.q3, [...S.session!.checked]], [['A'], ['q3']]);
});

test('v3.9: from the verdict the arrow key leads to the text of the next question, in both looks', async () => {
  // (the last thing pressed was a key: the focus shows)
  const matches = FakeEl.prototype.matches;
  FakeEl.prototype.matches = function (this: FakeEl, sel: string): boolean { return sel === ':focus-visible' ? page.activeElement === this : matches.call(this, sel); };
  for (const hand of [true, false]) {
    applyHandMode(hand);
    await start('practice');
    key('b');
    key('Enter');
    await draw();
    assert.deepEqual([page.activeElement.dataset.focus, page.activeElement.classList.contains('a-verdict')], ['q-verdict', hand]);
    key('ArrowRight');
    await draw();
    assert.ok(page.activeElement.classList.contains('stem'), hand ? 'hand-written' : 'system');
  }
  FakeEl.prototype.matches = matches;
});
