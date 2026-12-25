// The detail of an activity entry in the reader's language. The servers write short codes (`{"kind": "practice", "total": 12}`);
// this file says them in words: `act.k.<key>` names a key (a text with {v} takes the value inside, others get ": value"),
// `act.kv.<key>.<value>` is a whole phrase for one value (switches), and VALUES names the fixed codes. Names a person typed
// (users, banks, categories, models, hosts) are never translated. A key or a code without a text is shown as the server wrote it.
import { detailText, type DetailWords } from '../domain/activity.ts';
import { hasKey, t, tn, uiLang, type MsgKey } from './index.ts';

const text = (key: string): string | null => (hasKey(uiLang(), key) ? t(key as MsgKey) : null);

/** The keys whose values are codes; every other value is a name, a number or a host */
const CODED = new Set([
  'kind', 'rule', 'role', 'reason', 'op', 'keys', 'changed', 'secret', 'change', 'on', 'off', 'slots', 'source', 'langs', 'provider',
]);

/** Codes that already have a text somewhere else in the app (the others are `act.v.<code>`) */
const VALUES: Record<string, MsgKey> = {
  admin: 'role.admin', user: 'role.user', remember: 'auth.remember',
  practice: 'records.kind.practice', exam: 'records.kind.exam',
  theme: 'settings.theme.label', uiLang: 'settings.uiLang.label',
  answerFx: 'settings.fx.label', push: 'settings.notify', handMode: 'settings.text',
  role: 'users.field.role', banks: 'users.field.banks', newBanks: 'users.banks.later', canManageBanks: 'users.banks.manage',
  canDownloadBanks: 'users.banks.download', ai: 'users.field.ai',
  genBankSingle: 'ai.set.limit.genSingle', genBankMulti: 'ai.set.limit.genMulti', genWrongSingle: 'ai.set.limit.genSingle',
  genWrongMulti: 'ai.set.limit.genMulti', genUnlimited: 'ai.set.limit.unlimited', importUnlimited: 'ai.set.limit.unlimited',
  username: 'users.field.username', tz: 'profile.tz', retentionDays: 'ai.set.retentionDays',
  apiKey: 'ai.set.apiKey', gatewayKey: 'ai.set.gatewayKey', gatewayAuth: 'ai.set.gatewayAuth', format: 'ai.set.format',
  name: 'ai.set.conn.name', provider: 'ai.set.conn.provider', effortFamily: 'ai.set.conn.family',
  en: 'settings.lang.native.en', zh: 'settings.lang.native.zh', ja: 'settings.lang.native.ja',
};

function valueText(key: string, value: string): string {
  if (!CODED.has(key)) return value;
  if (key === 'provider') return text(`ai.set.provider.${value}`) ?? value;
  const known = VALUES[value];
  return (known ? t(known) : null) ?? text(`act.v.${value}`) ?? text(`ai.feature.${value}`) ?? text(`ai.set.limit.${value}`)
    ?? text(`ai.limits.${value}`) ?? value;
}

/** Said only in the opened entry: ids and rules that tell a reader of the list nothing */
const ONLY_OPEN = new Set(['rule', 'categoryId', 'ids', 'device', 'record', 'code', 'stored']);
/** The usual case, not worth a word anywhere */
const SILENT = new Set(['end.submit', 'all.false']);

function words(full: boolean): DetailWords {
  return {
    sep: t('act.k.sep'),
    pair: (key, values) => {
      if (!full && ONLY_OPEN.has(key)) return null;
      const one = values.length === 1 ? (values[0] as string) : null;
      if (one != null && SILENT.has(`${key}.${one}`)) return null;
      const phrase = one == null ? null : text(`act.kv.${key}.${one}`);
      if (phrase) return phrase;
      const v = values.map((x) => valueText(key, x)).join(t('common.listSep'));
      const name = `act.k.${key}`;
      const label = text(name);
      // What was changed says enough by itself: "Changed settings · Theme, Interface language"
      if (key === 'keys') return v;
      if (label == null) return `${key}: ${v}`;
      if (label.includes('{v}')) return tn(name as MsgKey, Number(one), { v });
      return label + t('act.k.colon') + v;
    },
  };
}

/** The detail of one entry as one line; `full` = the opened entry, which also names the ids and the sign-in rule */
export function activityDetail(action: string, detail: Record<string, unknown> | null | undefined, full = false): string {
  if (!detail || typeof detail !== 'object') return '';
  const { kind, total, correct, ...rest } = detail;
  // The most frequent entry reads as one phrase: "Practice · 8 of 12 correct"
  if (action === 'study.submit' && typeof kind === 'string' && typeof total === 'number' && typeof correct === 'number') {
    const more = detailText(rest, words(full));
    return [t('act.k.study', { kind: valueText('kind', kind), correct, total }), more].filter(Boolean).join(t('act.k.sep'));
  }
  return detailText(detail, words(full));
}

const VISIT_KEYS: Record<string, MsgKey> = { ai: 'nav.aiChat', result: 'title.result', wrong: 'records.wrong.title' };

/** The object of an entry: pages, AI slots and the cleared kind of AI data are codes, everything else is a name */
export function activityObject(action: string, object: string | null): string {
  if (!object) return '';
  if (action === 'page.view') {
    const k = VISIT_KEYS[object];
    return k ? t(k) : text(`act.page.${object}`) ?? text(`nav.${object}`) ?? object;
  }
  if (action === 'ai.settings.model' || action === 'ai.settings.effort') return text(`ai.set.slot.${object}`) ?? object;
  if (action === 'ai.admin.clear') return text(`act.data.${object}`) ?? object;
  return object;
}
