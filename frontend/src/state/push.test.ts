// v3.8: "require notifications" never keeps out a person whose phone allowed them but cannot subscribe, and the start-up bookkeeping
// draws the page only when it shows something of it.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { installFakeDom } from '../utils/fake-dom.ts';

installFakeDom();
const G = globalThis as unknown as Record<string, unknown>;
const mem = new Map<string, string>();
const define = (k: string, value: unknown): void => void Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
define('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
define('sessionStorage', G.localStorage);
// An installed app on an Android phone, notifications allowed
G.isSecureContext = true;
G.PushManager = class {};
G.Notification = { permission: 'granted', requestPermission: () => Promise.resolve('granted') };
G.matchMedia = () => ({ matches: true, addEventListener: () => {} });
/** The browser's answer to subscribe(): the name of its refusal, or null for a subscription */
let refusal: string | null = 'AbortError';
let have: object | null = null;
const subscription = { endpoint: 'https://push.example/1', expirationTime: null, getKey: () => new ArrayBuffer(4), options: { applicationServerKey: null }, unsubscribe: async () => true };
const pushManager = {
  getSubscription: async () => have,
  subscribe: async () => {
    if (refusal) throw Object.assign(new Error('refused'), { name: refusal });
    have = subscription;
    return subscription;
  },
};
define('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36', maxTouchPoints: 5, serviceWorker: { ready: Promise.resolve({ pushManager }) } });
const device = { id: 1, current: true, push: false };
/** The server's refusal of a subscription, or null */
let badEndpoint = false;
G.fetch = (url: string) => {
  const answer = (body: unknown, status = 200): Promise<Response> => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
  if (url === '/api/push/config') return answer({ publicKey: 'AAAA', keyId: 'k', courier: true });
  if (url === '/api/push/subscribe') return badEndpoint ? answer({ error: 'x', code: 'push.badEndpoint' }, 400) : answer({ device: { ...device, push: true } });
  return answer({ device: { ...device, push: have != null && !badEndpoint } });
};

const { drawOnPushChange, enablePush, initDevice, notePushDrawn, notePushSwitches, pushGateNow, pushGatePending, pushView, resetPushState } = await import('./push.ts');
const { S } = await import('./store.ts');
const { setStorageOwner } = await import('./storage-keys.ts');
let draws = 0;
drawOnPushChange(() => S.user != null, () => {
  draws += 1;
  notePushDrawn();
});

beforeEach(async () => {
  resetPushState();
  S.user = { id: 7, role: 'user' } as typeof S.user;
  setStorageOwner(7);
  S.route = { name: 'records' };
  notePushSwitches({ enabled: true, required: true });
  await new Promise((r) => setTimeout(r, 0));
  refusal = 'AbortError';
  have = null;
  badEndpoint = false;
  notePushDrawn();
  draws = 0;
});

test('no push service: the page waits for the check, then opens instead of the gate', async () => {
  assert.equal(pushGatePending(), true);
  await initDevice();
  assert.equal(pushGateNow(), 'none');
  assert.equal(pushGatePending(), false);
  assert.equal(pushView().cannotSubscribe, true);
});

test('a browser that wants a tap: the gate stays, and the tap that is refused too opens the app', async () => {
  refusal = 'NotAllowedError';
  await initDevice();
  assert.equal(pushGateNow(), 'required');
  await assert.rejects(enablePush());
  assert.equal(pushGateNow(), 'none');
  // a later try that works counts
  refusal = null;
  assert.equal(await enablePush(), 'on');
  assert.equal(pushView().cannotSubscribe, false);
});

test('an address the server never takes does not keep anybody out either', async () => {
  refusal = null;
  badEndpoint = true;
  await initDevice();
  assert.equal(pushGateNow(), 'none');
});

test('a device that gets set up at the start draws a page that shows nothing of it once at most', async () => {
  refusal = null;
  await initDevice();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(pushGateNow(), 'none');
  assert.equal(draws, 1, 'the waiting page is replaced');
  await initDevice();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(draws, 1);
});
