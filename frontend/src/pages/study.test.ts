// Exam & practice (v3.8): a redraw in the background leaves the person where they were, the chosen count outlives a small scope,
// "Same as last time" ticks what the newest record was drawn from. Made-up banks only.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import type { Question } from '../types/api.ts';
import { type FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

const fake = { render: (): void => {}, started: [] as Array<{ n: number; mode: string; kind: string }>, unfinished: [] as unknown[], unsent: [] as unknown[], busy: false, sent: 0, choice: null as unknown };
(globalThis as Record<string, unknown>).__fake = fake;
const STUBS: Record<string, string> = {
  '/state/actions.ts': `export const render = () => __fake.render(); export const navigate = () => {}; export const onRouteChange = () => {};
    export const resumeSession = () => {}; export const resumeAndSubmit = () => {};
    export const isSendingUnsent = () => __fake.busy; export const sendUnsentNow = () => { __fake.sent += 1; };
    export const startExam = async (qs, mode, kind, opts) => { __fake.choice = opts?.choice; __fake.started.push({ n: qs.length, mode, kind }); };`,
  '/state/saved-sync.ts': 'export const noteDiscarded = () => {};',
  '/state/unfinished.ts': 'export const drawUnfinished = () => __fake.unfinished;',
  '/state/unsent-results.ts': 'export const unsentResults = () => __fake.unsent;',
  '/components/ai-gen.ts': `export const genCardHost = () => null; export const homeGenButton = () => null; export const placeholderRow = () => null;`,
  '/components/ai-plus-controls.ts': `export const aiPlusNow = () => ({ show: false }); export const naTag = () => null; export const summaryButton = () => null;`,
  '/components/ai-badge.ts': 'export const aiSetBadge = () => null;',
  '/components/doodle.ts': 'export const pencilDoodle = () => null; export const rulerDoodle = () => null;',
  '/components/shell.ts': `import { h } from '../utils/dom.ts'; export const icon = () => h('span');`,
  '/components/common.ts': `import { S } from '../state/store.ts'; import { h } from '../utils/dom.ts';
    export const bankName = (id) => S.banks.find((b) => b.id === id)?.name ?? ''; export const modeName = () => '';
    export const pageHead = (s) => h('h1', null, s); export const recordBankNames = (bs) => bs.map((b) => b.name).join(', ');`,
  '/utils/dialog.ts': 'export const ask = async () => false;',
  '/utils/toast.ts': 'export const liftToastAbove = () => {}; export const toast = () => {};',
};
registerHooks({
  load: (url, ctx, next) => {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    const hit = Object.keys(STUBS).find((k) => url.endsWith(k));
    return hit ? { format: 'module', source: STUBS[hit], shortCircuit: true } : next(url, ctx);
  },
});
installFakeDom();
(globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false });
const { S, sheetKey } = await import('../state/store.ts');
const { keepFocus } = await import('../utils/dom.ts');
const { renderStudy } = await import('./study.ts');
fake.render = () => keepFocus(() => page.body.replaceChildren(renderStudy() as unknown as FakeEl));

const bank = (id: number, name: string, sheets: Record<string, number>) => ({
  id, name, categoryId: null, sort: 0, total: Object.values(sheets).reduce((a, b) => a + b, 0), sheets: Object.entries(sheets).map(([s, usable]) => ({ name: s, usable })),
});
const BANKS = [bank(1, 'Demo sums', { A: 200, B: 100 }), bank(2, 'Demo birds', { A: 6 })];
const questions = BANKS.flatMap((b) => b.sheets.flatMap((s) => Array.from({ length: s.usable }, (_, i) =>
  ({ id: `${b.id}-${s.name}-${i}`, bank: b.id, sheet: s.name, kind: 'single', items: [], options: [], answer: ['A'] }) as unknown as Question)));
const record = (o: Record<string, unknown>) => ({ id: 1, at: '2026-01-01 10:00', banks: [{ id: 1, name: 'Demo sums', deleted: false }], sheets: ['A'], mode: 'all', total: 200, correct: 1, percent: 1, seconds: 60, answered: 1, detail: true, ...o });

const el = (id: string): FakeEl => {
  const found = page.getElementById(id);
  assert.ok(found, `#${id}`);
  return found;
};
const tick = (id: string, on = true): void => { el(id).checked = on; fire(el(id), 'change'); };
const type = (id: string, text: string): void => { el(id).value = text; fire(el(id), 'input'); };

beforeEach(() => {
  fake.started = [];
  fake.unfinished = [];
  fake.unsent = [];
  Object.assign(S, { route: { name: 'study' }, phase: 'ready', user: { id: 1, role: 'user' }, banks: BANKS, categories: [], bank: { questions }, records: [], progress: null });
  Object.assign(S.cfg, { mode: 'all', selected: new Set(), count: null, shuffle: false });
  page.activeElement.focus();
  page.body.replaceChildren();
  fake.render();
});

test('every control of the start panel has its own id, so a redraw gives it the focus back', () => {
  const ids = page.querySelectorAll('[id]').map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'no id twice');
  for (const tag of ['input', 'button']) for (const e of page.querySelectorAll(tag)) assert.ok(e.id, `<${tag}> ${e.className} ${e.textContent}`);
  tick('home-bank-1');
  for (const id of ['home-count', 'home-limit-min', 'home-limit-more', 'home-sheet-1-1', 'home-expand-2', 'home-start-practice']) {
    el(id).focus();
    fake.render();
    assert.equal(page.activeElement.id, id);
  }
});

test('a redraw while the count is typed: a number stays, an emptied field stays empty', () => {
  tick('home-bank-1');
  el('home-count').focus();
  type('home-count', '2');
  fake.render();
  assert.equal(el('home-count').value, '2');
  type('home-count', '');
  fake.render();
  assert.equal(el('home-count').value, '');
  fire(el('home-count'), 'change'); // left empty: all of them
  assert.equal(el('home-count').value, '300');
});

test('a count of 20 is still 20 after a start from a scope of 6', () => {
  tick('home-bank-1');
  type('home-count', '20');
  tick('home-bank-1', false);
  tick('home-bank-2');
  assert.equal(el('home-count').value, '6');
  fire(el('home-start-exam'), 'click');
  assert.deepEqual(fake.started, [{ n: 6, mode: 'all', kind: 'exam' }]);
  tick('home-bank-2', false);
  tick('home-bank-1');
  assert.equal(el('home-count').value, '20');
});

test('a refused time limit says why until the field changes, also over a redraw', () => {
  tick('home-bank-2');
  tick('home-limit-on');
  type('home-limit-min', '');
  fire(el('home-start-exam'), 'click');
  assert.equal(fake.started.length, 0);
  const err = (): FakeEl => page.querySelector('.home-limit-err') as FakeEl;
  fake.render();
  assert.equal(err().hidden, false);
  assert.equal(el('home-limit-min').getAttribute('aria-invalid'), 'true');
  type('home-limit-min', '30');
  assert.equal(err().hidden, true);
  tick('home-limit-on', false);
  assert.equal(err().hidden, true);
});

test('"Same as last time" ticks the sheets and the count of the newest record, and only while nothing is ticked', () => {
  assert.equal(page.getElementById('home-again'), null, 'no record, no button');
  S.records = [record({ total: 20 })] as never;
  fake.render();
  assert.equal((S.cfg.selected as Set<string>).size, 0, 'nothing is ticked by itself');
  assert.match(el('home-again').getAttribute('aria-label') as string, /Demo sums/);
  fire(el('home-again'), 'click');
  assert.deepEqual([...(S.cfg.selected as Set<string>)], [sheetKey(1, 'A')]);
  assert.equal(el('home-count').value, '20');
  assert.equal(el('home-again').hidden, true);
  assert.equal(page.activeElement.id, 'home-start-exam');
  tick('home-bank-1', false);
  tick('home-sheet-1-0', false);
  assert.equal(el('home-again').hidden, false);
});

const go = (): FakeEl => page.querySelector('.home-go') as FakeEl;
const opts = (): FakeEl => page.querySelector('.home-go-opts') as FakeEl;

test('the bar with nothing ticked: "Same as last time" with its count, or the way to the list; the options come with the first tick', () => {
  assert.equal(opts().hidden, true);
  assert.equal(page.querySelector('.home-scope')?.classList.contains('sr-only'), false, 'no record: the line is the way in');
  S.records = [record({ total: 20 })] as never;
  fake.render();
  assert.match(el('home-again').textContent, /Demo sums.*20/);
  assert.equal(page.querySelector('.home-scope')?.classList.contains('sr-only'), true);
  let draws = 0;
  const { render } = fake;
  fake.render = () => { draws++; render(); };
  fire(el('home-again'), 'click');
  fake.render = render;
  assert.equal(draws, 0, 'the page is not drawn anew');
  assert.equal(opts().hidden, false);
  assert.equal(el('home-sheets-1').hidden, false, 'one of two sheets: the bank shows which');
  assert.ok(go().classList.contains('home-go-woke'));
  assert.ok(el('home-start-practice').classList.contains('home-alive'));
  fake.render();
  assert.ok(!go().classList.contains('home-go-woke') && !el('home-start-practice').classList.contains('home-alive'), 'a redraw moves nothing');
});

test('the notebook works at once: one tap ticks its sheets and asks 20, "All" takes just that back', () => {
  S.progress = { questions: Object.fromEntries([...Array.from({ length: 24 }, (_, i) => `1-A-${i}`), '2-A-0'].map((id) => [id, { wrong: 1, streak: 0 }])) } as never;
  fake.render();
  assert.equal(el('home-mode-weak').disabled, false);
  assert.match((page.querySelector('.mseg.weak') as FakeEl).textContent, /25/);
  assert.equal(el('home-mode-hint').hidden, true);
  assert.equal((S.cfg.selected as Set<string>).size, 0, 'nothing is ticked by itself');
  tick('home-mode-weak');
  assert.deepEqual([...(S.cfg.selected as Set<string>)].sort(), [sheetKey(1, 'A'), sheetKey(2, 'A')].sort());
  assert.equal(S.cfg.mode, 'weak');
  assert.equal(el('home-count').value, '20');
  assert.equal(el('home-start-exam').disabled, true, 'two banks: practice only');
  assert.match((page.querySelector('.home-scope') as FakeEl).textContent, /25.*2/);
  tick('home-mode-all');
  assert.equal((S.cfg.selected as Set<string>).size, 0);
  assert.equal(S.cfg.count, null);
  // changed since then: the choice is the person's own now and stays
  tick('home-mode-weak');
  tick('home-bank-2', false);
  tick('home-mode-all');
  assert.deepEqual([...(S.cfg.selected as Set<string>)], [sheetKey(1, 'A')]);
  // sheets without a wrong answer: greyed, with the reason
  tick('home-bank-1', false);
  tick('home-sheet-1-0', false);
  tick('home-sheet-1-1');
  assert.equal(el('home-mode-weak').disabled, true);
  assert.match(el('home-mode-hint').textContent, /25/);
});

test('the count that came with the notebook goes with it: the one from before comes back', () => {
  S.progress = { questions: Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`1-A-${i}`, { wrong: 1, streak: 0 }])) } as never;
  const ways: Array<() => void> = [
    () => fire(el('home-pick-none'), 'click'),
    () => { tick('home-bank-1', false); tick('home-sheet-1-0', false); },
    () => { tick('home-bank-2'); tick('home-mode-all'); fire(el('home-pick-none'), 'click'); },
    () => { tick('home-mode-all'); },
  ];
  for (const [i, leave] of ways.entries()) for (const own of [null, 10]) {
    S.cfg.count = own;
    S.cfg.mode = 'all';
    (S.cfg.selected as Set<string>).clear();
    fake.render();
    tick('home-mode-weak');
    assert.equal(el('home-count').value, own ? '10' : '20');
    leave();
    tick('home-bank-1');
    assert.equal(el('home-count').value, own ? '10' : '300', `way ${i}, own count ${own}`);
  }
  // a count typed meanwhile is the person's own
  fire(el('home-pick-none'), 'click');
  tick('home-mode-weak');
  type('home-count', '5');
  fire(el('home-pick-none'), 'click');
  tick('home-bank-1');
  assert.equal(el('home-count').value, '5');
});

test('a start hands on what was chosen; after it the count of the notebook is over', async () => {
  S.progress = { questions: Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`1-A-${i}`, { wrong: 1, streak: 0 }])) } as never;
  fake.render();
  tick('home-mode-weak');
  fire(el('home-start-practice'), 'click');
  S.session = {} as never;
  await new Promise((r) => setTimeout(r, 0));
  S.session = null;
  assert.deepEqual(fake.choice, { sheets: [sheetKey(1, 'A')], n: 20, weak: true });
  assert.equal(S.cfg.count, null);
});

test('the latest result: questions of a practice that were not checked are not wrong', () => {
  const rows = (): string[] => page.querySelectorAll('.home-facts dt').map((d, i) => `${d.textContent} ${page.querySelectorAll('.home-facts dd')[i]!.textContent}`);
  S.records = [record({ kind: 'practice', total: 20, correct: 3, answered: 5, unanswered: null })] as never;
  fake.render();
  assert.ok(rows().includes('Wrong 2 questions') && rows().includes('Not checked 15 questions'), rows().join(' | '));
  S.records = [record({ kind: 'practice', total: 5, correct: 0, answered: 0 })] as never;
  fake.render();
  assert.ok(rows().includes('Wrong 0 questions') && rows().includes('Not checked 5 questions'), rows().join(' | '));
  S.records = [record({ kind: 'exam', total: 20, correct: 3, answered: 5, unanswered: 15 })] as never;
  fake.render();
  assert.ok(rows().includes('Wrong 2 questions') && rows().includes('Not completed 15 questions'), rows().join(' | '));
});

test('the time limit comes with a proposal that follows the count until somebody changes it', () => {
  tick('home-bank-1');
  type('home-count', '20');
  tick('home-limit-on');
  assert.equal(el('home-limit-min').value, '30');
  assert.notEqual(page.activeElement.id, 'home-limit-min', 'no keyboard over the start buttons');
  type('home-count', '40');
  assert.equal(el('home-limit-min').value, '60');
  fake.render();
  assert.equal(el('home-limit-min').value, '60');
  fire(el('home-limit-more'), 'click');
  assert.equal(el('home-limit-min').value, '65');
  type('home-count', '10');
  assert.equal(el('home-limit-min').value, '65');
  tick('home-limit-on', false);
  tick('home-limit-on');
  assert.equal(el('home-limit-min').value, '15');
  tick('home-limit-on', false);
});

test('after a notebook round "Same as last time" chooses the notebook, and is not offered when nothing is left in it', () => {
  S.records = [record({ mode: 'weak', total: 6 }), record({ total: 20 })] as never;
  fake.render();
  assert.equal(page.getElementById('home-again'), null, 'it would start all 300 questions');
  S.progress = { questions: { '1-A-0': { wrong: 1, streak: 0 } } } as never;
  fake.render();
  fire(el('home-again'), 'click');
  assert.equal(S.cfg.mode, 'weak');
  assert.equal(el('home-count').value, '1');
  // v3.9: a short round is offered again as a short round
  fire(el('home-pick-none'), 'click');
  S.progress = { questions: Object.fromEntries(Array.from({ length: 26 }, (_, i) => [`1-A-${i}`, { wrong: 1, streak: 0 }])) } as never;
  fake.render();
  assert.match(page.querySelector('.home-again-n')!.textContent, /^6 questions$/);
  fire(el('home-again'), 'click');
  assert.equal(el('home-count').value, '6');
  // a wrong question of another bank does not count
  S.cfg.selected = new Set();
  S.progress = { questions: { '2-A-0': { wrong: 1, streak: 0 } } } as never;
  fake.render();
  assert.equal(page.getElementById('home-again'), null);
});

test('the card of an unfinished quiz names its bank and how far it is', () => {
  const sv = { key: 'k', kind: 'practice', qs: questions.slice(0, 5), idx: 2, answered: 3, checked: new Set(['1-A-0', '1-A-1']), elapsed: 9, timed: { limit: null, timeUp: false }, mode: 'all', dropped: 0 };
  fake.unfinished = [{ sv, last: null }];
  fake.render();
  const line = (page.querySelector('.rs-bank') as FakeEl).textContent;
  assert.match(line, /Demo sums/);
  assert.match(line, /2/);
  assert.match(line, /5/);
});

test('results that wait for the network have a line above the cards; its button sends them, and waits while it runs', () => {
  assert.equal(page.getElementById('home-unsent-go'), null);
  fake.unsent = [{}, {}];
  fake.render();
  assert.match(el('home-unsent-h').textContent, /2/);
  fire(el('home-unsent-go'), 'click');
  assert.equal(fake.sent, 1);
  fake.busy = true;
  fake.render();
  fake.busy = false;
  assert.equal(el('home-unsent-go').getAttribute('aria-busy'), 'true');
});
