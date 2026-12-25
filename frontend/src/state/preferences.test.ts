// v3.5: settings changed quickly one after another. The page shows each at once, the requests go out one at a time, and a
// failure or an older answer never takes another change back.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { Settings } from '../types/api.ts';

const G = globalThis as unknown as Record<string, unknown>;
const mem = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true, value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) },
});
const tab = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true, value: { getItem: (k: string) => tab.get(k) ?? null, setItem: (k: string, v: string) => void tab.set(k, v), removeItem: (k: string) => void tab.delete(k) },
});
G.window = globalThis;
let systemDark = false;
G.matchMedia = () => ({ matches: systemDark, addEventListener: () => {} });
G.document = { documentElement: { dataset: {}, lang: '' }, querySelectorAll: () => [] };

/** The server: every POST waits until the test answers it */
interface Sent { path: string; patch: Partial<Settings>; ok: () => Promise<void>; fail: (status?: number) => Promise<void> }
let sent: Sent[] = [];
let stored: Settings;
const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
G.fetch = (path: string, init?: { method?: string; body?: string }): Promise<Response> => {
  if ((init?.method ?? 'GET') === 'GET') return Promise.resolve(json(200, stored));
  const patch = init?.body ? (JSON.parse(init.body) as Partial<Settings>) : {};
  return new Promise((resolve) => {
    sent.push({
      path, patch,
      ok: async () => {
        stored = path.endsWith('/reset') ? { ...DEFAULT_SETTINGS, questionLang: stored.questionLang } : { ...stored, ...patch };
        resolve(json(200, stored));
        await settle();
      },
      fail: async (status = 500) => { resolve(json(status, { error: 'test' })); await settle(); },
    });
  });
};

const { DEFAULT_SETTINGS, cachedSettingsOf, pickedLook, rememberUser } = await import('./settings-cache.ts');
const { setStorageOwner } = await import('./storage-keys.ts');
const { S } = await import('./store.ts');
const { loadSettings, migrateBrowserQuestionLang, pickLook, refreshSettings, resetSettings, uiLangStored, updateSettings } = await import('./preferences.ts');
const { handMode } = await import('../components/hand-mode.ts');

/** What the page showed at every redraw */
let shown: Settings[] = [];
const rerender = (): void => void shown.push(S.settings);
/** Starts a change; `error` is set when it fails */
function change(patch: Partial<Settings>): { error: unknown } {
  const r: { error: unknown } = { error: null };
  updateSettings(patch, rerender).catch((e: unknown) => { r.error = e; });
  return r;
}

beforeEach(async () => {
  setStorageOwner(7);
  stored = { ...DEFAULT_SETTINGS };
  await loadSettings();
  sent = [];
  shown = [];
});

test('the first save fails, the second succeeds: only the first goes back', async () => {
  const a = change({ theme: 'dark' });
  const b = change({ autoAdvance: true });
  assert.deepEqual([S.settings.theme, S.settings.autoAdvance], ['dark', true], 'both show at once');
  await settle();
  await sent[0]!.fail();
  assert.deepEqual([S.settings.theme, S.settings.autoAdvance], ['system', true]);
  assert.ok(a.error);
  await sent[1]!.ok();
  assert.deepEqual([S.settings.theme, S.settings.autoAdvance], ['system', true]);
  assert.equal(b.error, null);
  assert.deepEqual(cachedSettingsOf(7), stored);
});

test('both succeed: the second value is never shown as taken back in between', async () => {
  change({ theme: 'dark' });
  change({ autoAdvance: true });
  await settle();
  await sent[0]!.ok();
  await sent[1]!.ok();
  assert.deepEqual(shown.slice(1).map((s) => [s.theme, s.autoAdvance]), [['dark', true], ['dark', true], ['dark', true]]);
});

test('the same setting changed twice and the first save fails: the second value stays', async () => {
  change({ theme: 'dark' });
  change({ theme: 'light' });
  await settle();
  await sent[0]!.fail();
  assert.equal(S.settings.theme, 'light');
  await sent[1]!.ok();
  assert.equal(S.settings.theme, 'light');
});

test('the second save fails: it goes back to what the first one stored', async () => {
  change({ theme: 'dark' });
  const b = change({ theme: 'light', autoAdvance: true });
  await settle();
  await sent[0]!.ok();
  await sent[1]!.fail();
  assert.deepEqual([S.settings.theme, S.settings.autoAdvance], ['dark', false]);
  assert.ok(b.error);
});

test('the requests go out one at a time, in order; a reset waits for them too', async () => {
  change({ theme: 'dark' });
  change({ questionLang: 'ja' });
  void resetSettings(rerender);
  await settle();
  assert.deepEqual(sent.map((x) => x.patch), [{ theme: 'dark' }]);
  await sent[0]!.ok();
  assert.deepEqual(sent.map((x) => x.patch), [{ theme: 'dark' }, { questionLang: 'ja' }]);
  await sent[1]!.ok();
  assert.equal(sent[2]?.path, '/api/settings/reset');
  // changed while the reset runs: it stays on top of the reset's answer
  change({ autoAdvance: true });
  await sent[2]!.ok();
  assert.deepEqual([S.settings.theme, S.settings.questionLang, S.settings.autoAdvance], ['system', 'ja', true]);
  await sent[3]!.ok();
  assert.equal(S.settings.autoAdvance, true);
});

test('a waiting change is dropped when somebody else is signed in by then', async () => {
  change({ theme: 'dark' });
  const b = change({ autoAdvance: true });
  await settle();
  setStorageOwner(8);
  mem.clear();
  await sent[0]!.ok();
  await settle();
  assert.equal(sent.length, 1, 'the second change was not sent');
  assert.equal(b.error, null);
  assert.equal(cachedSettingsOf(8), null, "the late answer does not reach the other user's cache");
  // the queue goes on for the new user
  change({ theme: 'light' });
  await settle();
  assert.deepEqual(sent[1]?.patch, { theme: 'light' });
  await sent[1]!.ok();
});

test('v3.8 refreshSettings: another device\'s change is taken; the same settings are no change', async () => {
  assert.equal(await refreshSettings(), 'same');
  stored = { ...stored, theme: 'dark', uiLang: 'ja' };
  assert.equal(await refreshSettings(), 'changed');
  assert.deepEqual([S.settings.theme, S.settings.uiLang, cachedSettingsOf(7)?.theme], ['dark', 'ja', 'dark']);
  assert.equal(await refreshSettings(), 'same');
});

test('v3.8 refreshSettings: never over a change of this page, waiting or made meanwhile', async () => {
  const a = change({ theme: 'dark' });
  assert.equal(await refreshSettings(), 'waiting');
  await sent[0]!.ok();
  // asked for before the change, answered after it: older than what the page shows
  const usual = G.fetch as (path: string, init?: { method?: string }) => Promise<Response>;
  let late: () => void = () => {};
  const old = { ...stored, theme: 'light' as const };
  G.fetch = (path: string, init?: { method?: string }) => ((init?.method ?? 'GET') === 'GET' ? new Promise((r) => { late = () => r(json(200, old)); }) : usual(path, init));
  try {
    const read = refreshSettings();
    change({ autoAdvance: true });
    await settle();
    await sent[1]!.ok();
    late();
    assert.equal(await read, 'waiting');
    assert.deepEqual([S.settings.theme, S.settings.autoAdvance, a.error], ['dark', true, null]);
  } finally {
    G.fetch = usual;
  }
});

test('whether the account has a stored interface language: as the last answer said, and never part of the settings', async () => {
  assert.equal(uiLangStored(), undefined, 'an older server');
  stored = { ...DEFAULT_SETTINGS, uiLangSet: false } as Settings;
  await loadSettings();
  assert.deepEqual([uiLangStored(), 'uiLangSet' in S.settings], [false, false]);
  change({ uiLang: 'ja' });
  await settle();
  stored = { ...stored, uiLangSet: true } as Settings;
  await sent[0]!.ok();
  assert.deepEqual([uiLangStored(), S.settings.uiLang], [true, 'ja']);
});

test('the browser copy of the question language from before v0.5: says whether something changed', async () => {
  assert.equal(await migrateBrowserQuestionLang(), false);
  mem.set('xexam.lang.v1', 'zh');
  const run = migrateBrowserQuestionLang();
  await settle();
  await sent[0]!.ok();
  assert.deepEqual([await run, S.settings.questionLang, mem.has('xexam.lang.v1')], [true, 'zh', false]);
});

test('v3.9: the keys of the sign-in page change this page, never an account', async () => {
  rememberUser(7);
  const c = change({ theme: 'system', uiLang: 'zh' });
  await settle();
  await sent[0]!.ok();
  assert.equal(c.error, null);
  setStorageOwner(null); // signed out
  sent = [];
  systemDark = true;
  pickLook({ theme: 'light' });
  assert.deepEqual([S.settings.theme, S.settings.uiLang, pickedLook()], ['light', 'zh', { theme: 'light' }]);
  pickLook({ handMode: false });
  assert.deepEqual([handMode(), S.settings.theme, pickedLook()], [false, 'light', { theme: 'light', handMode: false }]);
  // back at the look it was: the theme follows the system again, and nothing is left of the choice
  pickLook({ theme: 'dark' });
  assert.deepEqual([S.settings.theme, pickedLook()], ['system', { handMode: false }]);
  pickLook({ handMode: true });
  pickLook({ uiLang: 'ja' });
  assert.deepEqual([handMode(), S.settings.uiLang, pickedLook()], [true, 'ja', { uiLang: 'ja' }]);
  pickLook({ uiLang: 'zh' });
  assert.deepEqual([pickedLook(), tab.size], [{}, 0]);
  assert.equal(sent.length, 0, 'nothing went to the server');
  assert.deepEqual([cachedSettingsOf(7)?.theme, cachedSettingsOf(7)?.uiLang, cachedSettingsOf(7)?.handMode], ['system', 'zh', true]);
  systemDark = false;
});

test('v3.9: the look comes with the settings of the account, and the page follows it', async () => {
  stored = { ...DEFAULT_SETTINGS, handMode: false };
  await loadSettings();
  assert.equal(handMode(), false);
  const c = change({ handMode: true });
  assert.equal(handMode(), true, 'shown at once');
  await settle();
  await sent[0]!.fail();
  assert.ok(c.error);
  assert.equal(handMode(), false, 'and taken back when it could not be saved');
});
