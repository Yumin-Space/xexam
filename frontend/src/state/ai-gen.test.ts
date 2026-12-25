// v3.8: an AI status that cannot be read while a job runs must not lose the job: its end is still told. The status comes over a
// stubbed fetch; there is no DOM.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({
  load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)),
});

const store = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const define = (k: string, value: unknown): void => void Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
define('localStorage', store);
define('sessionStorage', store);
define('location', { hash: '#/banks' });
const toasts: string[] = [];
const toastEl = { set textContent(v: string) { toasts.push(v); }, classList: { add: () => {}, remove: () => {} } };
define('document', {
  documentElement: { dataset: {}, style: { setProperty: () => {}, getPropertyValue: () => '' }, classList: { add: () => {}, remove: () => {}, toggle: () => {}, contains: () => false } },
  hidden: false, visibilityState: 'visible', activeElement: null, addEventListener: () => {}, querySelector: () => null, querySelectorAll: () => [],
  getElementById: (id: string) => (id === 'toast' ? toastEl : null), createElement: () => ({ style: {}, setAttribute: () => {}, append: () => {}, remove: () => {} }),
});
define('window', globalThis);
define('addEventListener', () => {});

const job = (o: Record<string, unknown> = {}) => ({ id: 7, state: 'running', phase: 'writing', source: 'bank', name: 'Demo AI bank', made: 8, goal: 20, calls: 2, ...o });
const answer = (running: unknown, unseen: unknown[] = []) => ({ enabled: true, allowed: true, gen: { perDay: 3, used: 1, left: 2, job: running, unseen } });
/** What GET /api/ai/status answers now; null = the service is down */
let status: unknown = null;
define('fetch', async (url: string) => {
  const down = new Response('{"error":"down"}', { status: 500, headers: { 'Content-Type': 'application/json' } });
  if (!String(url).startsWith('/api/ai/status')) return down;
  return status == null ? down : new Response(JSON.stringify(status), { status: 200, headers: { 'Content-Type': 'application/json' } });
});

const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

const { refreshAi } = await import('./actions.ts');
const { S, clearUserData } = await import('./store.ts');
const { aiGenStatus } = await import('./ai.ts');
const { installAiGen } = await import('./ai-gen.ts');
const { setRetryPause } = await import('../api/client.ts');
const { setUiLang, t } = await import('../i18n/index.ts');
setRetryPause(async () => {});
setUiLang('en');

const read = async (next: unknown): Promise<void> => {
  status = next;
  void refreshAi(true);
  await settle();
};

test('a job that ends while the status cannot be read is still told, once', async () => {
  S.route = { name: 'banks' };
  S.user = { id: 1, username: 'demo', displayName: 'Demo', role: 'admin', mustChangePassword: false, needsName: false, canManageBanks: true, aiAllowed: true } as never;
  installAiGen();
  await read(answer(job()));
  assert.equal(aiGenStatus()?.job?.id, 7);

  await read(null);
  await read(null);
  assert.equal(aiGenStatus(), null, 'the status is unavailable');
  assert.equal(toasts.length, 0);

  const done = t('aigen.toast.done', { name: 'Demo AI bank' });
  const ended = answer(null, [job({ state: 'done', made: 20, bankId: 4 })]);
  await read(ended);
  await read(ended);
  assert.deepEqual(toasts, [done]);
});

test('a job of the previous user is forgotten when the status comes back', async () => {
  await read(answer(job({ id: 8 })));
  await read(null);
  await read(null);
  clearUserData();
  toasts.length = 0;
  await read(answer(null, [job({ id: 8, state: 'done', made: 20, bankId: 4 })]));
  assert.deepEqual(toasts, []);
});

test('an element that is not in the page a moment after the subscription is forgotten, without any job', async () => {
  const { subscribeGen } = await import('./ai-gen.ts');
  S.user = { id: 1, username: 'demo', displayName: 'Demo', role: 'admin', mustChangePassword: false, needsName: false, canManageBanks: true, aiAllowed: true } as never;
  let asked = 0;
  const old = { get isConnected() { asked += 1; return false; } } as unknown as Element;
  const calls: string[] = [];
  subscribeGen(old, () => calls.push('old'));
  subscribeGen({ isConnected: true } as Element, () => calls.push('shown'));
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(asked, 1, 'looked at once, without a change of the job');
  await read(answer(job({ id: 9 })));
  await read(answer(null)); // (a running job would be polled on, and the test process never end)
  assert.equal(asked, 1, 'and gone since');
  assert.ok(calls.length > 0 && calls.every((c) => c === 'shown'));
});
