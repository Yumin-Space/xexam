// The request that outlives its page (v3.8): it has a time limit like every other one, and a refusal keeps its status.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SavedBody } from '../types/api.ts';
import { sendSaved } from './saved.ts';

const body = { key: 'a'.repeat(32), kind: 'practice', answered: 0, total: 1, startedAt: 5, timeLeft: null, base: 1 } as SavedBody;
const G = globalThis as unknown as { fetch: unknown };

test('a keepalive request without an answer is given up after 15 s', async (ctx) => {
  const real = G.fetch;
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  let init: RequestInit | undefined;
  G.fetch = (_url: string, i: RequestInit) => {
    init = i;
    return new Promise((_, no) => i.signal!.addEventListener('abort', () => no(new Error('aborted'))));
  };
  try {
    let failed = false;
    const p = sendSaved(body, true).catch(() => { failed = true; });
    ctx.mock.timers.tick(14_000);
    await null;
    assert.deepEqual([init?.keepalive, failed], [true, false]);
    ctx.mock.timers.tick(1000);
    await p;
    assert.equal(failed, true);
  } finally {
    G.fetch = real;
  }
});

test('a refused keepalive request says with which status', async () => {
  const real = G.fetch;
  G.fetch = async () => new Response('{}', { status: 400 });
  try {
    await assert.rejects(sendSaved(body, true), (e: { status?: number }) => e.status === 400);
  } finally {
    G.fetch = real;
  }
});
