// v3.5: the actions run for real (sign-in, page changes, submitting, refreshing) against a stubbed server and the few browser
// objects they touch; there is no DOM here, so nothing is drawn. Checked: which quiz a finished save clears, what is ignored
// while a result is being saved, when a failed refresh is tried again, and how often each route is asked.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { beforeEach, test } from 'node:test';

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
  assert.equal(storedSessionKey(), a, 'the answers stay while the result is not saved');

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

/** Exam A is finished while the server refuses to save it (503): its result page is open, its answers are the saved copy */
async function finishedUnsaved(): Promise<string> {
  server.override.set('/api/attempt', () => refuse(503));
  const a = await startAndAnswer(['a1', 'a2']);
  await A.submit();
  await settle();
  assert.equal(S.result?.unsaved?.state, 'unsaved');
  assert.equal(storedSessionKey(), a);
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
  await finishedUnsaved();
  clearSaved(); // Discard on Exam & practice
  server.override.clear();
  await A.startExam([q('b1')], 'all');
  await page('home');
  assert.deepEqual(unsentResults(), []);
  assert.deepEqual(sentKeys(), []);
});

test('an unsaved exam that was opened again is an exam in progress: its first answers are never sent', async () => {
  for (const open of [A.resumeSession, () => A.navigate({ name: 'quiz' })]) {
    const a = await finishedUnsaved();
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
  assert.equal(S.result?.key, b);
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
  assert.deepEqual(toasts, [t('result.unsaved')]);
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
  assert.equal(storedSessionKey(), b);
  assert.deepEqual(unsentResults().map((x) => x.key), [a]);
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

test('the finish dialog lists the empty questions only; the partly answered hotspot has its own sentence', async () => {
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
  await settle();
  server.questions = all;
  await A.refreshLibrary();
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
