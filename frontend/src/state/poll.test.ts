// When the page asks for news by itself (v3.8): only pages that show it, only on screen, only while somebody is there.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { POLL_IDLE_MS, POLL_MS, POLL_SLOW_MS, POLL_STOP_MS, pollDue, watchForNews } from './poll.ts';

test('pollDue: Home, Exam & practice and the quiz, on screen; after 20 minutes without input it only listens, once a minute', () => {
  const on = { page: 'home', hidden: false, idleMs: 0, sinceMs: POLL_MS };
  for (const page of ['home', 'study', 'quiz']) assert.equal(pollDue({ ...on, page }), 'ask', page);
  for (const page of ['records', 'ai', 'settings', 'result', null]) assert.equal(pollDue({ ...on, page }), 'no', String(page));
  assert.equal(pollDue({ ...on, hidden: true }), 'no');
  assert.equal(pollDue({ ...on, idleMs: POLL_IDLE_MS - 1 }), 'ask');
  assert.equal(pollDue({ ...on, idleMs: POLL_IDLE_MS }), 'no', 'asked a moment ago');
  assert.equal(pollDue({ ...on, idleMs: POLL_IDLE_MS, sinceMs: POLL_SLOW_MS }), 'listen');
  assert.equal(pollDue({ ...on, idleMs: POLL_STOP_MS - 1, sinceMs: POLL_SLOW_MS }), 'listen');
  assert.equal(pollDue({ ...on, idleMs: POLL_STOP_MS, sinceMs: POLL_SLOW_MS }), 'no');
});

test('watchForNews: every 20 s, once a minute without input, the next input asks at once; focus and a new connection ask too', () => {
  const G = globalThis as unknown as Record<string, unknown>;
  const on = new Map<string, () => void>();
  let tick: () => void = () => {};
  let every = 0;
  const realNow = Date.now;
  let now = 1_000_000;
  const before = { window: G.window, document: G.document };
  Date.now = () => now;
  G.document = { visibilityState: 'visible' };
  G.window = { setInterval: (f: () => void, ms: number) => { tick = f; every = ms; return 1; }, addEventListener: (type: string, f: () => void) => void on.set(type, f) };
  try {
    let page: string | null = 'study';
    let checks = 0;
    let listened = 0;
    let focused = 0;
    const slept: number[] = [];
    watchForNews({ page: () => page, check: (listen) => { if (listen) listened++; else checks++; }, online: () => { checks++; }, focus: () => { focused++; }, slept: (at) => void slept.push(at) });
    assert.equal(every, POLL_MS);
    tick();
    assert.equal(checks, 1);
    for (let i = 0; i < POLL_IDLE_MS / POLL_MS; i++) {
      now += POLL_MS;
      checks = 1;
      tick();
    }
    assert.deepEqual([checks, listened], [1, 0], 'nobody is there');
    for (let i = 0; i < 6; i++) {
      now += POLL_MS;
      tick();
    }
    assert.deepEqual([checks, listened], [1, 2], 'a finish on the phone is noticed within a minute');
    on.get('pointermove')!();
    assert.equal(checks, 2, 'moving the mouse is enough: somebody is there again');
    on.get('keydown')!();
    assert.equal(checks, 2, 'any other input asks nothing');
    tick();
    assert.equal(checks, 3);
    on.get('online')!();
    on.get('focus')!();
    assert.deepEqual([checks, focused], [4, 1]);
    // The regular call comes far too late: the computer slept. A hidden page is only called less often
    const at = now;
    now += 600_000;
    tick();
    assert.deepEqual([slept, checks], [[at], 4]);
    now += 500_000;
    (G.document as { visibilityState: string }).visibilityState = 'hidden';
    tick();
    (G.document as { visibilityState: string }).visibilityState = 'visible';
    now += 60_000;
    tick();
    assert.deepEqual([slept.length, checks], [1, 5]);
    page = null; // the sign-in page
    for (const type of ['online', 'focus']) on.get(type)!();
    now += 600_000;
    tick();
    assert.deepEqual([checks, focused, slept.length], [5, 1, 1]);
  } finally {
    Date.now = realNow;
    G.window = before.window;
    G.document = before.document;
  }
});
