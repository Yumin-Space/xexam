// v3.8: the page and the server together: the actions run for real against the saved-session routes of state/saved-fake.ts, and
// "the phone" writes to the same server. Checked: what the open quiz, the cards, submitting and the time-up do when the session
// goes on or ends on another device, and what the three digests of the sign-in state make the page read again.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';
import type { SavedBody } from '../types/api.ts';
import { FakeSaved } from './saved-fake.ts';

registerHooks({
  load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)),
});

// ---------------------------------------------------------------- the browser objects

const mem = new Map<string, string>();
const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k) };
const SLOT = 'xexam.u7.session.v1';
type Fn = (e: unknown) => void;
const listeners = new Map<string, Fn[]>();
const listen = (type: string, fn: Fn): void => void listeners.set(type, [...(listeners.get(type) ?? []), fn]);
const fire = (type: string, e: unknown = {}): void => listeners.get(type)?.forEach((f) => f(e));
const setHash = (h: string): void => {
  if (loc._h === h) return;
  loc._h = h;
  queueMicrotask(() => fire('hashchange'));
};
const loc = { _h: '#/study', get hash(): string { return loc._h; }, set hash(h: string) { setHash(h); }, replace: setHash, reload: () => { throw new Error('unexpected reload'); } };
const toasts: string[] = [];
const toastEl = { set textContent(v: string) { toasts.push(v); }, classList: { add: () => {}, remove: () => {} } };
const root = { dataset: {} as Record<string, string>, lang: '', style: { setProperty: () => {}, getPropertyValue: () => '' }, classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false } };
const G = globalThis as unknown as Record<string, unknown>;
const define = (k: string, value: unknown): void => void Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
define('localStorage', storage);
define('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
define('location', loc);
define('history', { state: null, length: 1, replaceState: (_s: unknown, _t: string, url?: string) => { if (url) loc._h = url; }, go: () => {} });
const doc = {
  documentElement: root, visibilityState: 'visible', body: null, activeElement: null, addEventListener: listen,
  querySelector: () => null, querySelectorAll: () => [], getElementById: (id: string) => (id === 'toast' ? toastEl : null),
  createElement: () => ({ style: {}, setAttribute: () => {}, append: () => {}, remove: () => {} }),
};
define('document', doc);
define('window', globalThis);
let confirms: string[] = [];
let answerYes = true;
G.confirm = (text: string) => { confirms.push(text); return answerYes; };
G.scrollTo = () => {};
G.addEventListener = listen;
G.removeEventListener = () => {};

// ---------------------------------------------------------------- the server

type Json = Record<string, unknown>;
const user = { id: 7, username: 'demo@example.com', displayName: 'Demo', role: 'user', mustChangePassword: false, needsName: false, canManageBanks: false, canDownloadBanks: false, aiAllowed: false };
const questions = ['a1', 'a2', 'a3', 'b1', 'b2'].map((id) => ({
  id, bank: 1, sheet: 'S1', row: 1, kind: 'single', tag: '', stem: `Sample ${id}`, options: ['A', 'B', 'C'].map((key) => ({ key, text: key })),
  items: [], answer: ['A'], translation: '', zh: null, explanation: '', mnemonic: '', note: '',
}));
let fake = new FakeSaved();
const settings = { theme: 'system', uiLang: 'en', autoAdvance: false, questionLang: 'en', answerFx: true, push: false, tz: 'auto' };
const server = { library: 'L1', study: 's1', prefs: 'p1', records: [] as Json[], digests: true, down: new Set<string>(), /** Done on the server, but the answer never arrives */ lost: new Set<string>(), slow: [] as number[], lastRecord: 40 };
let signedIn = true;
const calls: Array<{ path: string; method: string; body: Json }> = [];
const count = (path: string, method?: string): number => calls.filter((c) => c.path === path && (!method || c.method === method)).length;
function answer(path: string, method: string, query: string, body: Json): unknown {
  switch (path) {
    case '/api/auth/login': return { user, session: null };
    case '/api/auth/state': if (!signedIn) return { user: null };
      return { user, library: server.library, categories: 'C1', logVisits: false, session: null, ...(server.digests ? { saved: fake.stamp(), study: server.study, prefs: server.prefs } : {}) };
    case '/api/info': return { version: '1.0', arch: 'x', canShutdown: false };
    case '/api/bank': return { file: '', mtime: '', error: '', sheets: [], questions };
    case '/api/banks': return { banks: [{ id: 1, name: 'Bank 1', sheets: [], total: 5 }], categories: [] };
    case '/api/progress': return { stats: {}, history: [], marker: server.study };
    case '/api/records': return { records: server.records, retention: 500 };
    case '/api/settings':
      if (method === 'POST') {
        Object.assign(settings, body);
        server.prefs += '+';
      }
      return { ...settings };
    case '/api/attempt':
      server.lastRecord += 1;
      fake.attempt('here', String(body.key), server.lastRecord);
      server.study += '+';
      return { stats: {}, history: [], marker: 'attempt', recordId: server.lastRecord };
    case '/api/study/saved': return method === 'POST' ? fake.post('here', body as unknown as SavedBody) : fake.list('here', new URLSearchParams(query).get('have'));
    case '/api/study/saved/discard': return fake.discard('here', String(body.key));
    default: return { ok: true };
  }
}
G.fetch = async (url: string, init?: { method?: string; body?: string }): Promise<Response> => {
  const [path = '', query = ''] = String(url).split('?');
  const method = init?.method ?? 'GET';
  const body = init?.body ? (JSON.parse(init.body) as Json) : {};
  calls.push({ path, method, body });
  if (server.down.has(path) || server.down.has(`${method} ${path}`)) throw new TypeError('offline');
  const out = JSON.stringify(answer(path, method, query, body));
  const ms = path === '/api/study/saved' && method === 'GET' ? server.slow.shift() : 0;
  if (ms) await new Promise((r) => setTimeout(r, ms));
  if (server.lost.has(`${method} ${path}`)) throw new TypeError('connection lost');
  return new Response(out, { status: 200, headers: { 'Content-Type': 'application/json' } });
};

const settle = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const wait = async (ms: number): Promise<void> => { await new Promise((r) => setTimeout(r, ms)); await settle(); };

const A = await import('./actions.ts');
const { S } = await import('./store.ts');
const { storedSessionKey, readCopy } = await import('./session-storage.ts');
const { drawUnfinished, unfinishedList } = await import('./unfinished.ts');
const { unsentResults } = await import('./unsent-results.ts');
const { noteFinished, setSavedIo } = await import('./saved-sync.ts');
const { updateSettings } = await import('./preferences.ts');
const dash = await import('./dashboard.ts');
const { setRetryPause } = await import('../api/client.ts');
const { t } = await import('../i18n/index.ts');
type Question = NonNullable<typeof S.bank>['questions'][number];
setRetryPause(async () => {});
// The waiting times run 100 times faster
setSavedIo({ later: (fn, ms) => setTimeout(fn, ms / 100) });

const q = (id: string): Question => S.bank!.questions.find((x) => x.id === id)!;
const page = async (name: 'study' | 'records' | 'home' | 'about'): Promise<void> => { A.navigate({ name }); await settle(); };
const poll = async (): Promise<void> => { A.checkSession('poll'); await settle(); };
const cards = (): string[] => unfinishedList().map((u) => u.sv.key);
async function begin(ids = ['a1', 'a2', 'a3'], kind: 'exam' | 'practice' = 'practice', limit?: number): Promise<string> {
  A.startSession(ids.map(q), 'all', kind, limit ? { limit } : {});
  await settle();
  return S.session!.key;
}
/** Goes away long enough that nothing of the page counts as "just come back" any more */
async function hideAndShow(): Promise<void> {
  doc.visibilityState = 'hidden';
  fire('visibilitychange');
  await settle();
  doc.visibilityState = 'visible';
  fire('visibilitychange');
  await wait(5);
}
let nowAdd = 0;
const realNow = Date.now;
Date.now = () => realNow() + nowAdd;
const realSteady = performance.now.bind(performance);
performance.now = () => realSteady() + nowAdd;

await A.boot();
await settle();
const startCalls = calls.map((c) => `${c.method} ${c.path}`);

beforeEach(async () => {
  server.down.clear();
  server.lost.clear();
  server.digests = true;
  doc.visibilityState = 'visible';
  S.session = null;
  S.away = null;
  S.result = null;
  await page('about');
  await page('study');
  for (const k of cards()) fake.discard('here', k);
  mem.delete(SLOT);
  mem.delete('xexam.u7.sync.v1');
  mem.delete('xexam.u7.unsent.v1');
  await poll();
  await settle();
  nowAdd += 120_000;
  await poll();
  assert.deepEqual(cards(), []);
  toasts.length = 0;
  confirms = [];
  answerYes = true;
  calls.length = 0;
});

// ---------------------------------------------------------------- the cards

test('the start asks once for the unfinished sessions', () => {
  assert.equal(startCalls.filter((c) => c === 'GET /api/study/saved').length, 1);
});

test('started on the phone: the card comes by itself, and Continue opens it here', async () => {
  const key = 'd'.repeat(32);
  fake.post('phone', { key, kind: 'practice', answered: 1, total: 2, startedAt: 5, timeLeft: null, base: 0, state: { v: 1, ids: ['a1', 'a2'], answers: { a1: ['B'] }, flags: [], idx: 1, elapsed: 30, mode: 'all', sheets: ['S1'], kind: 'practice', checked: [], key, startedAt: 5 } });
  let drawn = 0;
  A.setRenderer(() => { drawn++; });
  await poll();
  A.setRenderer(() => {});
  assert.ok(drawn > 0, 'the page is drawn again');
  const [card] = unfinishedList();
  assert.deepEqual([card?.sv.key, card?.sv.idx, card?.last?.ua], [key, 1, 'Mozilla/5.0 (phone)']);
  A.resumeSession(key);
  await settle();
  assert.deepEqual([S.route.name, S.session?.key, S.session?.answers, S.session?.idx], ['quiz', key, { a1: ['B'] }, 1]);
  assert.equal(fake.rows.get(key)!.device, 'here', 'the phone learns that it moved');
});

test('finished on the phone: the card goes away without a reload, and the records are read again', async () => {
  const key = await begin();
  A.leaveQuiz();
  await settle();
  assert.deepEqual(cards(), [key]);
  fake.attempt('phone', key, 77);
  server.study = 's2';
  server.records = [{ id: 77, at: '2026-01-02 03:04', banks: [], total: 3, correct: 3, percent: 100, kind: 'practice', mode: 'all', seconds: 5 }];
  calls.length = 0;
  await poll();
  assert.deepEqual([cards(), storedSessionKey()], [[], null]);
  assert.deepEqual([S.records?.length, count('/api/records'), count('/api/progress')], [1, 1, 1]);
  await poll();
  assert.equal(count('/api/records'), 1, 'once');
});

test('Discard: gone here at once and on the server', async () => {
  const { noteDiscarded } = await import('./saved-sync.ts');
  const key = await begin();
  A.leaveQuiz();
  await settle();
  noteDiscarded(key);
  await settle();
  assert.deepEqual([cards(), fake.rows.get(key)!.ended], [[], 'discarded']);
});

test('starting a new one asks about everything that is unfinished and gives all of it up', async () => {
  const a = await begin();
  A.leaveQuiz();
  await settle();
  const b = 'e'.repeat(32);
  fake.post('phone', { key: b, kind: 'exam', answered: 0, total: 1, startedAt: 5, timeLeft: null, base: 0, state: { v: 1, ids: ['b1'], answers: {}, flags: [], idx: 0, elapsed: 3, mode: 'all', sheets: [], kind: 'exam', checked: [], key: b, startedAt: 5 } });
  await poll();
  assert.deepEqual(cards().sort(), [a, b].sort());
  answerYes = false;
  await A.startExam([q('b2')], 'all', 'practice');
  assert.equal(S.session, null);
  assert.ok(confirms[0]?.includes(t('quiz.overwrite.manyTitle', { n: 2 })), confirms[0]);
  answerYes = true;
  await A.startExam([q('b2')], 'all', 'practice');
  await settle();
  assert.deepEqual([fake.rows.get(a)!.ended, fake.rows.get(b)!.ended], ['discarded', 'discarded']);
  A.leaveQuiz();
  await settle();
  assert.equal(cards().length, 1);
});

test('one unfinished session: asked as before, by its kind', async () => {
  await begin(['a1'], 'exam');
  A.leaveQuiz();
  await settle();
  await A.startExam([q('b1')], 'all', 'practice');
  assert.ok(confirms[0]?.includes(t('act.overwrite.title')) && confirms[0].includes(t('quiz.overwrite.examBody')));
});

// ---------------------------------------------------------------- the open quiz

test('continued on the phone while the quiz is open here: covered, the clock stands, nothing can be answered; then continued here', async () => {
  const key = await begin();
  await wait(5);
  fake.other(key, { a2: { a: ['C'] } }, { idx: 1, elapsed: 50 });
  let drawn = 0;
  A.setRenderer(() => { drawn++; });
  await poll();
  A.setRenderer(() => {});
  assert.deepEqual([S.away?.kind, S.away?.key, S.route.name], ['moved', key, 'quiz']);
  assert.ok(drawn > 0);
  const at = A.elapsed();
  nowAdd += 60_000;
  assert.equal(A.elapsed(), at);
  A.pick(q('a1'), 'A');
  A.toggleFlag(q('a1'));
  A.go(2);
  A.setSessionLang('zh');
  await A.submit();
  assert.deepEqual([S.session?.answers, S.session?.flags.size, S.session?.idx, S.session?.lang, count('/api/attempt')], [{}, 0, 0, 'en', 0]);
  assert.deepEqual(toasts, []);
  A.continueHere();
  await settle();
  assert.deepEqual([S.away, S.session?.answers, S.session?.idx, Math.floor(A.elapsed())], [null, { a2: ['C'] }, 1, 50]);
  assert.equal(fake.rows.get(key)!.device, 'here');
  A.pick(q('a1'), 'A');
  await wait(40);
  assert.deepEqual(fake.rows.get(key)!.state!.answers, { a1: ['A'], a2: ['C'] });
});

test('coming back to the tab: the newest state with a toast, no cover', async () => {
  const key = await begin();
  doc.visibilityState = 'hidden';
  fire('visibilitychange');
  await settle();
  fake.other(key, { a2: { a: ['C'] } }, { idx: 2, elapsed: 90 });
  doc.visibilityState = 'visible';
  fire('visibilitychange');
  await settle();
  assert.deepEqual([S.away, S.session?.idx, S.session?.answers, Math.floor(A.elapsed())], [null, 2, { a2: ['C'] }, 90]);
  assert.deepEqual(toasts, [t('quiz.sync.joined')]);
  assert.equal(fake.rows.get(key)!.device, 'phone', 'only looking does not take it away');
});

test('a covered page that is shown again goes on by itself; one that only gets the focus gives its buttons a moment', async () => {
  const key = await begin();
  fake.other(key, { a2: { a: ['C'] } });
  await poll();
  assert.equal(S.away?.kind, 'moved');
  fire('focus');
  await settle();
  assert.ok(S.away, 'the click that brought the focus may be on one of the buttons');
  await wait(450);
  assert.deepEqual([S.away, S.session?.answers], [null, { a2: ['C'] }]);
  nowAdd += 120_000;
  await poll();
  fake.other(key, { a3: { a: ['B'] } });
  await poll();
  assert.equal((S.away as { kind: string } | null)?.kind, 'moved');
  await hideAndShow();
  assert.deepEqual([S.away, S.session?.answers], [null, { a2: ['C'], a3: ['B'] }]);
});

test('covered because of another window: finished there, the cover says so at once; given up there too, and a new start asks nothing', async () => {
  const other = (st: unknown): void => {
    if (st) mem.set(SLOT, JSON.stringify(st));
    else mem.delete(SLOT);
    fire('storage', { key: SLOT });
  };
  const sync = (x: Json): void => {
    mem.set('xexam.u7.sync.v1', JSON.stringify({ parked: [], gone: [], ended: [], ...x }));
    fire('storage', { key: 'xexam.u7.sync.v1' });
  };
  const key = await begin();
  const theirs = { ...readCopy()!.state, idx: 1, rev: 1, dirty: [], replaces: [], win: 'w2' };
  nowAdd += 120_000;
  other(theirs);
  assert.equal(S.away?.kind, 'window');
  fake.attempt('here', key, 96);
  other(null);
  sync({ ended: [key] });
  await settle();
  assert.deepEqual(S.away, { kind: 'finished', key, recordId: 96, here: true });
  A.leaveQuiz();
  await settle();

  const k2 = await begin();
  nowAdd += 120_000;
  other({ ...readCopy()!.state, idx: 1, rev: 1, dirty: [], replaces: [], win: 'w2' });
  other(null);
  sync({ gone: [k2], ended: [k2] });
  assert.deepEqual(S.away, { kind: 'discarded', key: k2, recordId: null, here: true }, 'known without asking');
});

test('Continue here still finds the session when the storage is full', async () => {
  const key = await begin();
  await wait(40);
  fake.other(key, { a2: { a: ['C'] } }, { idx: 1 });
  const set = storage.setItem;
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  try {
    await poll();
    assert.equal(S.away?.kind, 'moved');
    A.continueHere();
    await settle();
    assert.deepEqual([S.route.name, S.away, S.session?.answers], ['quiz', null, { a2: ['C'] }]);
  } finally {
    storage.setItem = set;
  }
});

test('the storage is full: Continue opens the session of that card, not the one stored in this browser', async () => {
  const mine = await begin(['b1', 'b2']);
  A.pick(q('b1'), 'A');
  await wait(40);
  await page('study');
  const key = '9'.repeat(32);
  fake.post('phone', { key, kind: 'practice', answered: 1, total: 2, startedAt: 5, timeLeft: null, base: 0, state: { v: 1, ids: ['a1', 'a2'], answers: { a1: ['B'] }, flags: [], idx: 1, elapsed: 30, mode: 'all', sheets: ['S1'], kind: 'practice', checked: [], key, startedAt: 5 } });
  await poll();
  const set = storage.setItem;
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  try {
    A.resumeSession(key);
    await settle();
    assert.deepEqual([S.route.name, S.session?.key, S.session?.answers], ['quiz', key, { a1: ['B'] }]);
    assert.notEqual(S.session?.key, mine);
  } finally {
    storage.setItem = set;
  }
});

test('finished on the phone while the quiz is open here: covered; leaving goes to Exam & practice without a card', async () => {
  const key = await begin();
  fake.attempt('phone', key, 91);
  await poll();
  assert.deepEqual(S.away, { kind: 'finished', key, recordId: 91 });
  A.leaveQuiz({ byBack: true });
  await settle();
  assert.deepEqual([S.route.name, S.session, S.away, cards(), toasts], ['study', null, null, [], []]);
});

test('covered as "goes on elsewhere", and then finished there: the cover says so', async () => {
  const key = await begin();
  fake.other(key, { a2: { a: ['C'] } });
  await poll();
  fake.attempt('phone', key, 92);
  await poll();
  assert.deepEqual(S.away, { kind: 'finished', key, recordId: 92 });
});

test('an answer from the phone comes in while this page is answered too: the question on screen stays, only the numbers follow', async () => {
  const key = await begin();
  A.go(2);
  A.pick(q('a3'), 'B');
  fake.other(key, { a1: { a: ['C'] } });
  let drawn = 0;
  let refreshed = 0;
  A.setRenderer(() => { drawn++; });
  A.resetRefreshers();
  A.onRefresh(() => { refreshed++; });
  const se = S.session;
  await wait(40);
  A.setRenderer(() => {});
  assert.deepEqual([S.session?.answers, S.session?.idx, S.away], [{ a1: ['C'], a3: ['B'] }, 2, null]);
  assert.equal(S.session, se, 'the same session goes on (a dialog that waits still knows it)');
  assert.deepEqual([drawn, refreshed > 0], [0, true]);
  A.resetRefreshers();
});

test('the quiz page after a reload: finished elsewhere meanwhile says so once', async () => {
  const key = await begin();
  await wait(40);
  S.session = null;
  fake.attempt('phone', key, 93);
  await A.boot();
  await settle();
  assert.deepEqual([S.route.name, S.away], ['quiz', { kind: 'finished', key, recordId: 93 }]);
  await page('study');
  A.navigate({ name: 'quiz' });
  await settle();
  assert.equal(S.route.name, 'study');
});

// ---------------------------------------------------------------- submitting

test('submit: finished on the phone meanwhile: covered, no second record', async () => {
  const key = await begin();
  A.pick(q('a1'), 'A');
  fake.attempt('phone', key, 94);
  await A.submit();
  await settle();
  assert.deepEqual([S.away?.kind, count('/api/attempt'), S.route.name], ['finished', 0, 'quiz']);
});

test('submit takes in what the phone answered, and the seconds are those of the quiz even when it is left at once', async () => {
  const key = await begin(['a1', 'a2'], 'exam');
  A.pick(q('a1'), 'A');
  await wait(40);
  fake.other(key, { a2: { a: ['A'] } }, { elapsed: 200 });
  const done = A.submit();
  A.leaveQuiz();
  await done;
  await settle();
  const sent = calls.find((c) => c.path === '/api/attempt')!.body;
  assert.deepEqual((sent.results as Array<{ answer: unknown }>).map((r) => r.answer), [['A'], ['A']]);
  assert.ok((sent.seconds as number) < 100);
  assert.deepEqual([S.route.name, cards()], ['result', []]);

  const k2 = await begin(['a1', 'a2'], 'exam');
  A.pick(q('a1'), 'A');
  fake.other(k2, { a2: { a: ['B'] } }, { elapsed: 200 });
  await A.submit();
  await settle();
  const second = calls.filter((c) => c.path === '/api/attempt').at(-1)!.body;
  assert.deepEqual((second.results as Array<{ answer: unknown }>).map((r) => r.answer), [['A'], ['B']]);
  assert.equal(second.seconds, 200);
});

test('finished without a connection: it is finished here at once, never unfinished again, and on every device once the result arrives', async () => {
  const key = await begin();
  A.pick(q('a1'), 'A');
  A.checkAnswer(q('a1'));
  await wait(40);
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  await A.submit();
  await settle();
  assert.deepEqual([S.route.name, S.result?.unsaved?.state, storedSessionKey()], ['result', 'unsaved', null]);
  assert.equal(fake.rows.get(key)!.ended, null, 'the server does not know yet');
  await page('study');
  server.down.delete('/api/study/saved');
  await poll();
  assert.deepEqual(cards(), [], 'the server still lists it, but it is not unfinished here');
  await A.boot(); // a reload
  await settle();
  assert.deepEqual(cards(), []);
  confirms = [];
  await A.startExam([q('b1')], 'all', 'practice');
  assert.deepEqual(confirms, [], 'and nothing is asked about it');
  A.leaveQuiz();
  await settle();
  assert.equal(fake.rows.get(key)!.ended, null, 'nor is it given up for the next one');
  server.down.clear();
  await poll();
  await settle();
  assert.deepEqual([fake.rows.get(key)!.ended, cards().includes(key)], ['finished', false]);
  assert.deepEqual((calls.filter((c) => c.path === '/api/attempt').at(-1)!.body.results as Array<{ answer: unknown }>).map((r) => r.answer)[0], ['A']);
});

test('the result page that is still open turns to "saved" when the connection is back', async () => {
  const key = await begin();
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  await A.submit();
  await settle();
  assert.equal(S.result?.unsaved?.state, 'unsaved');
  server.down.clear();
  let drawn = 0;
  A.setRenderer(() => { drawn++; });
  fire('online');
  await settle();
  A.setRenderer(() => {});
  assert.deepEqual([S.result?.unsaved?.state, S.result?.recordId, fake.rows.get(key)!.ended, drawn > 0], ['saved', server.lastRecord, 'finished', true]);
});

test('finished without a connection while the storage is full: the answers stay as the saved copy', async () => {
  const key = await begin();
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  A.pick(q('a1'), 'A');
  const set = storage.setItem;
  storage.setItem = () => { throw new Error('QuotaExceededError'); };
  try {
    await A.submit();
    await settle();
    assert.deepEqual([S.result?.unsaved?.state, storedSessionKey()], ['unsaved', key]);
  } finally {
    storage.setItem = set;
  }
});

test('submit without the saved-session routes (they fail): submitted as before', async () => {
  const key = await begin();
  server.down.add('/api/study/saved');
  await A.submit();
  await settle();
  assert.deepEqual([S.result?.key, storedSessionKey()], [key, null]);
});

test('given up on the phone, but Finish was pressed here: the answers are saved', async () => {
  const key = await begin();
  A.pick(q('a1'), 'A');
  fake.discard('phone', key);
  await A.submit();
  await settle();
  assert.deepEqual([S.result?.key, count('/api/attempt'), S.away], [key, 1, null]);
});

test('after an own submit the next checks read nothing a second time', async () => {
  await begin();
  calls.length = 0;
  await A.submit();
  await settle();
  assert.deepEqual([count('/api/records'), count('/api/progress')], [1, 1]);
  await poll();
  await page('records');
  await page('study');
  assert.deepEqual([count('/api/records'), count('/api/progress')], [1, 1]);
});

// ---------------------------------------------------------------- the time is up

async function almostOver(): Promise<string> {
  const key = await begin(['a1', 'a2'], 'exam', 600);
  S.session!.base = 700;
  return key;
}

test('the time is up on the device that is not in use: the exam is not submitted', async () => {
  const key = await almostOver();
  fake.other(key, { a2: { a: ['C'] } }, { elapsed: 100 });
  A.examTick();
  assert.equal(A.isTimeUpShown(S.session!), true, 'locked at once');
  await wait(60);
  assert.deepEqual([S.away?.kind, count('/api/attempt'), S.route.name], ['moved', 0, 'quiz']);
  assert.equal(readCopy()!.state.elapsed, 100);
  assert.ok(!fake.rows.get(key)!.state!.timeUp, 'and the other device can go on');
  A.continueHere();
  await settle();
  assert.deepEqual([S.away, Math.floor(A.elapsed()), A.isTimeUpShown(S.session!)], [null, 100, false]);
});

test('the time is up and nobody went on elsewhere, or the server gives no answer: submitted', async () => {
  const a = await almostOver();
  A.examTick();
  await wait(60);
  assert.deepEqual([S.result?.key, S.result?.ended, count('/api/attempt')], [a, 'timeUp', 1]);
  await page('study');
  const b = await almostOver();
  server.down.add('/api/study/saved');
  A.examTick();
  await wait(80);
  assert.deepEqual([S.result?.key, S.result?.ended, count('/api/attempt')], [b, 'timeUp', 2]);
});

test('no answer at all when the time is up: the result page says that it is not saved, and the exam is not ended later from here', async () => {
  const key = await almostOver();
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  A.examTick();
  await wait(80);
  assert.deepEqual([S.result?.unsaved?.state, S.result?.ended, storedSessionKey()], ['unsaved', 'timeUp', key]);
  // (the save of a finished exam is normally tried three times; a late try would end the exam on the other device)
  assert.deepEqual([count('/api/attempt'), count('/api/study/saved', 'GET') >= 3], [1, true], 'asked again and again, saved once');
  fake.other(key, { a2: { a: ['C'] } }, { elapsed: 100 });
  server.down.clear();
  calls.length = 0;
  await page('study');
  await poll();
  const s = fake.rows.get(key)!;
  assert.deepEqual([count('/api/attempt'), s.ended, s.state?.elapsed, s.state?.timeUp ?? false], [0, null, 100, false]);
  assert.deepEqual([cards(), unfinishedList()[0]!.sv.elapsed], [[key], 100], 'it can be continued from where the other device is');
});

test('no answer at all when the time is up, and nobody goes on: finished here (no card), and sent by itself when the network is back', async () => {
  const key = await almostOver();
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  A.examTick();
  await wait(80);
  assert.deepEqual([S.result?.unsaved?.state, S.result?.unsaved?.auto, cards()], ['unsaved', true, []]);
  await page('study');
  A.navigate({ name: 'quiz' });
  await settle();
  assert.deepEqual([S.route.name, S.session], ['study', null], 'nothing to answer any more');
  server.down.delete('/api/attempt');
  calls.length = 0;
  await poll();
  assert.equal(count('/api/attempt'), 0, 'not before the server has said that nobody goes on');
  server.down.clear();
  await poll();
  await settle();
  assert.deepEqual([count('/api/attempt'), fake.rows.get(key)!.ended, cards(), storedSessionKey()], [1, 'finished', [], null]);
});

test('the same after another quiz has taken its place in this browser', async () => {
  const key = await almostOver();
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  A.examTick();
  await wait(80);
  await A.startExam([q('b1')], 'all', 'practice');
  assert.deepEqual(confirms, []);
  // What the cards of Exam & practice show at each draw: the results that wait, and the unfinished ones
  const drawn: Array<[number, number]> = [];
  A.setRenderer(() => { if (S.route.name === 'study') drawn.push([unsentResults().length, drawUnfinished().length]); });
  await page('study');
  assert.deepEqual(drawn.at(-1), [1, 1]);
  toasts.length = 0;
  fake.other(key, { a2: { a: ['C'] } }, { elapsed: 100 });
  server.down.clear();
  calls.length = 0;
  await poll();
  await settle();
  assert.deepEqual([count('/api/attempt'), fake.rows.get(key)!.ended], [0, null], 'the other device goes on with it');
  assert.deepEqual(mem.get('xexam.u7.unsent.v1'), undefined);
  await wait(5);
  A.setRenderer(() => {});
  assert.deepEqual([drawn.at(-1), cards().includes(key), toasts], [[0, 2], true, [t('home.unsent.goesOn')]], 'the line goes, and the exam is there to go on with');
});

test('waking up after the limit with a waiting answer, no network for a while: the exam goes on although the answer is sent during the question', async () => {
  const key = await begin(['a1', 'a2', 'a3'], 'exam', 600);
  await wait(40);
  server.down.add('/api/study/saved');
  server.down.add('/api/auth/state');
  A.pick(q('a1'), 'A');
  await wait(40);
  doc.visibilityState = 'hidden';
  fire('visibilitychange');
  await wait(5);
  fake.other(key, { a2: { a: ['C'] } }, { elapsed: 100 });
  nowAdd += 5_000_000;
  // The question about the time waits for its next try when the network is back; the regular check is faster and sends the answer
  let pauses = 0;
  setRetryPause(() => new Promise((r) => setTimeout(r, (pauses += 1) === 2 ? 40 : 120)));
  try {
    doc.visibilityState = 'visible';
    fire('visibilitychange');
    for (let i = 0; i < 50 && pauses < 3; i += 1) await wait(2);
    server.down.clear();
    await wait(400);
  } finally {
    setRetryPause(async () => {});
  }
  const s = fake.rows.get(key)!;
  assert.deepEqual([count('/api/attempt'), s.ended, s.state?.timeUp ?? false, Math.floor(A.elapsed())], [0, null, false, 100]);
  assert.deepEqual([S.away, S.session?.answers, A.isTimeUpShown(S.session!)], [null, { a1: ['A'], a2: ['C'] }, false]);
});

test('Save again on a time-up result while the exam goes on on another device: it is not ended from here', async () => {
  const key = await almostOver();
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  A.examTick();
  await wait(80);
  assert.equal(S.result?.unsaved?.state, 'unsaved');
  fake.other(key, { a2: { a: ['C'] } }, { elapsed: 100 });
  server.down.clear();
  calls.length = 0;
  await A.retryUnsavedResult();
  await settle();
  assert.deepEqual([count('/api/attempt'), fake.rows.get(key)!.ended, S.result, S.route.name], [0, null, null, 'study']);
  assert.deepEqual([cards(), unfinishedList()[0]!.sv.elapsed], [[key], 100]);
});

test('Save again on a time-up result that nobody went on with: saved', async () => {
  const key = await almostOver();
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  A.examTick();
  await wait(80);
  server.down.clear();
  calls.length = 0;
  await A.retryUnsavedResult();
  await settle();
  assert.deepEqual([count('/api/attempt'), S.result?.key, S.result?.unsaved?.state], [1, key, 'saved']);
});

/** A timed exam whose last request reached the server at 100 s, but the answer to it was lost */
const LOST: Record<string, () => Promise<void>> = {
  'an answer': async () => A.pick(q('a1'), 'A'),
  'a move to another question': async () => A.go(1),
  'only the clock': poll,
};
async function lastWriteLost(what: string): Promise<string> {
  const key = await begin(['a1', 'a2'], 'exam', 600);
  await wait(40);
  S.session!.base = 100;
  server.lost.add('POST /api/study/saved');
  const rev = fake.rows.get(key)!.rev;
  await LOST[what]!();
  await wait(100);
  assert.ok(fake.rows.get(key)!.rev > rev, 'the server has it');
  assert.ok(readCopy()!.rev < fake.rows.get(key)!.rev, 'and this device does not know');
  server.lost.clear();
  return key;
}
const NO_NET = ['/api/study/saved', '/api/attempt', '/api/auth/state'];

for (const what of Object.keys(LOST)) {
  for (const by of ['by itself', 'Save again']) {
    test(`the answer to the last request was lost (${what}), then the time runs out without a connection: the exam stays finished (${by})`, async () => {
      const key = await lastWriteLost(what);
      for (const p of NO_NET) server.down.add(p);
      S.session!.base = 700;
      A.examTick();
      await wait(80);
      assert.deepEqual([S.result?.key, S.result?.unsaved?.state], [key, 'unsaved']);
      server.down.clear();
      calls.length = 0;
      toasts.length = 0;
      if (by === 'Save again') await A.retryUnsavedResult();
      else fire('online');
      await wait(20);
      assert.deepEqual([count('/api/attempt'), fake.rows.get(key)!.ended, cards()], [1, 'finished', []]);
      assert.deepEqual([S.result?.key, S.result?.unsaved?.state, mem.get('xexam.u7.unsent.v1'), toasts], [key, 'saved', undefined, []]);
    });
  }

  test(`the answer to the last request was lost (${what}), and the network is back when the time runs out: the exam ends`, async () => {
    const key = await lastWriteLost(what);
    S.session!.base = 700;
    toasts.length = 0;
    A.examTick();
    await wait(80);
    assert.deepEqual([S.away, S.result?.key, S.result?.ended, count('/api/attempt'), toasts], [null, key, 'timeUp', 1, []]);
  });
}

for (const net of ['not back', 'back']) {
  test(`the answer to the last request was lost, then the phone went on (the network is ${net} when the time runs out): the exam goes on there`, async () => {
    const key = await lastWriteLost('an answer');
    fake.other(key, { a2: { a: ['C'] } }, { elapsed: 150 });
    if (net === 'not back') for (const p of NO_NET) server.down.add(p);
    S.session!.base = 700;
    A.examTick();
    await wait(80);
    assert.equal(count('/api/attempt'), net === 'back' ? 0 : 1, 'one try without a connection');
    calls.length = 0;
    server.down.clear();
    fire('online');
    await wait(20);
    const s = fake.rows.get(key)!;
    assert.deepEqual([count('/api/attempt'), s.ended, s.state?.elapsed, s.state?.timeUp ?? false], [0, null, 150, false]);
    assert.deepEqual(s.state?.answers, { a1: ['A'], a2: ['C'] });
  });
}

test('the same with an answer given in the last second, which goes out while the server is asked about the time', async () => {
  const key = await lastWriteLost('an answer');
  S.session!.base = 598;
  A.pick(q('a2'), 'C');
  S.session!.base = 700;
  toasts.length = 0;
  server.slow = [25];
  A.examTick();
  await wait(120);
  server.slow = [];
  assert.deepEqual([S.away, S.result?.key, S.result?.ended, count('/api/attempt'), toasts], [null, key, 'timeUp', 1, []]);
});

test('another window of this browser sends the result that waits: the line goes here too, and "Send now" has nothing to say', async () => {
  const key = await almostOver();
  for (const p of NO_NET) server.down.add(p);
  A.examTick();
  await wait(80);
  const drawn: number[] = [];
  A.setRenderer(() => { if (S.route.name === 'study') drawn.push(unsentResults().length + drawUnfinished().length); });
  await page('study');
  assert.equal(drawn.at(-1), 1);
  noteFinished(key);
  mem.delete('xexam.u7.unsent.v1');
  fire('storage', { key: 'xexam.u7.unsent.v1', newValue: null });
  await wait(5);
  A.setRenderer(() => {});
  assert.equal(drawn.at(-1), 0);
  toasts.length = 0;
  await A.sendUnsentNow();
  assert.deepEqual(toasts, []);
});

test('the phone was locked, the answer to the request sent then was lost, and the time ran out meanwhile: the exam ends, no time is given back', async () => {
  const key = await begin(['a1', 'a2'], 'exam', 600);
  await wait(40);
  S.session!.base = 100;
  A.pick(q('a1'), 'A');
  server.lost.add('POST /api/study/saved');
  doc.visibilityState = 'hidden';
  fire('visibilitychange');
  await wait(5);
  assert.deepEqual(fake.rows.get(key)!.state?.answers, { a1: ['A'] });
  server.lost.clear();
  nowAdd += 5_000_000;
  toasts.length = 0;
  doc.visibilityState = 'visible';
  fire('visibilitychange');
  await wait(80);
  assert.deepEqual([S.away, S.result?.key, S.result?.ended, count('/api/attempt'), toasts], [null, key, 'timeUp', 1, []]);
});

test('the exam of a page that was closed when its time had run out does not get time back from an older request of its own', async () => {
  const key = await lastWriteLost('an answer');
  for (const p of NO_NET) server.down.add(p);
  S.session!.base = 700;
  A.examTick();
  await wait(1);
  A.leaveQuiz();
  await settle();
  mem.delete('xexam.u7.unsent.v1');
  S.result = null;
  server.down.clear();
  await poll();
  const mine = unfinishedList().find((u) => u.sv.key === key);
  assert.ok(!mine || mine.sv.timed.timeUp, 'over, or only to be handed in');
});

test('continued from the phone, but nothing could be told: the exam ends here all the same, also after another quiz was started', async () => {
  const key = await begin(['a1', 'a2'], 'exam', 600);
  await wait(40);
  fake.other(key, { a2: { a: ['C'] } }, { elapsed: 100 });
  await poll();
  for (const p of NO_NET) server.down.add(p);
  A.continueHere();
  await settle();
  S.session!.base = 700;
  A.examTick();
  await wait(80);
  assert.equal(S.result?.unsaved?.state, 'unsaved');
  await A.startExam([q('b1')], 'all', 'practice');
  await settle();
  server.down.clear();
  calls.length = 0;
  await poll();
  await wait(20);
  assert.deepEqual([count('/api/attempt'), fake.rows.get(key)!.ended], [1, 'finished'], 'nobody has written it since');
});

test('"Send now" on an exam that goes on on another device: says so, and never "saved"', async () => {
  const key = await almostOver();
  server.down.add('/api/study/saved');
  server.down.add('/api/attempt');
  A.examTick();
  await wait(80);
  await page('study');
  fake.other(key, { a2: { a: ['C'] } }, { elapsed: 100 });
  server.down.clear();
  calls.length = 0;
  toasts.length = 0;
  await A.sendUnsentNow();
  await settle();
  assert.deepEqual([count('/api/attempt'), toasts, cards()], [0, [t('home.unsent.goesOn')], [key]]);
});

for (const waits of [true, false]) {
  test(`waking up after the limit, the first question fails and then the server is there (${waits ? 'an answer waits' : 'nothing waits'}): the overlay goes away and the exam goes on`, async () => {
    const key = await begin(['a1', 'a2', 'a3'], 'exam', 600);
    await wait(40);
    if (waits) server.down.add('/api/study/saved');
    A.pick(q('a1'), 'A');
    await wait(40);
    doc.visibilityState = 'hidden';
    fire('visibilitychange');
    await wait(5);
    fake.other(key, { a2: { a: ['C'] } }, { elapsed: 100 });
    nowAdd += 5_000_000;
    server.down.clear();
    server.down.add('GET /api/study/saved');
    server.down.add('/api/auth/state');
    const drawn: string[] = [];
    A.setRenderer(() => { if (S.route.name === 'quiz' && S.session) drawn.push(S.away ? 'covered' : A.isTimeUpShown(S.session) ? 'time up' : 'open'); });
    doc.visibilityState = 'visible';
    fire('visibilitychange');
    await wait(120);
    A.setRenderer(() => {});
    assert.deepEqual([drawn[0], drawn.at(-1)], ['time up', 'open'], drawn.join());
    const s = fake.rows.get(key)!;
    assert.deepEqual([count('/api/attempt'), s.ended, s.state?.elapsed, s.state?.timeUp ?? false], [0, null, 100, false]);
    assert.deepEqual([S.away, Math.floor(A.elapsed()), S.session?.answers], [null, 100, { a1: ['A'], a2: ['C'] }]);
  });
}

test('an option tapped right after coming back: the time in the background is not charged to the exam, here or elsewhere', async () => {
  const key = await begin(['a1', 'a2', 'a3'], 'exam', 3600);
  A.pick(q('a1'), 'A');
  await wait(40);
  doc.visibilityState = 'hidden';
  fire('visibilitychange');
  await settle();
  fake.other(key, { a2: { a: ['C'] } }, { elapsed: 300 });
  nowAdd += 3_300_000;
  doc.visibilityState = 'visible';
  fire('visibilitychange');
  A.pick(q('a3'), 'B');
  await wait(60);
  assert.deepEqual([S.away, Math.floor(A.elapsed()), fake.rows.get(key)!.state!.elapsed], [null, 300, 300]);
  assert.deepEqual(S.session?.answers, { a1: ['A'], a2: ['C'], a3: ['B'] });
});

test('the 30-minute notice comes again when the time that brought it did not count', async () => {
  await begin(['a1', 'a2'], 'exam', 3600);
  toasts.length = 0;
  S.session!.base = 3300;
  A.examTick();
  assert.deepEqual([S.session!.warned, toasts.length], [true, 1]);
  S.session!.base = 300;
  A.examTick();
  assert.deepEqual([S.session!.warned, toasts.length], [false, 1]);
  S.session!.base = 1801;
  A.examTick();
  A.examTick();
  assert.deepEqual([S.session!.warned, toasts.length], [true, 2], 'once');
});

test('the time in the background of an exam that nobody continued counts, as before', async () => {
  await begin(['a1', 'a2', 'a3'], 'exam', 3600);
  doc.visibilityState = 'hidden';
  fire('visibilitychange');
  await settle();
  nowAdd += 900_000;
  doc.visibilityState = 'visible';
  fire('visibilitychange');
  A.pick(q('a3'), 'B');
  await wait(60);
  A.pick(q('a2'), 'B');
  assert.deepEqual([Math.floor(A.elapsed()), readCopy()!.state.elapsed], [900, 900]);
});

test('the computer slept with a practice on screen: the clock stands still, and an answer right after waking up keeps it', async () => {
  const key = await begin();
  nowAdd += 30_000;
  A.pick(q('a1'), 'B');
  await wait(40);
  assert.equal(fake.rows.get(key)!.state!.elapsed, 30);
  nowAdd += 28_800_000;
  server.down.add('/api/study/saved');
  A.pick(q('a2'), 'B');
  await wait(40);
  assert.deepEqual([Math.floor(A.elapsed()), readCopy()!.state.elapsed], [30, 30]);
  doc.visibilityState = 'hidden';
  fire('visibilitychange');
  nowAdd += 3_600_000;
  doc.visibilityState = 'visible';
  fire('visibilitychange');
  A.pick(q('a3'), 'B');
  await wait(40);
  assert.deepEqual([Math.floor(A.elapsed()), readCopy()!.state.elapsed], [30, 30]);
});

test('a timed exam that is only read: the clock goes to the server with the regular check', async () => {
  const key = await begin(['a1', 'a2'], 'exam', 600);
  nowAdd += 21_000;
  await poll();
  assert.equal(fake.rows.get(key)!.state!.elapsed, 21);
  assert.equal(count('/api/study/saved', 'GET'), 0);
});

test('the time is up, finished on the phone already: covered', async () => {
  const key = await almostOver();
  fake.attempt('phone', key, 95);
  A.examTick();
  await wait(60);
  assert.deepEqual([S.away, count('/api/attempt')], [{ kind: 'finished', key, recordId: 95 }, 0]);
});

// ---------------------------------------------------------------- the other digests

test('studied on another device: the dashboard asks again; in the quiz nothing is read until it is left', async () => {
  await page('home');
  dash.ensureDashboard();
  await settle();
  const before = count('/api/dashboard');
  A.setRenderer(() => dash.ensureDashboard());
  server.study = 's3';
  await poll();
  A.setRenderer(() => {});
  assert.equal(count('/api/dashboard'), before + 1);
  await begin();
  calls.length = 0;
  server.study = 's4';
  await poll();
  assert.equal(count('/api/records'), 0);
  A.leaveQuiz();
  await settle();
  assert.equal(count('/api/records'), 1);
});

test('settings changed on another device: the look and the language follow, the open quiz keeps its question language', async () => {
  await begin();
  Object.assign(settings, { theme: 'dark', uiLang: 'zh', questionLang: 'ja' });
  server.prefs = 'p2';
  let drawn = 0;
  A.setRenderer(() => { drawn++; });
  await poll();
  await poll();
  A.setRenderer(() => {});
  assert.deepEqual([S.settings.theme, S.settings.uiLang, root.dataset.theme, S.session?.lang, drawn], ['dark', 'zh', 'dark', 'en', 1]);
  assert.equal(count('/api/settings', 'GET'), 1);
  // a change of this page: at most one quiet look, and nothing is drawn for it
  await updateSettings({ theme: 'light', uiLang: 'en', questionLang: 'en' }, () => {});
  A.setRenderer(() => { drawn++; });
  await poll();
  await poll();
  A.setRenderer(() => {});
  assert.deepEqual([S.settings.theme, drawn, count('/api/settings', 'GET')], ['light', 1, 2]);
});

test('the settings are not read over a change that is on its way', async () => {
  server.down.add('POST /api/settings');
  const p = updateSettings({ theme: 'dark' }, () => {}).catch(() => {});
  server.prefs += 'x';
  A.checkSession('poll');
  assert.equal(S.settings.theme, 'dark');
  await p;
  await settle();
  assert.equal(S.settings.theme, 'light', 'the change failed and went back');
});

test('a poll in the quiz does not read the question banks; the next page change does', async () => {
  await begin();
  server.library = 'L2';
  await poll();
  assert.equal(count('/api/bank'), 0);
  A.leaveQuiz();
  await settle();
  assert.equal(count('/api/bank'), 1);
});

test('an older server without the digests: nothing is read again', async () => {
  server.digests = false;
  await page('about');
  await page('study');
  await poll();
  assert.deepEqual([count('/api/study/saved'), count('/api/records'), count('/api/settings')], [0, 0, 0]);
});

test('the sign-in ran out in the quiz, the phone went on, then the same person signs in again: the newest state, nothing lost', async () => {
  const key = await begin();
  await wait(40);
  server.down.add('/api/study/saved');
  A.pick(q('a1'), 'A');
  signedIn = false;
  await poll();
  assert.equal(S.authView, 'signin');
  server.down.clear();
  fake.other(key, { a2: { a: ['C'] } }, { idx: 1, elapsed: 70 });
  signedIn = true;
  await A.signIn('demo', 'made-up');
  await settle();
  assert.deepEqual([S.authView, S.route.name, S.away, S.session?.key], [null, 'quiz', null, key]);
  assert.deepEqual(S.session?.answers, { a1: ['A'], a2: ['C'] });
  assert.deepEqual(fake.rows.get(key)!.state!.answers, { a1: ['A'], a2: ['C'] });
});

test('signing out: the last answers go out first, the copy of this browser stays', async () => {
  const key = await begin();
  A.pick(q('a1'), 'A');
  server.down.add('/api/auth/logout');
  await A.signOut();
  assert.deepEqual(fake.rows.get(key)!.state!.answers, { a1: ['A'] });
  assert.equal(storedSessionKey(), key);
  assert.equal(S.authView, null, 'the sign-out itself failed: everything goes on');
});

test('an administrator\'s page is not drawn again for the time of the last AI service report', async () => {
  let seen = 100;
  G.fetch = ((usual) => async (url: string, init?: { method?: string; body?: string }) => {
    const r = await (usual as (u: string, i?: unknown) => Promise<Response>)(url, init);
    if (!String(url).startsWith('/api/auth/state')) return r;
    const b = (await r.json()) as Json;
    seen += 25;
    return new Response(JSON.stringify({ ...b, aiService: { connected: true, stopped: false, lastSeen: seen, version: '1', enabled: true, link: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  })(G.fetch);
  await poll();
  let drawn = 0;
  A.setRenderer(() => { drawn++; });
  await poll();
  await poll();
  A.setRenderer(() => {});
  assert.deepEqual([drawn, S.aiService?.lastSeen], [0, seen]);
});
