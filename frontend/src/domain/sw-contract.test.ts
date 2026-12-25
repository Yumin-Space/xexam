// The service worker is plain JavaScript served as it is (public/sw.js). This test pins its contract: push only, never a
// request interceptor, the generic fallback texts, and the body of the re-subscription.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm, { createContext, runInContext } from 'node:vm';

const src = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8');
const listeners = [...src.matchAll(/addEventListener\(\s*['"]([a-z]+)['"]/g)].map((m) => m[1]);

test('sw.js has exactly the six listeners', () => {
  assert.deepEqual([...listeners].sort(), ['activate', 'install', 'message', 'notificationclick', 'push', 'pushsubscriptionchange']);
});

test('sw.js never listens for fetch and never caches', () => {
  assert.equal(listeners.includes('fetch'), false);
  assert.ok(!/addEventListener\(\s*['"]fetch['"]/.test(src));
  assert.ok(!src.includes('caches.'));
  assert.ok(!/importScripts/.test(src));
  assert.ok(!/^\s*(import|export)\s/m.test(src), 'no module syntax');
});

test('sw.js carries the three fallback texts', () => {
  assert.ok(src.includes('你有一条新通知'));
  assert.ok(src.includes('新しいお知らせがあります'));
  assert.ok(src.includes('You have a new notification'));
  assert.ok(src.includes("'xexam'"), 'fallback tag');
});

test('sw.js shows the notification the way the contract says', () => {
  for (const part of ['showNotification', "icon: '/icon-192.png'", "badge: '/badge-96.png'", 'timestamp: Date.now()']) {
    assert.ok(src.includes(part), part);
  }
  // a click opens or focuses a same-origin window and tells it where to go
  assert.ok(src.includes('matchAll'));
  assert.ok(src.includes("type: 'window'") && src.includes('includeUncontrolled: true'));
  assert.ok(src.includes("type: 'xexam.open'"));
  assert.ok(src.includes('openWindow'));
  assert.ok(src.includes("startsWith('/#/')"));
});

/** Runs sw.js with a fake worker scope and returns the options of the notification shown for a payload. */
async function shown(payload: Record<string, unknown> | null) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const notes: { title: string; options: Record<string, unknown> }[] = [];
  runInContext(src, createContext({
    URL,
    self: {
      addEventListener: (type: string, fn: (event: unknown) => void) => { handlers[type] = fn; },
      registration: { showNotification: async (title: string, options: Record<string, unknown>) => { notes.push({ title, options }); } },
      navigator: { language: 'en' },
    },
  }));
  let done: unknown;
  handlers['push']!({ data: payload && { json: () => payload }, waitUntil: (p: unknown) => { done = p; } });
  await done;
  assert.equal(notes.length, 1);
  return notes[0]!.options;
}

test('a repeated reminder or test alerts again, every other note replaces the shown one quietly', async () => {
  for (const [tag, renotify] of [['remind', true], ['test', true], ['bank', false], ['version', false]] as const) {
    const o = await shown({ title: 'Xexam', body: 'text', tag, url: '/#/quiz', lang: 'en' });
    assert.deepEqual([o['tag'], o['renotify']], [tag, renotify]);
  }
  const o = await shown(null);
  assert.deepEqual([o['tag'], o['renotify']], ['xexam', false]);
});

test('sw.js re-subscribes with endpoint, keys, expirationTime and keyId', () => {
  const i = src.indexOf("'pushsubscriptionchange'");
  assert.ok(i > 0);
  const body = src.slice(i);
  for (const word of ['/api/push/config', '/api/push/subscribe', 'userVisibleOnly: true', 'applicationServerKey', 'endpoint', 'p256dh', 'auth', 'expirationTime', 'keyId']) {
    assert.ok(body.includes(word), word);
  }
  assert.ok(body.includes("credentials: 'same-origin'"));
});

test('sw.js parses as a script', () => {
  assert.doesNotThrow(() => new Function(src));
});

test('manifest.webmanifest is the contract JSON', () => {
  const m = JSON.parse(readFileSync(new URL('../../public/manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(m.name, 'Xexam');
  assert.equal(m.start_url, '/#/');
  assert.equal(m.scope, '/');
  assert.equal(m.display, 'standalone');
  assert.deepEqual(m.icons.map((i: { src: string; purpose: string }) => `${i.purpose}:${i.src}`), [
    'any:/icon-192.png', 'any:/icon-512.png', 'maskable:/icon-maskable-192.png', 'maskable:/icon-maskable-512.png',
  ]);
});

/** Runs the click on a notification with these open windows; says what happened */
async function tap(windows: string[]): Promise<string[]> {
  const seen: string[] = [];
  const handlers = new Map<string, (e: unknown) => void>();
  const clients = windows.map((url) => ({ url, focus: async () => { seen.push(`focus ${url}`); }, postMessage: (m: { url: string }) => { seen.push(`open ${m.url} in ${url}`); } }));
  const self = {
    location: { origin: 'https://xexam.example.com' }, addEventListener: (type: string, fn: (e: unknown) => void) => handlers.set(type, fn),
    clients: { matchAll: async () => clients, openWindow: async (url: string) => { seen.push(`window ${url}`); } },
  };
  vm.runInNewContext(src, { self, URL });
  let done: Promise<unknown> = Promise.resolve();
  handlers.get('notificationclick')!({ notification: { close: () => {}, data: { url: '/#/study' } }, waitUntil: (p: Promise<unknown>) => { done = p; } });
  await done;
  return seen;
}

test('a tapped notification goes to a window of the app, not to another page of the same address', async () => {
  const licence = 'https://xexam.example.com/fonts/Xiaolai-OFL.txt';
  const app = 'https://xexam.example.com/#/records';
  assert.deepEqual(await tap([licence, app]), [`focus ${app}`, `open /#/study in ${app}`]);
  assert.deepEqual(await tap([licence, 'https://elsewhere.example/']), ['window /#/study']);
  assert.deepEqual(await tap(['https://xexam.example.com/index.html#/']), ['focus https://xexam.example.com/index.html#/', 'open /#/study in https://xexam.example.com/index.html#/']);
});
