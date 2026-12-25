// Exam & practice (v3.8): a redraw in the background leaves the person where they were, the chosen count outlives a small scope,
// "Same as last time" ticks what the newest record was drawn from. Made-up banks only.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import type { Question } from '../types/api.ts';
import { type FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

const fake = { render: (): void => {}, started: [] as Array<{ n: number; mode: string; kind: string }>, unfinished: [] as unknown[], unsent: [] as unknown[], busy: false, sent: 0 };
(globalThis as Record<string, unknown>).__fake = fake;
const STUBS: Record<string, string> = {
  '/state/actions.ts': `export const render = () => __fake.render(); export const navigate = () => {}; export const onRouteChange = () => {};
    export const resumeSession = () => {}; export const resumeAndSubmit = () => {};
    export const isSendingUnsent = () => __fake.busy; export const sendUnsentNow = () => { __fake.sent += 1; };
    export const startExam = async (qs, mode, kind) => { __fake.started.push({ n: qs.length, mode, kind }); };`,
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
let phone = false;
(globalThis as Record<string, unknown>).matchMedia = () => ({ matches: phone });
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
  phone = false;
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
  for (const id of ['home-count', 'home-limit-min', 'home-sheet-1-1', 'home-expand-2', 'home-start-practice']) {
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

test('a refused time limit says why until the field changes, also over a redraw; on a phone the tick leads to the field', () => {
  tick('home-bank-2');
  phone = true;
  tick('home-limit-on');
  assert.equal(page.activeElement.id, 'home-limit-min');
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

test('after a notebook round "Same as last time" chooses the notebook, and is not offered when nothing is left in it', () => {
  S.records = [record({ mode: 'weak', total: 6 }), record({ total: 20 })] as never;
  fake.render();
  assert.equal(page.getElementById('home-again'), null, 'it would start all 300 questions');
  S.progress = { questions: { '1-A-0': { wrong: 1, streak: 0 } } } as never;
  fake.render();
  fire(el('home-again'), 'click');
  assert.equal(S.cfg.mode, 'weak');
  assert.equal(el('home-count').value, '1');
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
