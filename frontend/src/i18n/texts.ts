// All texts of the interface: every area has its own catalog file under ./catalog (so pages can be edited independently), this
// file only merges them. The unit tests use it as it is, with the three languages at once.
// In the app vite.config.ts (`uiTexts()`) puts a smaller module in its place: `texts` then holds only the start texts
// (`isStartKey`), and `loaders` fetches the rest of one language, a file of its own. index.ts is the only one that imports this file.
import type { UiLang } from '../types/api.ts';
import type { Dict } from './define.ts';
import common from './catalog/common.ts';
import home from './catalog/home.ts';
import banks from './catalog/banks.ts';
import records from './catalog/records.ts';
import settings from './catalog/settings.ts';
import quiz from './catalog/quiz.ts';
import result from './catalog/result.ts';
import about from './catalog/about.ts';
import auth from './catalog/auth.ts';
import users from './catalog/users.ts';
import logs from './catalog/logs.ts';
import ai from './catalog/ai.ts';
import aiplus from './catalog/aiplus.ts';
import aigen from './catalog/aigen.ts';
import act from './catalog/act.ts';
import dash from './catalog/dash.ts';
import profile from './catalog/profile.ts';
import guide from './catalog/guide.ts';
import devices from './catalog/devices.ts';

export type MsgKey =
  | keyof typeof common.en
  | keyof typeof home.en
  | keyof typeof banks.en
  | keyof typeof records.en
  | keyof typeof settings.en
  | keyof typeof quiz.en
  | keyof typeof result.en
  | keyof typeof about.en
  | keyof typeof auth.en
  | keyof typeof users.en
  | keyof typeof logs.en
  | keyof typeof ai.en
  | keyof typeof aiplus.en
  | keyof typeof aigen.en
  | keyof typeof act.en
  | keyof typeof dash.en
  | keyof typeof profile.en
  | keyof typeof guide.en
  | keyof typeof devices.en;

const ALL = [common, home, banks, records, settings, quiz, result, about, auth, users, logs, ai, aiplus, aigen, act, dash, profile, guide, devices];

export const texts: Record<UiLang, Dict> = {
  en: Object.assign({}, ...ALL.map((c) => c.en)) as Dict,
  zh: Object.assign({}, ...ALL.map((c) => c.zh)) as Dict,
  ja: Object.assign({}, ...ALL.map((c) => c.ja)) as Dict,
};

/** Fetches the texts of a language that `texts` does not hold yet; null: they are all there */
export const loaders: Record<UiLang, (() => Promise<{ default: Dict }>) | null> = { en: null, zh: null, ja: null };

/**
 * The start texts: what can be on screen before the texts of the language are there, or when they cannot be loaded (the loading
 * line, "cannot reach the service", the sign-in pages and their errors). They are in the app's script, in all three languages.
 */
export const isStartKey = (key: string): boolean =>
  /^(?:app|auth|err|footer|settings\.lang\.native)\./.test(key)
  || ['common.ok', 'common.cancel', 'common.retry', 'common.loading', 'nav.handOn', 'nav.handOff', 'nav.themeToLight', 'nav.themeToDark'].includes(key);
