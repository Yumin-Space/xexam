// v3.5: the actions run for real (sign-in, page changes, submitting, refreshing) against a stubbed server and the few browser
// objects they touch; there is no DOM here, so nothing is drawn. Checked: which quiz a finished save clears, what is ignored
// while a result is being saved, when a failed refresh is tried again, and how often each route is asked.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

import type { ResultState, Session } from './store.ts';

// The components import their style sheets (vite bundles them)
registerHooks({
  load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)),
});

// ---------------------------------------------------------------- the browser objects

const mem = new Map<string, string>();
const storage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
};
const listeners = new Map<string, Array<(e: unknown) => void>>();
const listen = (type: string, fn: (e: unknown) => void): void => void listeners.set(type, [...(listeners.get(type) ?? []), fn]);
const setHash = (h: string): void => {
  if (loc._h === h) return;
  loc._h = h;
  queueMicrotask(() => listeners.get('hashchange')?.forEach((f) => f({})));
};
const loc = {
  _h: '#/study',
  get hash(): string { return loc._h; },
  set hash(h: string) { setHash(h); },
  replace: (h: string) => setHash(h),
  reload: () => { throw new Error('unexpected reload'); },
};
const toasts: string[] = [];
const toastEl = { set textContent(v: string) { toasts.push(v); }, classList: { add: () => {}, remove: () => {} } };
const root = { dataset: {}, style: { setProperty: () => {}, getPropertyValue: () => '' }, classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false } };
const G = globalThis as unknown as Record<string, unknown>;
const define = (k: string, value: unknown): void => void Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
define('localStorage', storage);
define('sessionStorage', storage);
define('location', loc);
define('history', { state: null, length: 1, replaceState: (_s: unknown, _t: string, url?: string) => { if (url) loc._h = url; }, go: () => {} });
define('document', {
  documentElement: root, visibilityState: 'visible', body: null, activeElement: null, addEventListener: () => {},
  querySelector: () => null, querySelectorAll: () => [], getElementById: (id: string) => (id === 'toast' ? toastEl : null),
  // No showModal: `ask` falls back to window.confirm
  createElement: () => ({ style: {}, setAttribute: () => {}, append: () => {}, remove: () => {} }),
});
define('window', globalThis);
let confirms: string[] = [];
G.confirm = (text: string) => { confirms.push(text); return true; };
G.scrollTo = () => {};
G.addEventListener = listen;
G.removeEventListener = () => {};

// ---------------------------------------------------------------- the server

type Json = Record<string, unknown>;
type Answer = { status?: number; body: unknown };
const user = { id: 7, username: 'demo@example.com', displayName: 'Demo', role: 'user', mustChangePassword: false, needsName: false, canManageBanks: false, canDownloadBanks: false, aiAllowed: false };
const question = (id: string, bank = 1, sheet = 'S1', kind = 'single'): Json => ({
  id, bank, sheet, row: 1, kind, tag: '', stem: `Sample ${id}`, options: kind === 'hotspot' ? [] : [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }],
  items: kind === 'hotspot' ? [{ text: 'x', choices: ['Yes', 'No'] }, { text: 'y', choices: ['Yes', 'No'] }] : [], answer: kind === 'hotspot' ? [0, 1] : ['A'],
  translation: '', zh: null, explanation: '', mnemonic: '', note: '',
});
const server = {
  library: 'L1', categories: 'C1', version: '1.0',
  questions: [question('a1'), question('a2'), question('b1', 2, 'S1'), question('b2', 2, 'S2')],
  /** One-off or lasting answers of a route instead of the usual one */
  override: new Map<string, (n: number, body: Json) => Answer | Promise<Answer> | null>(),
};
const calls: Array<{ path: string; body: Json }> = [];
const count = (path: string): number => calls.filter((c) => c.path === path).length;
const progress = (n = 0): Json => ({ stats: {}, history: [], marker: n });
const bankList = (): Json => ({
  banks: [...new Set(server.questions.map((q) => q.bank as number))].map((id) => ({ id, name: `Bank ${id}`, sheets: [], total: 2 })), categories: [{ id: 1, name: server.categories }],
});
function answerOf(path: string): Answer {
  switch (path) {
    case '/api/auth/state': return { body: { user, library: server.library, categories: server.categories, logVisits: false, session: null } };
    case '/api/info': return { body: { version: server.version, arch: 'x', canShutdown: false } };
    case '/api/bank': return { body: { file: '', mtime: '', error: '', sheets: [], questions: server.questions } };
    case '/api/banks': return { body: bankList() };
    case '/api/progress': return { body: progress() };
    case '/api/records': return { body: { records: [], retention: 500 } };
    case '/api/dashboard': return { body: {} };
    case '/api/settings': return { body: { theme: 'system', uiLang: 'en', autoAdvance: false, questionLang: 'en', answerFx: true, push: false, tz: 'auto' } };
    case '/api/attempt': return { body: { ...progress(1), recordId: 41, notCounted: [] } };
    default: return { body: { ok: true } };
  }
}
G.fetch = async (url: string, init?: { body?: string }): Promise<Response> => {
  const path = String(url).split('?')[0]!;
  const body = init?.body ? (JSON.parse(init.body) as Json) : {};
  calls.push({ path, body });
  const a = (await server.override.get(path)?.(count(path), body)) ?? answerOf(path);
  return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'Content-Type': 'application/json' } });
};
const refuse = (status: number): Answer => ({ status, body: { error: 'test' } });

/** Lets every pending answer and page change through */
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
/** Holds the answer of a route until `open` is called */
function gate(path: string): { open: (a?: Answer) => Promise<void> } {
  let release: (a: Answer | null) => void = () => {};
  const held = new Promise<Answer | null>((r) => { release = r; });
  server.override.set(path, () => held as Promise<Answer>);
  return { open: async (a) => { server.override.delete(path); release(a ?? null); await settle(); } };
}

const A = await import('./actions.ts');
const { S } = await import('./store.ts');
const { clearSaved, loadSaved, storedSessionKey } = await import('./session-storage.ts');
const { unsentResults } = await import('./unsent-results.ts');
const dash = await import('./dashboard.ts');
const { installAppNav, noteBackState, resetAppBackForTest } = await import('./app-back.ts');
const { setRetryPause } = await import('../api/client.ts');
const { t } = await import('../i18n/index.ts');
type Question = NonNullable<typeof S.bank>['questions'][number];
setRetryPause(async () => {});

const q = (id: string): Question => S.bank!.questions.find((x) => x.id === id)!;
const page = async (name: 'study' | 'records' | 'home' | 'about'): Promise<void> => { A.navigate({ name }); await settle(); };
/** Starts an exam, answers its first question and returns its key */
async function startAndAnswer(ids: string[], key = 'A'): Promise<string> {
  A.startSession(ids.map(q), 'all');
  await settle();
  A.pick(q(ids[0]!), key);
  return S.session!.key;
}

await A.boot();
await settle();
const startCalls = calls.map((c) => c.path);

beforeEach(async () => {
  server.override.clear();
  S.session = null;
  S.result = null;
  await page('study');
  mem.delete('xexam.u7.session.v1');
  mem.delete('xexam.u7.unsent.v1');
  toasts.length = 0;
  confirms = [];
  calls.length = 0;
});

// ---------------------------------------------------------------- PF-7: the start

test('the start asks for the sign-in state, the server info and the records once', () => {
  assert.equal(S.phase, 'ready');
  for (const p of ['/api/auth/state', '/api/info', '/api/records', '/api/bank']) {
    assert.equal(startCalls.filter((x) => x === p).length, 1, p);
  }
  assert.equal(S.info.version, '1.0');
});

test('the first dashboard after a load uses its records; every later visit reads them again', async () => {
  await A.loadAll();
  calls.length = 0;
  dash.ensureDashboard();
  await settle();
  assert.deepEqual([count('/api/dashboard'), count('/api/records')], [1, 0]);
  await page('home');
  await page('study');
  calls.length = 0;
  dash.ensureDashboard();
  await settle();
  assert.deepEqual([count('/api/dashboard'), count('/api/records')], [1, 1]);
});

test('a page change between the load and the dashboard makes it read the records', async () => {
  await A.loadAll();
  await page('home');
  await page('study');
  calls.length = 0;
  dash.ensureDashboard();
  await settle();
  assert.equal(count('/api/records'), 1);
  await page('home');
});

test('loadAll reads the server info only when the start could not', async () => {
  await A.loadAll();
  assert.equal(count('/api/info'), 0);
  S.info = { version: '', arch: '', canShutdown: false };
  await A.loadAll();
  assert.equal(count('/api/info'), 1);
  assert.equal(S.info.version, '1.0');
});

// ---------------------------------------------------------------- FE-01: a finished save clears only its own quiz

test('a normal submit clears the saved exam and opens the result', async () => {
  const key = await startAndAnswer(['a1', 'a2']);
  assert.equal(storedSessionKey(), key);
  await A.submit();
  await settle();
  assert.equal(storedSessionKey(), null);
  assert.equal(S.session, null);
  assert.equal(S.result?.key, key);
  assert.equal(S.result?.recordId, 41);
  assert.equal(S.route.name, 'result');
});

test('"Save again" on exam A keeps exam B that was saved for later', async () => {
  server.override.set('/api/attempt', () => refuse(500));
  const a = await startAndAnswer(['a1', 'a2']);
  await A.submit();
  await settle();
  const result = S.result;
  assert.equal(result?.key, a);
  assert.equal(result?.unsaved?.state, 'unsaved');
  assert.deepEqual([storedSessionKey(), unsentResults().map((x) => x.key)], [null, [a]], 'finished: only the request waits');

  const b = await startAndAnswer(['b1', 'b2'], 'B');
  A.leaveQuiz();
  await settle();
  assert.equal(S.session, null);
  assert.equal(storedSessionKey(), b);

  server.override.clear();
  await A.retryUnsavedResult();
  await settle();
  assert.equal(result?.unsaved?.state, 'saved');
  assert.equal(calls.filter((c) => c.path === '/api/attempt').at(-1)?.body.key, a);
  assert.equal(storedSessionKey(), b);
  assert.deepEqual(loadSaved(S.bank)?.answers, { b1: ['B'] });
});

test('the server had this quiz already with other answers: the saved record is shown with one line, not the answers of this page', async () => {
  installAppNav({ route: () => S.route, ready: () => true, authView: () => false, gate: () => false, go: () => {}, leaveQuiz: () => {} });
  A.setRenderer(noteBackState);
  try {
    const first = (): Answer => ({ body: { ...progress(2), duplicate: true, differs: true, recordId: 33 } });
    server.override.set('/api/attempt', first);
    // submit
    await startAndAnswer(['a1', 'a2']);
    await A.submit();
    await settle();
    assert.deepEqual([S.route, S.result, storedSessionKey(), toasts], [{ name: 'record', id: 33 }, null, null, [t('result.firstCounts.exam')]]);
    const p = S.progress as unknown as Json;
    assert.deepEqual([p.marker, 'duplicate' in p, 'differs' in p], [2, false, false]);
    // "Save again"
    server.override.set('/api/attempt', () => refuse(500));
    A.startSession([q('a1')], 'all', 'practice');
    await settle();
    await A.submit();
    await settle();
    toasts.length = 0;
    server.override.set('/api/attempt', first);
    await A.retryUnsavedResult();
    await settle();
    assert.deepEqual([S.route.name, S.result, unsentResults(), toasts], ['record', null, [], [t('result.firstCounts.practice')]]);
    // sent by itself, the person is somewhere else: only said
    await finishedUnsaved();
    server.override.set('/api/attempt', first);
    toasts.length = 0;
    await page('about');
    assert.deepEqual([S.route.name, S.result, unsentResults(), toasts], ['about', null, [], [t('result.firstCounts.exam')]]);
    // the same answers again (the first answer was lost) are an ordinary save
    server.override.set('/api/attempt', () => ({ body: { ...progress(2), duplicate: true, recordId: 34 } }));
    toasts.length = 0;
    const key = await startAndAnswer(['a1']);
    await A.submit();
    await settle();
    assert.deepEqual([S.route.name, (S.result as { key: string } | null)?.key, toasts], ['result', key, []]);
  } finally {
    A.setRenderer(() => {});
    resetAppBackForTest();
  }
});

test('a result that is sent later says how long ago the quiz was finished', async () => {
  const a = await finishedUnsaved();
  const now = Date.now;
  Date.now = () => now() + 7_200_000;
  try {
    server.override.clear();
    calls.length = 0;
    await page('about');
  } finally {
    Date.now = now;
  }
  const sent = calls.find((c) => c.path === '/api/attempt')!.body;
  assert.deepEqual([sent.key, sent.finishedAt, sent.ask], [a, undefined, undefined]);
  assert.ok(Math.abs((sent.ago as number) - 7200) <= 2, String(sent.ago));
});

test('an older result that hangs does not hold up the one that is finished now', async () => {
  await finishedUnsaved();
  const old = gate('/api/attempt');
  await page('about');
  assert.equal(count('/api/attempt'), 1, 'the older one is on its way');
  const b = await startAndAnswer(['b1']);
  const done = A.submit();
  await settle();
  server.override.set('/api/attempt', () => null);
  await done;
  await settle();
  assert.deepEqual([S.result?.key, S.result?.unsaved], [b, undefined]);
  await old.open();
});

test('a quiz never has more questions than one record can hold', async () => {
  A.startSession(Array.from({ length: 10_001 }, (_, i) => ({ ...q('a1'), id: `x${i}` })), 'retry', 'practice');
  await settle();
  assert.equal(S.session?.qs.length, 10_000);
});

test('"Send now" says whether it worked', async () => {
  await finishedUnsaved();
  await page('study');
  toasts.length = 0;
  const run = A.sendUnsentNow();
  assert.equal(A.isSendingUnsent(), true);
  await run;
  assert.deepEqual([toasts, A.isSendingUnsent(), unsentResults().length], [[t('home.unsent.failed')], false, 1]);
  server.override.clear();
  await A.sendUnsentNow();
  assert.deepEqual([toasts.at(-1), unsentResults()], [t('result.unsaved.done'), []]);
});

test('"Send now" while a try that had begun before is about to fail: tried once more before anything is said', async () => {
  await finishedUnsaved();
  const old = gate('/api/attempt');
  await page('study');
  toasts.length = 0;
  const run = A.sendUnsentNow();
  await settle();
  assert.equal(count('/api/attempt'), 1);
  await old.open(refuse(429));
  await run;
  assert.deepEqual([toasts, unsentResults()], [[t('result.unsaved.done')], []]);
});

for (const status of [400, 409]) {
  test(`"Send now" on a result that the server refuses for good (${status}): the reason stays, nothing says "saved"`, async () => {
    await finishedUnsaved();
    await page('study');
    toasts.length = 0;
    server.override.set('/api/attempt', () => refuse(status));
    await A.sendUnsentNow();
    await settle();
    assert.deepEqual([toasts.length, toasts.includes(t('result.unsaved.done')), unsentResults()], [1, false, []]);
  });
}

test('"Send now" on a quiz that was finished elsewhere with other answers: the explanation stays', async () => {
  await finishedUnsaved();
  await page('study');
  toasts.length = 0;
  server.override.set('/api/attempt', () => ({ body: { ...progress(2), duplicate: true, differs: true, recordId: 33 } }));
  await A.sendUnsentNow();
  await settle();
  assert.equal(toasts.length, 1);
  assert.ok([t('result.firstCounts.exam'), t('result.firstCounts.practice')].includes(toasts[0]!));
});

test('the address of a quiz whose result waits for the network does not open it again', async () => {
  const a = await finishedUnsaved();
  mem.set('xexam.u7.session.v1', JSON.stringify({ v: 1, ids: ['a1'], answers: {}, key: a, startedAt: 1_700_000_000 }));
  A.navigate({ name: 'quiz' });
  await settle();
  assert.deepEqual([S.route.name, S.session], ['study', null]);
});

// ---------------------------------------------------------------- the start fails

test('a start that fails in the middle of an exam keeps its address; the network coming back tries again, once, and the exam is open', async () => {
  const a = await startAndAnswer(['a1', 'a2']);
  S.session = null;
  server.override.set('/api/progress', () => refuse(500));
  await A.boot();
  await settle();
  assert.deepEqual([S.phase, S.route.name, loc.hash], ['fatal', 'quiz', '#/quiz']);
  listeners.get('online')?.forEach((f) => f({}));
  await settle();
  assert.deepEqual([S.phase, loc.hash], ['fatal', '#/quiz'], 'still failing: still the error page');
  server.override.clear();
  calls.length = 0;
  for (const type of ['online', 'focus']) listeners.get(type)?.forEach((f) => f({}));
  await settle();
  const open = S.session as Session | null;
  assert.deepEqual([S.phase, S.route.name, open?.key, open?.answers], ['ready', 'quiz', a, { a1: ['A'] }]);
  assert.equal(count('/api/progress'), 1, 'one retry');
});

test('the start draws what arrives in the background together', async () => {
  let drawn = 0;
  A.setRenderer(() => { drawn++; });
  A.renderSoon();
  A.renderSoon();
  await new Promise((r) => setTimeout(r, 160));
  assert.equal(drawn, 1);
  A.renderSoon();
  A.render();
  await new Promise((r) => setTimeout(r, 160));
  A.setRenderer(() => {});
  assert.equal(drawn, 2, 'a draw in between has shown it');
});

test('the warning before an administrator\'s sign-in ends: from the seconds left, whatever the text of the server says; once per end', async () => {
  const session = (hardEndsAt: string, hardEndsIn?: number): void => void server.override.set('/api/auth/state', () => ({
    body: { user, library: server.library, categories: server.categories, logVisits: false, session: { rule: 'admin', idleSecs: 1, hardEndsAt, ...(hardEndsIn == null ? {} : { hardEndsIn }) } },
  }));
  const soon = (n: number): string => t('auth.hardSoon', { n });
  session('2001-01-01 00:00:00');
  await page('about');
  assert.deepEqual(toasts, [], 'an older server does not say how much is left');
  session('2001-01-01 00:00:00', 7200);
  await page('study');
  assert.deepEqual(toasts, []);
  session('2001-01-01 00:00:00', 290);
  await page('about');
  await page('study');
  assert.deepEqual(toasts, [soon(5)]);
  session('2001-01-02 00:00:00', 540);
  await page('about');
  assert.deepEqual(toasts, [soon(5), soon(9)]);
  server.override.clear();
  await page('study');
});

test('"Save again" without another quiz clears the saved copy', async () => {
  server.override.set('/api/attempt', () => refuse(500));
  await startAndAnswer(['a1']);
  await A.submit();
  await settle();
  server.override.clear();
  await A.retryUnsavedResult();
  assert.equal(storedSessionKey(), null);
});

test('"Save again" refused because the questions are gone (409) keeps exam B too', async () => {
  server.override.set('/api/attempt', () => refuse(500));
  await startAndAnswer(['a1']);
  await A.submit();
  await settle();
  const b = await startAndAnswer(['b1']);
  A.leaveQuiz();
  await settle();
  server.override.set('/api/attempt', () => refuse(409));
  await A.retryUnsavedResult();
  await settle();
  assert.equal(S.result?.unsaved, undefined);
  assert.equal(storedSessionKey(), b);
});

/**
 * Exam A is finished, but the server does not save it; its result page is open. 503 (it works another time): the request is kept
 * and the exam is over. 400 (refused for good): its answers stay as the saved copy
 */
async function finishedUnsaved(status: 503 | 400 = 503): Promise<string> {
  server.override.set('/api/attempt', () => refuse(status));
  const a = await startAndAnswer(['a1', 'a2']);
  await A.submit();
  await settle();
  assert.equal(S.result?.unsaved?.state, 'unsaved');
  assert.deepEqual([storedSessionKey(), unsentResults().map((x) => x.key)], status === 503 ? [null, [a]] : [a, []]);
  calls.length = 0;
  confirms = [];
  return a;
}
const sentKeys = (): unknown[] => calls.filter((c) => c.path === '/api/attempt').map((c) => c.body.key);

test('an exam that could not be saved survives starting another one: nothing is asked, it is sent once, both records exist', async () => {
  const a = await finishedUnsaved();
  await A.startExam(['b1', 'b2'].map(q), 'all');
  await settle();
  assert.deepEqual(confirms, [], 'nothing is lost, so nothing is asked');
  const b = S.session!.key;
  assert.notEqual(b, a);
  assert.equal(storedSessionKey(), b);
  assert.deepEqual(unsentResults().map((x) => x.key), [a]);

  server.override.clear();
  calls.length = 0;
  A.pick(q('b1'), 'A');
  A.leaveQuiz();
  await settle();
  await page('records');
  await page('home');
  assert.deepEqual(sentKeys(), [a], 'sent once, with the next page change');
  assert.deepEqual(unsentResults(), []);
  assert.equal(storedSessionKey(), b, 'the exam in progress is untouched');

  A.resumeSession();
  await settle();
  await A.submit();
  await settle();
  assert.deepEqual(sentKeys(), [a, b]);
  assert.equal(S.result?.key, b);
});

test('another saved exam is still asked about before it is replaced', async () => {
  await startAndAnswer(['a1']);
  A.leaveQuiz();
  await settle();
  await A.startExam([q('b1')], 'all');
  assert.equal(confirms.length, 1);
  assert.deepEqual(unsentResults(), []);
});

test('an unsaved exam that was discarded is not sent when another one starts', async () => {
  await finishedUnsaved(400);
  clearSaved(); // Discard on Exam & practice
  server.override.clear();
  await A.startExam([q('b1')], 'all');
  await page('home');
  assert.deepEqual(unsentResults(), []);
  assert.deepEqual(sentKeys(), []);
});

test('an unsaved exam that was opened again is an exam in progress: its first answers are never sent', async () => {
  for (const open of [A.resumeSession, () => A.navigate({ name: 'quiz' })]) {
    const a = await finishedUnsaved(400);
    open();
    await settle();
    assert.equal(S.session?.key, a);
    assert.equal(S.result, null);
    A.pick(q('a2'), 'A');
    A.leaveQuiz();
    await settle();
    server.override.clear();
    await A.startExam([q('b1')], 'all');
    assert.equal(confirms.length, 1, 'its answers would be lost: asked');
    await page('home');
    assert.deepEqual(unsentResults(), []);
    assert.deepEqual(sentKeys(), []);
    S.session = null;
    await page('study');
  }
});

test('the result that turned to saved does not redraw the exam that is open by then', async (ctx) => {
  await finishedUnsaved();
  server.override.clear();
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  await A.retryUnsavedResult();
  const R = S.result!;
  assert.equal(R.unsaved?.state, 'saved');
  await A.startExam([q('b1')], 'all');
  await settle();
  assert.equal(S.route.name, 'quiz');
  let drawn = 0;
  A.setRenderer(() => { drawn++; });
  ctx.mock.timers.tick(4000);
  A.setRenderer(() => {});
  assert.equal(R.unsaved, undefined);
  assert.equal(drawn, 0);
});

test('a slow save that ends while another exam is open leaves that exam alone', async () => {
  await startAndAnswer(['a1', 'a2']);
  const g = gate('/api/attempt');
  const done = A.submit();
  await settle();
  A.leaveQuiz();
  await settle();
  const b = await startAndAnswer(['b1', 'b2'], 'B');
  await g.open();
  await done;
  await settle();
  assert.equal(S.session?.key, b);
  assert.equal(S.route.name, 'quiz');
  assert.equal(S.result, null);
  assert.equal(storedSessionKey(), b);
  assert.equal((S.progress as unknown as Json).marker, 1, 'the saved result still counts');
  assert.equal(count('/api/records'), 1);
  // B can still be answered and submitted
  A.pick(q('b2'), 'A');
  assert.deepEqual(S.session?.answers, { b1: ['B'], b2: ['A'] });
  await A.submit();
  await settle();
  assert.equal((S.result as ResultState | null)?.key, b);
});

/** Finishes exam A with a slow save, opens exam B meanwhile and lets A's save fail; returns both keys */
async function failedBehind(answer: Answer = refuse(500)): Promise<{ a: string; b: string }> {
  const a = await startAndAnswer(['a1', 'a2']);
  const g = gate('/api/attempt');
  const done = A.submit();
  await settle();
  A.leaveQuiz();
  await settle();
  const b = await startAndAnswer(['b1'], 'B');
  await g.open(answer);
  await done;
  await settle();
  return { a, b };
}
const UNSENT = 'xexam.u7.unsent.v1';

test('a slow save that fails while another exam is open is kept on this device, says so, and is sent when that exam is left', async () => {
  const { a, b } = await failedBehind();
  assert.equal(S.session?.key, b);
  assert.equal(S.route.name, 'quiz');
  assert.equal(S.result, null);
  assert.deepEqual(toasts, [t('result.unsaved.auto')]);
  assert.equal(storedSessionKey(), b);
  assert.equal(JSON.parse(mem.get(UNSENT)!)[0].key, a, 'survives a reload');
  const first = calls.find((c) => c.path === '/api/attempt')!.body;
  A.leaveQuiz();
  await settle();
  assert.deepEqual(sentKeys(), [a, a]);
  assert.deepEqual(calls.filter((c) => c.path === '/api/attempt').at(-1)!.body, first, 'the same request');
  assert.equal(mem.has(UNSENT), false);
  assert.equal((S.progress as unknown as Json).marker, 1);
  assert.equal(count('/api/records'), 1);
  assert.deepEqual(loadSaved(S.bank)?.answers, { b1: ['B'] }, 'B is still saved for later');
  await page('records');
  assert.equal(count('/api/attempt'), 2, 'sent once');
});

test('finishing the other exam sends both, and its own result is the one shown', async () => {
  const { a, b } = await failedBehind();
  await A.submit();
  await settle();
  assert.deepEqual(sentKeys(), [a, b, a]);
  assert.equal(S.result?.key, b);
  assert.equal(S.result?.unsaved, undefined);
  assert.equal(S.route.name, 'result');
  assert.deepEqual(unsentResults(), []);
});

test('the network stays down while the other exam is finished too: nothing is lost, both are sent later', async () => {
  const { a, b } = await failedBehind();
  server.override.set('/api/attempt', () => refuse(500));
  await A.submit();
  await settle();
  assert.equal(S.result?.key, b);
  assert.equal(S.result?.unsaved?.state, 'unsaved');
  assert.equal(storedSessionKey(), null);
  assert.deepEqual(unsentResults().map((x) => x.key), [a, b]);
  server.override.clear();
  calls.length = 0;
  await A.retryUnsavedResult();
  await page('records');
  assert.deepEqual(sentKeys(), [b, a]);
  assert.equal(storedSessionKey(), null);
  assert.deepEqual(unsentResults(), []);
});

test('a kept result is sent after a reload', async () => {
  const { a } = await failedBehind();
  S.session = null;
  calls.length = 0;
  await A.boot();
  await settle();
  assert.deepEqual(sentKeys(), [a]);
  assert.equal(mem.has(UNSENT), false);
});

test('a kept result whose questions are gone is dropped and says why', async () => {
  await failedBehind();
  toasts.length = 0;
  server.override.set('/api/attempt', () => refuse(409));
  A.leaveQuiz();
  await settle();
  assert.deepEqual(unsentResults(), []);
  assert.equal(toasts.length, 1);
  calls.length = 0;
  await page('records');
  assert.equal(count('/api/attempt'), 0);
});

test('signed out during a slow save with another exam open: the result is kept and sent after signing in', async () => {
  const { a } = await failedBehind(refuse(401));
  assert.equal(S.authView, 'signin');
  assert.deepEqual(unsentResults().map((x) => x.key), [a]);
  S.authView = null;
  A.leaveQuiz();
  await settle();
  assert.deepEqual(sentKeys(), [a, a]);
  assert.deepEqual(unsentResults(), []);
});

test('another tab saved its exam meanwhile: the result on screen turns to saved when it is sent by itself', async () => {
  const a = await startAndAnswer(['a1']);
  mem.set('xexam.u7.session.v1', JSON.stringify({ v: 1, ids: ['b1'], answers: { b1: ['B'] }, key: 'f'.repeat(32), startedAt: 1_700_000_000 }));
  server.override.set('/api/attempt', (n) => (n === 1 ? refuse(500) : null) as Answer);
  await A.submit();
  await settle();
  assert.deepEqual(sentKeys(), [a, a]);
  assert.equal(S.result?.unsaved?.state, 'saved');
  assert.equal(S.result?.recordId, 41);
  assert.equal(storedSessionKey(), 'f'.repeat(32));
});

test('a slow save refused with 409 while another exam is open stays on that exam', async () => {
  await startAndAnswer(['a1']);
  const g = gate('/api/attempt');
  const done = A.submit();
  await settle();
  A.leaveQuiz();
  await settle();
  const b = await startAndAnswer(['b1']);
  await g.open(refuse(409));
  await done;
  await settle();
  assert.equal(S.session?.key, b);
  assert.equal(S.route.name, 'quiz');
  assert.equal(storedSessionKey(), b);
  assert.equal(toasts.length, 1);
});

test('the same exam left and continued during its save ends on the result page', async () => {
  const a = await startAndAnswer(['a1', 'a2']);
  const before = S.session;
  const g = gate('/api/attempt');
  const done = A.submit();
  await settle();
  A.leaveQuiz();
  await settle();
  A.resumeSession();
  await settle();
  assert.notEqual(S.session, before);
  assert.equal(S.session?.key, a);
  // still being saved: the continued copy takes no changes either
  A.pick(q('a2'), 'B');
  assert.deepEqual(S.session?.answers, { a1: ['A'] });
  await g.open();
  await done;
  await settle();
  assert.equal(S.session, null);
  assert.equal(S.result?.key, a);
  assert.equal(S.route.name, 'result');
  assert.equal(storedSessionKey(), null);
});

test('leaving during the save without opening another quiz still ends on the result page', async () => {
  const a = await startAndAnswer(['a1', 'a2']);
  const g = gate('/api/attempt');
  const done = A.submit();
  await settle();
  A.leaveQuiz();
  await settle();
  assert.equal(S.session, null);
  await g.open();
  await done;
  await settle();
  assert.equal(S.result?.key, a);
  assert.equal(S.route.name, 'result');
  assert.equal(storedSessionKey(), null);
});

test('an exam finished in one tab keeps the exam another tab saved', async () => {
  await startAndAnswer(['a1']);
  const other = 'f'.repeat(32);
  mem.set('xexam.u7.session.v1', JSON.stringify({ v: 1, ids: ['b1'], answers: { b1: ['B'] }, key: other, startedAt: 1_700_000_000 }));
  await A.submit();
  await settle();
  assert.equal(S.route.name, 'result');
  assert.equal(storedSessionKey(), other);
});

test('Finish in another exam while the last one is being saved: one save at a time, and it says so', async () => {
  await startAndAnswer(['a1']);
  const g = gate('/api/attempt');
  const done = A.submit();
  await settle();
  A.leaveQuiz();
  await settle();
  const b = await startAndAnswer(['b1']);
  await A.submit();
  assert.deepEqual(toasts, [t('common.saving')]);
  assert.equal(count('/api/attempt'), 1);
  assert.equal(S.session?.key, b);
  await g.open();
  await done;
});

// ---------------------------------------------------------------- FE-04: no changes while the result is being saved

test('the page is told when a save starts, and when it ends with the quiz still open', async () => {
  const seen: boolean[] = [];
  const watch = (): void => {
    const se = S.session!;
    seen.length = 0;
    A.resetRefreshers();
    A.onRefresh(() => seen.push(A.isSaving(se)));
  };
  await startAndAnswer(['a1']);
  watch();
  let g = gate('/api/attempt');
  let done = A.submit();
  await settle();
  assert.deepEqual(seen, [true]);
  // Signed out meanwhile: the quiz stays, so its finish buttons must work again
  await g.open(refuse(401));
  await done;
  await settle();
  assert.ok(S.session);
  assert.equal(seen.at(-1), false);
  // A normal save: the result page follows, so the buttons do not turn back for a moment before it
  S.authView = null;
  watch();
  g = gate('/api/attempt');
  done = A.submit();
  await settle();
  await g.open();
  await done;
  await settle();
  assert.equal(S.session, null);
  assert.deepEqual(seen, [true]);
  A.resetRefreshers();
});

test('answers, marks and strikes are ignored while the exam is being saved, moving on is not', async () => {
  server.questions = [...server.questions, question('h1', 1, 'S1', 'hotspot')];
  await A.refreshLibrary();
  await startAndAnswer(['a1', 'a2', 'h1']);
  const g = gate('/api/attempt');
  const done = A.submit();
  await settle();
  const stored = mem.get('xexam.u7.session.v1');
  A.pick(q('a1'), 'B');
  A.pickItem(q('h1'), 0, 1);
  A.toggleStrike(q('a2'), 'B');
  A.toggleFlag(q('a1'));
  assert.deepEqual(S.session?.answers, { a1: ['A'] });
  assert.deepEqual(S.session?.strikes, {});
  assert.equal(S.session?.flags.size, 0);
  assert.equal(mem.get('xexam.u7.session.v1'), stored);
  A.go(1);
  assert.equal(S.session?.idx, 1);
  // Every ignored tap says why, Finish too
  assert.deepEqual(toasts, Array(4).fill(t('common.saving')));
  await A.submit();
  assert.equal(toasts.length, 5);
  assert.equal(count('/api/attempt'), 1);
  await g.open();
  await done;
  await settle();
  assert.deepEqual(S.result?.results.map((r) => r.ans ?? null), [['A'], null, null]);
  server.questions = server.questions.filter((x) => x.id !== 'h1');
  await A.refreshLibrary();
});

test('v3.9: what was chosen goes from the start to the record, the result and "Same as last time"', async () => {
  const { choiceKey } = await import('./storage-keys.ts');
  const { sheetKey } = await import('./store.ts');
  const choice = { sheets: [sheetKey(1, 'S1'), sheetKey(2, 'S1'), sheetKey(2, 'S2')], n: 30, weak: false };
  await A.startExam([q('b1')], 'all', 'practice', { choice });
  A.pick(q('b1'), 'A');
  await A.submit();
  await settle();
  assert.deepEqual(calls.find((c) => c.path === '/api/attempt')?.body.sheets, ['S1', 'S2'], 'every ticked sheet of the bank that was asked');
  assert.deepEqual(S.result?.choice, choice);
  assert.deepEqual(JSON.parse(mem.get(choiceKey(7))!), { ...choice, record: 41 });
  // earlier questions again: their record names their sheet, the choice goes along, the note stays
  server.override.set('/api/attempt', () => ({ body: { ...progress(1), recordId: 42, notCounted: [] } }));
  await A.startExam([q('b1')], 'retry', 'practice', { choice });
  A.pick(q('b1'), 'A');
  await A.submit();
  await settle();
  assert.deepEqual(calls.filter((c) => c.path === '/api/attempt')[1]?.body.sheets, ['S1']);
  assert.deepEqual([S.result?.choice, JSON.parse(mem.get(choiceKey(7))!).record], [choice, 41]);
});

test('v3.9: questions that are gone by now do not start: the rest does, and none of them says so', async () => {
  const gone = { ...q('a1'), id: 'gone' };
  await A.startExam([gone, q('a2')], 'retry', 'practice');
  assert.deepEqual(S.session?.qs.map((x) => x.id), ['a2']);
  S.session = null;
  clearSaved();
  await page('study');
  await A.startExam([gone], 'retry', 'practice');
  await settle();
  assert.deepEqual([S.session, toasts], [null, [t('act.start.gone')]]);
});

test('v3.9: a bank that was deleted while its result was on the screen: a set started from it ends at once, with the reason', async () => {
  const all = server.questions;
  server.questions = all.filter((x) => x.bank !== 2);
  server.library = 'L-without-2';
  await A.startExam([q('b1')], 'retry', 'practice');
  await settle();
  assert.deepEqual([S.session, S.route.name, storedSessionKey(), toasts], [null, 'study', null, [t('act.start.gone')]]);
  // not once something was answered: the server says at the end what does not count
  await A.startExam([q('a1')], 'retry', 'practice');
  A.pick(q('a1'), 'A');
  server.questions = all.filter((x) => x.bank === 2);
  await A.refreshLibrary();
  assert.equal(S.session?.qs[0]?.id, 'a1');
  S.session = null;
  clearSaved();
  server.questions = all;
  await A.refreshLibrary();
  await page('study');
});

test('a practice question cannot be checked while the practice is being saved', async () => {
  A.startSession([q('a1'), q('a2')], 'all', 'practice');
  await settle();
  A.pick(q('a1'), 'A');
  const g = gate('/api/attempt');
  const done = A.submit();
  await settle();
  A.checkAnswer(q('a1'));
  assert.equal(S.session?.checked.size, 0);
  assert.deepEqual(toasts, [t('common.saving')]);
  await g.open();
  await done;
  await settle();
});

test('signed out during the save: the exam stays, takes answers again and can be submitted', async () => {
  const a = await startAndAnswer(['a1', 'a2']);
  server.override.set('/api/attempt', () => refuse(401));
  await A.submit();
  await settle();
  assert.equal(S.authView, 'signin');
  assert.equal(S.session?.key, a);
  server.override.clear();
  S.authView = null;
  A.pick(q('a1'), 'B');
  assert.deepEqual(S.session?.answers, { a1: ['B'] });
  await A.submit();
  await settle();
  assert.equal(S.result?.key, a);
});

// ---------------------------------------------------------------- FE-02: a failed refresh is tried again

test('a library refresh that failed is tried again at the next check, then not any more', async () => {
  server.library = 'L2';
  server.override.set('/api/bank', () => refuse(500));
  await page('records');
  assert.equal(count('/api/bank'), 1);
  server.override.clear();
  server.questions = [...server.questions, question('new1')];
  await page('study');
  assert.equal(count('/api/bank'), 2);
  assert.ok(q('new1'));
  await page('records');
  assert.equal(count('/api/bank'), 2, 'the stamp is kept after the success');
  server.questions = server.questions.filter((x) => x.id !== 'new1');
});

test('a category refresh that failed is tried again at the next check, then not any more', async () => {
  server.categories = 'C2';
  server.override.set('/api/banks', () => refuse(500));
  await page('records');
  assert.equal(count('/api/banks'), 1);
  assert.notEqual(S.categories[0]?.name, 'C2');
  server.override.clear();
  await page('study');
  assert.equal(count('/api/banks'), 2);
  assert.equal(S.categories[0]?.name, 'C2');
  await page('records');
  assert.equal(count('/api/banks'), 2);
  assert.equal(count('/api/bank'), 0, 'the bank list alone is enough');
});

// ---------------------------------------------------------------- PF-4: one download after the deletes

test('after several deletes the library is read once, and the next page change reads nothing', async () => {
  const { deleteBank, deleteSheets } = await import('../api/bank.ts');
  const all = server.questions;
  const gone = (keep: (x: Json) => boolean) => (): Answer => {
    server.questions = server.questions.filter(keep);
    server.library += '+';
    return { body: { banks: bankList().banks, progress: progress() } };
  };
  server.override.set('/api/banks/delete', gone((x) => x.bank !== 1));
  server.override.set('/api/banks/sheets/delete', gone((x) => x.bank !== 2 || x.sheet !== 'S2'));
  A.applyBankDeleted(await deleteBank(1, false), 1);
  assert.deepEqual(S.bank?.questions.map((x) => x.id), ['b1', 'b2'], 'gone at once');
  A.applyBankDeleted(await deleteSheets(2, ['S2'], true), 2, ['S2']);
  assert.deepEqual(S.bank?.questions.map((x) => x.id), ['b1']);
  assert.equal(count('/api/bank'), 0);
  assert.deepEqual(calls.map((c) => c.body), [{ id: 1, withRecords: false, slim: true }, { id: 2, sheets: ['S2'], withRecords: true, slim: true }]);
  await A.refreshAfterDelete();
  await page('records');
  await page('study');
  assert.equal(count('/api/bank'), 1);
  assert.equal(count('/api/records'), 1);
  server.questions = all;
  server.library += '+';
});

test('a refresh that fails after a delete does not throw; the next check reads the library', async () => {
  const all = server.questions;
  await A.refreshLibrary();
  calls.length = 0;
  A.applyBankDeleted({ banks: [], progress: progress() } as unknown as Parameters<typeof A.applyBankDeleted>[0], 1);
  server.library += '+';
  server.questions = all.filter((x) => x.bank !== 1);
  server.override.set('/api/bank', () => refuse(500));
  await A.refreshAfterDelete();
  assert.deepEqual(S.bank?.questions.map((x) => x.id), ['b1', 'b2']);
  server.override.clear();
  await page('records');
  assert.equal(count('/api/bank'), 2);
  server.questions = all;
  server.library += '+';
});

// ---------------------------------------------------------------- DT-1: the finish dialog

test('the finish dialog lists the empty questions only; the partly answered hotspot has its own sentence and number', async () => {
  const all = server.questions;
  server.questions = [question('h1', 1, 'S1', 'hotspot'), ...Array.from({ length: 12 }, (_, i) => question(`n${i}`))];
  await A.refreshLibrary();
  A.startSession(S.bank!.questions, 'all');
  await settle();
  A.pickItem(q('h1'), 0, 0);
  confirms = [];
  await A.submit();
  const list = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11].join(t('quiz.dlg.sep'));
  assert.ok(confirms[0]?.includes(t('quiz.dlg.numsMore', { list, n: 2 })), confirms[0]);
  assert.ok(confirms[0]?.includes('12'));
  // v3.8: the way back goes there, so its number is named too
  assert.ok(confirms[0]?.includes(t('quiz.dlg.part', { nums: t('quiz.dlg.nums', { list: '1' }) })), confirms[0]);
  await settle();
  server.questions = all;
  await A.refreshLibrary();
});

// ---------------------------------------------------------------- v3.8: the loop question -> answer -> next

test('the finish dialog: each list is its own paragraph, and the way back goes to the first open question', async () => {
  A.startSession([q('a1'), q('a2'), q('b1')], 'all', 'practice');
  await settle();
  A.pick(q('a1'), 'A');
  A.checkAnswer(q('a1'));
  confirms = [];
  await A.submit();
  assert.deepEqual(confirms[0]?.split('\n').slice(1), [t('quiz.practice.finish.openBody'), t('quiz.dlg.unchecked', { nums: t('quiz.dlg.nums', { list: ['2', '3'].join(t('quiz.dlg.sep')) }) })]);
});

test('the way back of the finish dialog goes to the first open question, and stays when the question on screen is open', async () => {
  const usual = G.confirm;
  (G.window as Json).confirm = G.confirm = () => false;
  try {
    A.startSession([q('a1'), q('a2'), q('b1')], 'all', 'practice');
    await settle();
    A.pick(q('a1'), 'A');
    A.checkAnswer(q('a1'));
    await A.submit();
    assert.equal(S.session?.idx, 1);
    A.go(2);
    await A.submit();
    assert.equal(S.session?.idx, 2);
  } finally {
    (G.window as Json).confirm = G.confirm = usual;
  }
});

test('right after Next a second tap is told apart, until something is done on the new question', async () => {
  await startAndAnswer(['a1', 'a2']);
  assert.equal(A.justMoved(), false);
  A.go(1);
  assert.equal(A.justMoved(), true);
  A.pick(q('a2'), 'B');
  assert.equal(A.justMoved(), false);
  A.go(0);
  await new Promise((r) => setTimeout(r, 620));
  assert.equal(A.justMoved(), false);
});

test('the result page is drawn once: the records read again after the save do not draw it anew', async () => {
  await startAndAnswer(['a1', 'a2']);
  let drawn = 0;
  A.setRenderer(() => { if (S.route.name === 'result') drawn++; });
  const held = gate('/api/records');
  await A.submit();
  await settle();
  assert.equal(S.route.name, 'result');
  const before = drawn;
  await held.open();
  A.setRenderer(() => {});
  assert.equal(drawn, before);
});

test('a corrected answer key reaches the open quiz, and an unchanged library leaves it alone', async () => {
  const all = server.questions;
  A.startSession([q('a1'), q('a2')], 'all', 'practice');
  await settle();
  A.pick(q('a1'), 'B');
  A.checkAnswer(q('a1'));
  const same = S.session!.qs;
  await A.refreshLibrary();
  assert.equal(S.session!.qs, same);
  toasts.length = 0;
  server.questions = all.map((x) => (x.id === 'a1' ? { ...x, answer: ['B'] } : x));
  await A.refreshLibrary();
  assert.deepEqual([S.session!.qs[0]!.answer, S.session!.answers, [...S.session!.checked], S.session!.idx], [['B'], { a1: ['B'] }, ['a1'], 0]);
  assert.deepEqual(toasts, [t('quiz.updated')]);
  server.questions = all;
  await A.refreshLibrary();
});

test('the time of a practice stands still while the page is hidden; the clock of the device may be changed', async () => {
  const doc = document as unknown as { visibilityState?: string };
  const now = Date.now, steady = performance.now.bind(performance), vis = doc.visibilityState;
  let wall = 0, run = 0;
  Date.now = () => now() + wall;
  performance.now = () => steady() + run;
  const tick = (ms: number): void => {
    wall += ms;
    run += ms;
  };
  const used = (): number => Math.floor(A.elapsed());
  try {
    for (const limit of [null, 3600]) {
      doc.visibilityState = 'visible';
      A.startSession([q('a1'), q('a2')], 'all', limit ? 'exam' : 'practice', { limit });
      await settle();
      tick(5_000);
      assert.equal(used(), 5);
      doc.visibilityState = 'hidden';
      A.elapsed();
      tick(600_000);
      doc.visibilityState = 'visible';
      assert.equal(used(), limit ? 605 : 5);
      wall += 3_600_000;
      run += 1000;
      assert.equal(used(), limit ? 606 : 6);
      wall -= 7_200_000;
      run += 1000;
      assert.equal(used(), limit ? 607 : 7);
      A.leaveQuiz();
      await settle();
    }
  } finally {
    Date.now = now;
    performance.now = steady;
    if (vis === undefined) delete doc.visibilityState;
    else doc.visibilityState = vis;
  }
});

test('v3.7: a 30-minute notice that a full-screen picture covered is shown again when it closes, once, only in the same exam', async () => {
  const text = t('quiz.notice30');
  const shownTimes = (): number => toasts.filter((x) => x === text).length;
  const doc = document as unknown as { querySelector: (s: string) => unknown };
  const usual = doc.querySelector;
  const start = async (covered: boolean): Promise<void> => {
    A.startSession([q('a1'), q('a2')], 'all', 'exam', { limit: 3600 });
    await settle();
    // 29 minutes are left
    S.session!.base = 31 * 60;
    doc.querySelector = (s) => (covered && s === 'dialog.fig-view[open]' ? {} : null);
    toasts.length = 0;
    A.examTick();
    assert.equal(shownTimes(), 1);
  };
  try {
    await start(true);
    A.repeatExamNotice();
    A.repeatExamNotice();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(shownTimes(), 2);
    await start(false);
    A.repeatExamNotice();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(shownTimes(), 1, 'nothing covered it');
    await start(true);
    S.session = null;
    A.repeatExamNotice();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(shownTimes(), 1, 'the exam is over');
  } finally {
    doc.querySelector = usual;
  }
});
