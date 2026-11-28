// v3.1: the notification switch clients of User management (fetch replaced; no network).
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { fetchPushUsers, setPushSettings } from './users.ts';

interface Call { url: string; method: string; body: unknown }
let calls: Call[] = [];
let replies: Array<() => Response> = [];
const realFetch = globalThis.fetch;
const json = (status: number, body: unknown) => (): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

beforeEach(() => {
  calls = [];
  replies = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined;
    calls.push({ url: String(input), method: init?.method ?? 'GET', body });
    const next = replies.shift();
    if (!next) throw new TypeError('no more replies (network down)');
    return next();
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

test('fetchPushUsers reads the switches and the per-user overview', async () => {
  const row = { id: 2, username: 'demo-user', displayName: null, role: 'user', accountPush: true, devices: 2, pushDevices: 1 };
  replies = [json(200, { enabled: true, required: false, users: [row] })];
  const got = await fetchPushUsers();
  assert.equal(calls[0]?.url, '/api/users/push');
  assert.equal(calls[0]?.method, 'GET');
  assert.deepEqual(got, { enabled: true, required: false, users: [row] });
});

test('setPushSettings posts only the fields that change', async () => {
  replies = [json(200, { enabled: true, required: true }), json(200, { enabled: false, required: false })];
  assert.deepEqual(await setPushSettings({ required: true }), { enabled: true, required: true });
  assert.deepEqual(calls[0]?.body, { required: true });
  assert.equal(calls[0]?.url, '/api/users/push-settings');
  assert.equal(calls[0]?.method, 'POST');
  assert.deepEqual(await setPushSettings({ enabled: false }), { enabled: false, required: false });
  assert.deepEqual(calls[1]?.body, { enabled: false });
});

test('setPushSettings: a refused "require" (409) reaches the caller as an error', async () => {
  replies = [json(409, { code: 'push.requiresFeature', error: 'Turn on the notification feature first' })];
  await assert.rejects(() => setPushSettings({ required: true }));
});

test('setPushSettings posts a kind window and returns the kinds', async () => {
  const kinds = { remind: { enabled: true, from: 22, to: 6 }, bank: { enabled: true, from: 8, to: 24 }, grant: { enabled: true, from: 8, to: 24 }, version: { enabled: false, from: 0, to: 24 } };
  replies = [json(200, { enabled: true, required: false, kinds })];
  const got = await setPushSettings({ kinds: { remind: { from: 22, to: 6 } } });
  assert.deepEqual(calls[0]?.body, { kinds: { remind: { from: 22, to: 6 } } });
  assert.deepEqual(got.kinds, kinds);
});
