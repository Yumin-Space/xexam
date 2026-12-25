// Applying and saving the settings (theme, UI language, auto-advance, question language).
// The server (data directory) is the source of truth; see settings-cache.ts for the browser-side first-paint cache.
import { fetchSettings, resetSettings as apiResetSettings, saveSettings } from '../api/settings.ts';
import { barColor } from '../domain/theme-color.ts';
import { localeTag, setUiLang, uiTextsReady } from '../i18n/index.ts';
import type { Settings, SettingsAnswer } from '../types/api.ts';
import { cacheSettings, DEFAULT_SETTINGS, normalizeSettings } from './settings-cache.ts';
import { paths, storageOwner } from './storage-keys.ts';
import { S } from './store.ts';

function systemDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Whether the page is currently drawn dark */
export function isDark(s: Settings = S.settings): boolean {
  return s.theme === 'dark' || (s.theme === 'system' && systemDark());
}

/** Applies theme and UI language to the document (does not re-render). */
export function applySettings(s: Settings): void {
  setUiLang(s.uiLang);
  const root = document.documentElement;
  root.lang = localeTag(s.uiLang);
  if (s.theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = s.theme;
  // index.html has two theme-color metas (light / dark system); every one gets its colour, so a forced theme wins on both
  for (const bar of document.querySelectorAll('meta[name="theme-color"]')) {
    bar.setAttribute('content', barColor(s.theme, bar.getAttribute('media'), systemDark()));
  }
}

/** Keeps the browser bar colour in step when the system theme changes while "follow system" is selected; `after` then
 *  refreshes what shows the look (the top bar's toggle). */
export function watchSystemTheme(after?: () => void): void {
  if (typeof window.matchMedia !== 'function') return;
  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = (): void => {
    if (S.settings.theme !== 'system') return;
    applySettings(S.settings);
    after?.();
  };
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
}

function adopt(s: Settings): void {
  S.settings = normalizeSettings(s);
  cacheSettings(S.settings);
  applySettings(S.settings);
}

/** Paints with settings from the browser cache (a user's own cache once they signed in); nothing is saved. */
export function showCachedSettings(s: Settings): void {
  S.settings = normalizeSettings(s);
  applySettings(S.settings);
}

// v3.5: changes made quickly one after another. Each is shown at once; the requests go out one at a time, in order, and the page
// always shows the last settings the server confirmed plus the changes still waiting, so neither a failure nor an older
// answer takes another change back.

/** A change that is shown but not confirmed yet, and the user it belongs to */
interface WaitingChange {
  patch: Partial<Settings>;
  owner: number | null;
}

let waiting: WaitingChange[] = [];
/** The last settings the server confirmed (only read while changes are waiting; without any, S.settings is that) */
let confirmed: Settings = S.settings;
/** The end of the queue; it never rejects */
let queue: Promise<unknown> = Promise.resolve();

function enqueue(run: () => Promise<void>): Promise<void> {
  const p = queue.then(run);
  queue = p.catch(() => {});
  return p;
}

/** Shows `confirmed` with the signed-in user's waiting changes on top */
function showConfirmed(s: Settings): void {
  confirmed = s;
  const owner = storageOwner();
  adopt(waiting.reduce<Settings>((a, w) => (w.owner === owner ? { ...a, ...w.patch } : a), s));
}

/** v3.8: whether the user has a stored interface language, as the server said last (undefined: an older server) */
let langStored: boolean | undefined;
export const uiLangStored = (): boolean | undefined => langStored;

function noted(a: SettingsAnswer): Settings {
  langStored = a.uiLangSet;
  return a;
}

/** At the start: also waits for the texts of the interface language, so the first page is never drawn without them */
export async function loadSettings(): Promise<void> {
  showConfirmed(noted(await fetchSettings()));
  await uiTextsReady();
}

/** Counts the changes made on this page: an answer that was asked for before one is older than it */
let changes = 0;

/**
 * v3.8: the settings changed on another device: reads them again. 'waiting': a change of this page is on its way (or was made
 * meanwhile), nothing was taken; 'same': they are what the page shows already.
 */
export async function refreshSettings(): Promise<'waiting' | 'same' | 'changed'> {
  if (waiting.length) return 'waiting';
  const before = changes;
  const owner = storageOwner();
  const s = normalizeSettings(noted(await fetchSettings()));
  if (changes !== before || waiting.length || storageOwner() !== owner) return 'waiting';
  if (JSON.stringify(s) === JSON.stringify(normalizeSettings(S.settings))) return 'same';
  showConfirmed(s);
  return 'changed';
}

/**
 * Saves part of the settings. Applied immediately (optimistic); on failure only this change goes back (unless a later one set
 * the same setting again) and the error is thrown. `rerender` is called after the optimistic change and again after the server
 * answered. A change still waiting when somebody else signs in is dropped, never sent for them.
 */
export async function updateSettings(patch: Partial<Settings>, rerender: () => void): Promise<void> {
  if (!waiting.length) confirmed = S.settings;
  const change: WaitingChange = { patch, owner: storageOwner() };
  const mine = (): boolean => storageOwner() === change.owner;
  waiting.push(change);
  changes += 1;
  adopt({ ...S.settings, ...patch });
  rerender();
  await enqueue(async () => {
    let answer: Settings | null = null;
    try {
      if (mine()) answer = noted(await saveSettings(patch));
    } finally {
      waiting = waiting.filter((w) => w !== change);
      if (mine()) {
        showConfirmed(answer ?? confirmed);
        rerender();
      }
    }
  });
}

/**
 * Restores theme, UI language, auto-advance and answer effects to their defaults (the question language is kept). It waits for
 * the changes made before it.
 */
export async function resetSettings(rerender: () => void): Promise<void> {
  const owner = storageOwner();
  changes += 1;
  await enqueue(async () => {
    if (storageOwner() !== owner) return;
    const answer = noted(await apiResetSettings());
    changes += 1;
    if (storageOwner() !== owner) return;
    showConfirmed(answer);
    rerender();
  });
}

/**
 * One-time migration: before v0.5 the question language lived only in this browser. If the server still has the default
 * and this browser remembers another language, move it to the server once, then forget the browser copy. True: it was moved.
 */
export async function migrateBrowserQuestionLang(): Promise<boolean> {
  let local: string | null = null;
  try {
    local = localStorage.getItem(paths.lang);
  } catch {
    return false;
  }
  if (local !== 'zh' && local !== 'en' && local !== 'ja') return false;
  const move = local !== S.settings.questionLang && S.settings.questionLang === DEFAULT_SETTINGS.questionLang;
  try {
    if (move) await updateSettings({ questionLang: local }, () => {});
    localStorage.removeItem(paths.lang);
  } catch {
    /* try again next time */
  }
  return move;
}
