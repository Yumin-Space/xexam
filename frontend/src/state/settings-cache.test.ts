// The first paint before the sign-in is known: whose cached settings paint the page, and the sign-in page's language carried
// across the reload that follows a sign-in after someone else's sign-out.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { DEFAULT_SETTINGS, cacheSettings, cachedSettings, cachedSettingsOf, carryLanguage, dropLegacyHand, firstPaintSettings, keepLook, langToStore, legacyHand, lookToStore, normalizeSettings, oldHandOf, pickedLook, rememberUser } from './settings-cache.ts';
import { paths, setStorageOwner, settingsKey } from './storage-keys.ts';

function memStorage(): { store: Storage; mem: Map<string, string> } {
  const mem = new Map<string, string>();
  const store = {
    getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
    key: (i: number) => [...mem.keys()][i] ?? null,
    get length() {
      return mem.size;
    },
  } as Storage;
  return { store, mem };
}

const local = memStorage();
const session = memStorage();
(globalThis as unknown as { localStorage: Storage }).localStorage = local.store;
(globalThis as unknown as { sessionStorage: Storage }).sessionStorage = session.store;
// A Japanese browser
Object.defineProperty(globalThis, 'navigator', { value: { language: 'ja-JP', languages: ['ja-JP', 'en'] }, configurable: true });

const ZH = { theme: 'dark', uiLang: 'zh', autoAdvance: true, questionLang: 'zh', answerFx: false, push: false, tz: 'UTC', handMode: false } as const;
const EN = { theme: 'light', uiLang: 'en', autoAdvance: false, questionLang: 'ja', answerFx: true, push: true, tz: 'auto', handMode: true } as const;

beforeEach(() => {
  local.mem.clear();
  session.mem.clear();
  setStorageOwner(null);
});

test('nobody signed in on this browser yet: the browser language', () => {
  assert.deepEqual(firstPaintSettings(), { theme: 'system', uiLang: 'ja', autoAdvance: false, questionLang: 'en', answerFx: true, push: true, tz: 'auto', handMode: true });
});

test('the cache of the user who signed in last paints the page', () => {
  setStorageOwner(3);
  cacheSettings(ZH);
  rememberUser(3);
  setStorageOwner(null);
  assert.deepEqual(cachedSettings(), ZH);
  assert.deepEqual(firstPaintSettings(), ZH);
});

test('nothing is cached while nobody is signed in', () => {
  cacheSettings(ZH);
  assert.equal(local.mem.size, 0);
});

test('the language picked on the sign-in page survives the reload once, over the previous user cache', () => {
  setStorageOwner(3);
  cacheSettings(ZH);
  rememberUser(3);
  setStorageOwner(null);
  // bob (3, Chinese) signed out; the next person switched the sign-in page to English and signs in as a new account (9)
  rememberUser(9);
  carryLanguage('en');
  const first = firstPaintSettings();
  assert.equal(first.uiLang, 'en');
  assert.equal(first.theme, 'system', 'nothing else of the previous user');
  // read once
  assert.equal(firstPaintSettings().uiLang, 'ja');
});

test('the carried language changes only the language of the first paint', () => {
  setStorageOwner(9);
  cacheSettings(EN);
  rememberUser(9);
  setStorageOwner(null);
  carryLanguage('zh');
  assert.deepEqual(firstPaintSettings(), { ...EN, uiLang: 'zh' });
});

test('a broken note is ignored', () => {
  session.mem.set('xexam.pendingLang.v1', 'klingon');
  assert.equal(firstPaintSettings().uiLang, 'ja');
  assert.equal(session.mem.size, 0);
});

test('the cache of the version before users is read only until the first sign-in', () => {
  local.mem.set('xexam.settings.v1', JSON.stringify(ZH));
  assert.deepEqual(firstPaintSettings(), ZH);
  rememberUser(4);
  assert.equal(local.mem.has('xexam.settings.v1'), false);
});

test('answer effects are on by default and a missing or odd value falls back to on', () => {
  assert.equal(DEFAULT_SETTINGS.answerFx, true);
  assert.equal(normalizeSettings({}).answerFx, true);
  assert.equal(normalizeSettings({ answerFx: 'no' }).answerFx, true);
  assert.equal(normalizeSettings({ answerFx: false }).answerFx, false);
});

test('notifications default to on and the time zone to auto; odd values fall back', () => {
  assert.equal(DEFAULT_SETTINGS.push, true);
  assert.equal(DEFAULT_SETTINGS.tz, 'auto');
  assert.equal(normalizeSettings({}).push, true);
  assert.equal(normalizeSettings({ push: 'no' }).push, true);
  assert.equal(normalizeSettings({ push: false }).push, false);
  assert.equal(normalizeSettings({}).tz, 'auto');
  assert.equal(normalizeSettings({ tz: 'UTC' }).tz, 'UTC');
  assert.equal(normalizeSettings({ tz: 'America/Argentina/Buenos_Aires' }).tz, 'America/Argentina/Buenos_Aires');
  assert.equal(normalizeSettings({ tz: 'Etc/GMT+5' }).tz, 'Etc/GMT+5');
  for (const bad of ['', 'Mars Base', 'a'.repeat(65), 5, null, '../x?']) assert.equal(normalizeSettings({ tz: bad }).tz, 'auto', String(bad));
});

test('langToStore: an account with a language keeps it in every browser; one without gets the language in use, once', () => {
  const s = { ...DEFAULT_SETTINGS };
  assert.equal(langToStore('zh', s, true), null, 'a new browser does not change the account');
  assert.equal(langToStore('zh', s, false), 'zh', 'the first sign-in keeps the language of the sign-in page');
  assert.equal(langToStore('en', s, false), 'en', 'also when it is the default');
  assert.equal(langToStore(null, s, false), 'en', 'an account that has always been read in English');
  // an older server does not say it: as before
  assert.equal(langToStore('zh', s, undefined), 'zh');
  assert.equal(langToStore('zh', { ...s, theme: 'dark' }, undefined), null);
  assert.equal(langToStore(null, s, undefined), null);
});

test('v3.9: what was chosen on the sign-in page paints this tab until somebody signs in', () => {
  setStorageOwner(3);
  rememberUser(3);
  cacheSettings(ZH);
  setStorageOwner(null);
  keepLook({ theme: 'light', handMode: true });
  assert.deepEqual(firstPaintSettings(), { ...ZH, theme: 'light', handMode: true });
  assert.deepEqual(pickedLook(), { theme: 'light', handMode: true }, 'a reload does not forget it');
  assert.deepEqual(cachedSettings(), ZH, 'the cache of the user stays as it is');
  keepLook({});
  assert.deepEqual(firstPaintSettings(), ZH);
  assert.equal(session.mem.size, 0);
  for (const bad of ['{broken', 'null', '7', '{"theme":"purple","uiLang":"fr","handMode":"yes","tz":"UTC"}']) {
    session.mem.set(paths.pendingLook, bad);
    assert.deepEqual(pickedLook(), {}, bad);
  }
});

test('v3.9: the account has the last word, one without own settings takes along what was chosen before the sign-in', () => {
  const picked = { theme: 'light', uiLang: 'zh', handMode: false } as const;
  assert.deepEqual(lookToStore(picked, null, ['theme', 'uiLang', 'handMode']), {});
  assert.deepEqual(lookToStore(picked, null, []), { theme: 'light', handMode: false }, 'the language has its own rule: langToStore');
  assert.deepEqual(lookToStore(picked, null, ['theme']), { handMode: false });
  assert.deepEqual(lookToStore({}, null, []), {}, 'nothing was pressed');
  assert.deepEqual(lookToStore(picked, null, undefined), {}, 'an older server does not say what the account has');
});

test('v3.9: the look a browser kept for itself moves to the account once', () => {
  assert.deepEqual(lookToStore({}, false, ['theme']), { handMode: false });
  assert.deepEqual(lookToStore({}, true, []), { handMode: true });
  assert.deepEqual(lookToStore({}, false, ['handMode']), {}, 'another device was first');
  assert.deepEqual(lookToStore({ handMode: true }, false, []), { handMode: true }, 'pressed just now');
  // until then the first paint goes by it, also with a cache of the version before
  assert.equal(legacyHand(), null);
  assert.equal(firstPaintSettings().handMode, true);
  local.mem.set(paths.legacyHand, '0');
  assert.equal(firstPaintSettings().handMode, false);
  rememberUser(3);
  local.mem.set(settingsKey(3), '{"theme":"dark"}');
  assert.deepEqual([cachedSettings().theme, cachedSettings().handMode], ['dark', false]);
  local.mem.set(settingsKey(3), '{"theme":"dark","handMode":true}');
  assert.equal(cachedSettings().handMode, true);
});

test('v3.9: everybody who used a browser before takes its look along, a new person does not', () => {
  local.mem.set(paths.legacyHand, '0');
  for (const id of [3, 4]) local.mem.set(settingsKey(id), '{"theme":"dark"}');
  assert.deepEqual([oldHandOf(3), oldHandOf(4), oldHandOf(9)], [false, false, null]);
  // user 3 signs in, and the save fails: nothing is lost, the next start tries again
  setStorageOwner(3);
  cacheSettings(EN, ['theme']);
  dropLegacyHand();
  assert.deepEqual([cachedSettingsOf(3)?.theme, oldHandOf(3)], ['light', false]);
  // then it is in the account; the other one still waits
  cacheSettings({ ...EN, handMode: false }, ['theme', 'handMode']);
  dropLegacyHand();
  assert.deepEqual([oldHandOf(3), oldHandOf(4), legacyHand()], [null, false, false]);
  setStorageOwner(4);
  cacheSettings(ZH, ['handMode']);
  dropLegacyHand();
  assert.deepEqual([oldHandOf(4), legacyHand()], [null, null], 'nobody waits any more');
  assert.equal(cachedSettingsOf(4)?.handMode, false);
});
