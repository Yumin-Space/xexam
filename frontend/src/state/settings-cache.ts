// Settings are stored on the server (data directory), per user. This browser copy is only a first-paint cache, so the page
// does not flash the wrong theme or language before /api/settings answers; the server value always wins once loaded.
// The cache is kept per user (storage-keys.ts). Before anyone is signed in (the sign-in page, the "choose a new password"
// page) the page uses the cache of the user who signed in last on this browser, else the browser's language.
import type { QuestionLang, Settings, Theme, UiLang } from '../types/api.ts';
import { isUiLang } from '../i18n/define.ts';
import { paths, settingsKey, storageOwner } from './storage-keys.ts';

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  theme: 'system',
  uiLang: 'en',
  autoAdvance: false,
  questionLang: 'en',
  answerFx: true,
  push: true,
  tz: 'auto',
  handMode: true,
});

const isTheme = (v: unknown): v is Theme => v === 'system' || v === 'light' || v === 'dark';
const isQuestionLang = (v: unknown): v is QuestionLang => v === 'ja' || v === 'zh' || v === 'en';

/** 'auto', or an IANA-looking zone name: 1..64 chars of [A-Za-z0-9_+\-/] (the server validates it for real) */
const isTz = (v: unknown): v is string => typeof v === 'string' && v.length <= 64 && /^[A-Za-z0-9_+\-/]+$/.test(v);

/** Accepts anything; returns a complete, valid Settings object (invalid fields fall back to the defaults). */
export function normalizeSettings(raw: unknown): Settings {
  const o = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    theme: isTheme(o.theme) ? o.theme : DEFAULT_SETTINGS.theme,
    uiLang: isUiLang(o.uiLang) ? o.uiLang : DEFAULT_SETTINGS.uiLang,
    autoAdvance: typeof o.autoAdvance === 'boolean' ? o.autoAdvance : DEFAULT_SETTINGS.autoAdvance,
    questionLang: isQuestionLang(o.questionLang) ? o.questionLang : DEFAULT_SETTINGS.questionLang,
    answerFx: typeof o.answerFx === 'boolean' ? o.answerFx : DEFAULT_SETTINGS.answerFx,
    push: typeof o.push === 'boolean' ? o.push : DEFAULT_SETTINGS.push,
    tz: isTz(o.tz) ? o.tz : DEFAULT_SETTINGS.tz,
    handMode: typeof o.handMode === 'boolean' ? o.handMode : DEFAULT_SETTINGS.handMode,
  };
}

/** The first of the browser's preferred languages that the interface has (en / zh / ja), else English */
export function browserUiLang(): UiLang {
  const list = typeof navigator === 'undefined' ? [] : navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of list) {
    const base = String(tag ?? '').toLowerCase().split('-')[0];
    if (isUiLang(base)) return base;
  }
  return 'en';
}

/** The look this browser showed everybody up to v3.8; null: none was chosen, or everybody who used this browser has taken it along */
export function legacyHand(): boolean | null {
  try {
    const v = localStorage.getItem(paths.legacyHand);
    return v === null ? null : v !== '0';
  } catch {
    return null;
  }
}

/**
 * The look this browser showed one user up to v3.8, as long as it is not in their account: their cache here is from before v3.9 and does not
 * know the look ([`cacheSettings`] keeps it so until then). null: none, also for somebody who is new to this browser.
 */
export function oldHandOf(userId: number): boolean | null {
  try {
    const raw = localStorage.getItem(settingsKey(userId));
    return raw !== null && (JSON.parse(raw) as Partial<Settings> | null)?.handMode === undefined ? legacyHand() : null;
  } catch {
    return null;
  }
}

/** Removes the browser's old look once nobody waits for it */
export function dropLegacyHand(): void {
  if (legacyHand() === null) return;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i), id = Number(/^xexam\.u(\d+)\./.exec(key ?? '')?.[1]);
      if (key === settingsKey(id) && oldHandOf(id) !== null) return;
    }
    localStorage.removeItem(paths.legacyHand);
  } catch {
    /* only an old copy */
  }
}

function read(key: string): Settings | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return null;
    const o = JSON.parse(raw) as Partial<Settings> | null;
    // (a cache written before v3.9 does not know the look)
    return normalizeSettings({ ...o, handMode: o?.handMode ?? legacyHand() });
  } catch {
    return null;
  }
}

/** The id of the user who signed in last on this browser (null if none, or not readable) */
export function lastUserId(): number | null {
  try {
    const v = Number(localStorage.getItem(paths.lastUser));
    return Number.isSafeInteger(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}

/** The cached settings of one user, or null when this browser has none for them */
export function cachedSettingsOf(userId: number): Settings | null {
  return read(settingsKey(userId));
}

/**
 * Settings for the first paint, before the sign-in is known: the cache of the user who signed in last on this browser (or
 * the cache of the version before users existed), else the defaults with the browser's language.
 */
export function cachedSettings(): Settings {
  const last = lastUserId();
  return (last != null ? read(settingsKey(last)) : null) ?? read(paths.legacySettings) ?? normalizeSettings({ ...DEFAULT_SETTINGS, uiLang: browserUiLang(), handMode: legacyHand() });
}

/**
 * The settings of the very first paint: [`cachedSettings`], with what was chosen on the sign-in page of this tab ([`pickedLook`]),
 * and with the language of the sign-in page when a sign-in just
 * reloaded the page (see [`carryLanguage`]); that note is read once and removed.
 */
export function firstPaintSettings(): Settings {
  const base = { ...cachedSettings(), ...pickedLook() };
  let carried: string | null = null;
  try {
    carried = sessionStorage.getItem(paths.pendingLang);
    sessionStorage.removeItem(paths.pendingLang);
  } catch {
    /* not available: the cache decides */
  }
  return isUiLang(carried) ? { ...base, uiLang: carried } : base;
}

/** v3.9: what the keys of the sign-in page change */
export type Look = Partial<Pick<Settings, 'theme' | 'uiLang' | 'handMode'>>;

/** What was chosen on the sign-in page of this tab (sessionStorage), until somebody signs in; {}: nothing */
export function pickedLook(): Look {
  try {
    const o = JSON.parse(sessionStorage.getItem(paths.pendingLook) ?? '{}') as Record<string, unknown>;
    return {
      ...(isTheme(o.theme) ? { theme: o.theme } : {}),
      ...(isUiLang(o.uiLang) ? { uiLang: o.uiLang } : {}),
      ...(typeof o.handMode === 'boolean' ? { handMode: o.handMode } : {}),
    };
  } catch {
    return {};
  }
}

/** Keeps it for this tab, also over a reload; {}: forgets it */
export function keepLook(look: Look): void {
  try {
    if (Object.keys(look).length) sessionStorage.setItem(paths.pendingLook, JSON.stringify(look));
    else sessionStorage.removeItem(paths.pendingLook);
  } catch {
    /* not available: the choice lasts until the page is loaded again */
  }
}

/**
 * v3.9 (owner): the account's own settings always count, the keys of the sign-in page change that page only. What an account has not
 * stored yet it takes, once, from what was chosen there, or for the hand-written look from what this browser showed that person up to v3.8
 * (`browserHand`, [`oldHandOf`]). `stored`: the keys the
 * account has (undefined: an older server does not say it: nothing). The language: [`langToStore`].
 */
export function lookToStore(picked: Look, browserHand: boolean | null, stored: readonly string[] | undefined): Look {
  if (!stored) return {};
  const hand = picked.handMode ?? browserHand;
  return {
    ...(picked.theme && !stored.includes('theme') ? { theme: picked.theme } : {}),
    ...(hand !== null && !stored.includes('handMode') ? { handMode: hand } : {}),
  };
}

/** Keeps the sign-in page's language for the page load that follows (read by [`firstPaintSettings`]). */
export function carryLanguage(lang: UiLang): void {
  try {
    sessionStorage.setItem(paths.pendingLang, lang);
  } catch {
    /* the next page falls back to the cache */
  }
}

/**
 * v3.8: the interface language to store for the user after a sign-in (null = none). `stored`: whether the account has one already
 * (`uiLangSet`): then a new browser never changes it. Else the account gets the language in use once: `picked`, the one of the
 * sign-in page on a browser that is new to this user, or the one they have been reading (also when that is the default). An older
 * server does not say it (undefined): the picked one, while all settings are still the defaults.
 */
export function langToStore(picked: UiLang | null, s: Settings, stored: boolean | undefined): UiLang | null {
  if (stored !== undefined) return stored ? null : picked ?? s.uiLang;
  const D = DEFAULT_SETTINGS;
  const untouched = s.theme === D.theme && s.uiLang === D.uiLang && s.autoAdvance === D.autoAdvance && s.questionLang === D.questionLang;
  return picked && picked !== s.uiLang && untouched ? picked : null;
}

/**
 * Caches the settings of the signed-in user (nothing when nobody is signed in). `stored`: the keys the account has, as in [`lookToStore`]. A look
 * from before v3.9 that is not among them yet stays out of the cache, so a save that failed is tried again at the next start.
 */
export function cacheSettings(s: Settings, stored?: readonly string[]): void {
  const id = storageOwner();
  if (id == null) return;
  const waits = !stored?.includes('handMode') && oldHandOf(id) !== null;
  try {
    localStorage.setItem(settingsKey(id), JSON.stringify(waits ? { ...s, handMode: undefined } : s));
  } catch {
    /* only a cache */
  }
}

/** Remembers who signed in last on this browser (for the first paint of the next visit) */
export function rememberUser(userId: number): void {
  try {
    localStorage.setItem(paths.lastUser, String(userId));
    // The single-user cache of earlier versions is no longer needed once a user's own cache exists
    localStorage.removeItem(paths.legacySettings);
  } catch {
    /* only a cache */
  }
}
