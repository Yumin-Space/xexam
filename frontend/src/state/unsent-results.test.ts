// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { AttemptRequest } from '../types/api.ts';
import { sessionKey, setStorageOwner, unsentKey } from './storage-keys.ts';
import { dropUnsent, isUnsentKey, keepUnsent, requestOf, unsentResults } from './unsent-results.ts';

const mem = new Map<string, string>();
let full = false;
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error('full'); mem.set(k, v); },
    removeItem: (k: string) => void mem.delete(k),
  },
});
const K1 = '1'.repeat(32), K2 = '2'.repeat(32);
const body = (key: string, seconds = 5): AttemptRequest => ({ results: [{ id: 'q1', correct: true, answer: ['A'] }], sheets: ['S'], mode: 'all', seconds, kind: 'exam', key, startedAt: 1_780_000_000, end: 'submit' });
const keys = (): string[] => unsentResults().map((b) => b.key);

beforeEach(() => {
  full = false;
  setStorageOwner(7);
  dropUnsent(K1);
  dropUnsent(K2);
  mem.clear();
});

test('requests are kept whole, in order, once per session, until they are dropped', () => {
  keepUnsent(body(K1));
  keepUnsent(body(K2));
  assert.deepEqual(unsentResults(), [body(K1), body(K2)]);
  keepUnsent(body(K1, 9));
  assert.deepEqual(unsentResults(), [body(K2), body(K1, 9)]);
  dropUnsent(K2);
  dropUnsent(K1);
  assert.equal(mem.size, 0);
  assert.notEqual(unsentKey(7), sessionKey(7));
});

test('each user has their own; nobody signed in reads and writes nothing', () => {
  keepUnsent(body(K1));
  setStorageOwner(8);
  assert.deepEqual(keys(), []);
  dropUnsent(K1);
  setStorageOwner(null);
  assert.deepEqual(keys(), []);
  keepUnsent(body(K2));
  setStorageOwner(7);
  assert.deepEqual(keys(), [K1]);
});

test('without room in the browser storage they are kept in memory', () => {
  keepUnsent(body(K1));
  full = true;
  keepUnsent(body(K2));
  assert.deepEqual(keys(), [K1, K2]);
  full = false;
  dropUnsent(K2);
  assert.deepEqual(keys(), [K1]);
});

test('damaged data is ignored', () => {
  for (const bad of ['no json', '{}', '5', JSON.stringify([null, 3, {}, { key: 'X', results: [{}] }, { key: K1, results: [] }])]) {
    mem.set(unsentKey(7), bad);
    assert.deepEqual(keys(), [], bad);
  }
  mem.set(unsentKey(7), JSON.stringify([{ key: 'X' }, body(K1)]));
  assert.deepEqual(keys(), [K1]);
});

test('what is sent: the request with the seconds since the quiz was finished, and nothing of the bookkeeping', () => {
  assert.equal(keepUnsent({ ...body(K1), finishedAt: 1_000_000, ask: true }), true);
  assert.deepEqual([isUnsentKey(K1), isUnsentKey(K2)], [true, false]);
  const kept = unsentResults()[0]!;
  assert.deepEqual([kept.finishedAt, kept.ask], [1_000_000, true]);
  assert.deepEqual(requestOf(kept, 1_090_500), { ...body(K1), ago: 90 });
  assert.deepEqual(requestOf(kept, 1_000_400), body(K1), 'just now');
  assert.deepEqual(requestOf(kept, 0), body(K1), 'the clock was set back');
  assert.equal(requestOf(kept, 1_000_000 + 90 * 86_400_000).ago, 30 * 86_400);
  assert.deepEqual(requestOf(body(K2)), body(K2), 'kept by an older version');
});
