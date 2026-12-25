// UI translation: t('area.key', { n: 3 }) returns the text in the current UI language.
// The texts are in ./catalog, merged in ./texts.ts. Missing keys fall back to English, then to the key itself (never throws).
// v3.8: the app's script holds only the start texts (sign-in pages, "cannot reach the service", loading); the other texts of a
// language are a file of their own. setUiLang() fetches it. Until it is there t() goes on in the language shown before; at the
// start there is none yet, so the pages wait for uiTextsReady() (state/preferences.ts reads the settings, main.ts draws). When a
// language cannot be loaded, English takes its place; when that fails too, `uiTextsShown()` is false.
import type { UiLang } from '../types/api.ts';
import { inTime } from '../utils/in-time.ts';
import { UI_LANGS, type Dict } from './define.ts';
import { loaders, texts, type MsgKey } from './texts.ts';

export type { MsgKey } from './texts.ts';

export type Params = Record<string, string | number>;

/** The languages whose texts are all there */
const complete = new Set<UiLang>(UI_LANGS.filter((l) => !loaders[l]));
/** The language of t(), and the one that was asked for (they differ while its texts are on their way, or could not be loaded) */
let current: UiLang = 'en';
let wanted: UiLang = 'en';

export function uiLang(): UiLang {
  return current;
}

/** Whether t() has every text (of `uiLang()`); false only at the start, and when nothing could be loaded */
export const uiTextsShown = (): boolean => complete.has(current);

/** How long a file may take, and the pause before it is tried once more */
const LOAD_MS = 30_000;
const AGAIN_MS = 700;

export interface UiTextsEvents {
  /** Texts arrived. `other`: t() speaks another language than before; false: the start texts of this language are complete now */
  changed: (other: boolean) => void;
  /** The texts of the language that was asked for could not be loaded: the page stays in `uiLang()` */
  failed: () => void;
}
let events: UiTextsEvents = { changed: () => {}, failed: () => {} };
export function onUiTexts(e: UiTextsEvents): void {
  events = e;
}

function arrived(lang: UiLang, rest: Dict): void {
  if (complete.has(lang)) return;
  Object.assign(texts[lang], rest);
  complete.add(lang);
  // (English that was fetched in place of the wanted language counts as long as nothing better is there)
  if (lang !== wanted && complete.has(current)) return;
  const other = current !== lang;
  current = lang;
  events.changed(other);
}

const loading = new Map<UiLang, Promise<boolean>>();
/** Fetches the texts of a language; false = that did not work */
function load(lang: UiLang): Promise<boolean> {
  const from = loaders[lang];
  if (!from || complete.has(lang)) return Promise.resolve(true);
  let p = loading.get(lang);
  if (!p) {
    p = inTime(from().then((m) => arrived(lang, m.default)), LOAD_MS).then(() => true, () => false).finally(() => loading.delete(lang));
    loading.set(lang, p);
  }
  return p;
}

async function settle(): Promise<void> {
  for (;;) {
    const lang = wanted;
    if (await load(lang)) {
      if (lang === wanted) return;
      continue;
    }
    await new Promise((r) => setTimeout(r, AGAIN_MS));
    if (lang !== wanted) continue;
    if (await load(lang) || lang !== wanted) continue;
    if (!complete.has(current)) await load('en');
    if (lang !== wanted) continue;
    if (complete.has(current)) events.failed();
    return;
  }
}

let settling: Promise<void> | null = null;
/** Resolves when the texts of the language that was asked for are there, or when they cannot be had. Never rejects; tries again when they are missing */
export function uiTextsReady(): Promise<void> {
  if (complete.has(wanted)) return Promise.resolve();
  settling ??= settle().finally(() => {
    settling = null;
  });
  return settling;
}

/** Switches the language used by t(). The caller re-renders; when its texts have to be fetched, `changed` says when they are there. */
export function setUiLang(lang: UiLang): void {
  wanted = lang;
  if (complete.has(lang) || !complete.has(current)) current = lang;
  void uiTextsReady();
}

function fill(s: string, params?: Params): string {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(params, k) ? String(params[k]) : m));
}

function lookup(key: string): string {
  return texts[current][key] ?? texts.en[key] ?? key;
}

export function t(key: MsgKey, params?: Params): string {
  return fill(lookup(key), params);
}

/** Like t(), with `{n}` set to n; English uses `<key>_one` when n === 1 and that key exists. */
export function tn(key: MsgKey, n: number, params?: Params): string {
  const one = `${key}_one`;
  const s = n === 1 && texts[current][one] != null ? (texts[current][one] as string) : lookup(key);
  return fill(s, { n, ...params });
}

/**
 * Whether a key exists in a language's texts. A language that is not loaded answers with the one shown: all three have the same
 * keys, but for the English singular forms (`_one`).
 */
export function hasKey(lang: UiLang, key: string): boolean {
  return texts[complete.has(lang) ? lang : current][key] != null;
}

/** Locale tag for Intl / the html lang attribute */
export function localeTag(lang: UiLang = current): string {
  return lang === 'zh' ? 'zh-CN' : lang;
}
