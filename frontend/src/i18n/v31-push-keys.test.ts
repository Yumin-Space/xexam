// v3.1 catalog contract (notification gate, switches tab, Settings lock): every key exists in en, zh and ja, and placeholders fill.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setUiLang, t, tn, type MsgKey } from './index.ts';

afterEach(() => setUiLang('en'));

const LANGS = ['en', 'zh', 'ja'] as const;
const KEYS = [
  'guide.gate.choice.title', 'guide.gate.choice.text', 'guide.gate.required.title', 'guide.gate.required.text', 'guide.gate.allow', 'guide.gate.later',
  'guide.gate.laterFailed', 'guide.gate.signOut', 'guide.gate.back', 'settings.notify.required', 'users.tab.push', 'users.tab.pushShort', 'users.push.title',
  'users.push.enabled.label', 'users.push.enabled.desc', 'users.push.required.label', 'users.push.required.desc',
  'users.push.required.needFeature', 'users.push.state', 'users.push.on', 'users.push.off', 'users.act.pushOn', 'users.act.pushOnNone', 'users.act.pushOff',
  'users.push.failed',
  'users.kinds.title', 'users.kinds.desc', 'users.kinds.remind', 'users.kinds.bank', 'users.kinds.grant', 'users.kinds.version', 'users.kinds.test',
  'users.kinds.window', 'users.kinds.sep', 'users.kinds.from', 'users.kinds.to', 'users.kinds.allDay', 'users.kinds.nextDay', 'users.kinds.alwaysOn',
];

test('every v3.1 notification key exists in en, zh and ja', () => {
  for (const lang of LANGS) {
    setUiLang(lang);
    for (const k of KEYS) {
      const v = t(k as MsgKey);
      assert.ok(v && v !== k, `${lang} ${k}`);
    }
  }
});

test('the binding titles and labels', () => {
  const want: Record<string, [string, string, string]> = {
    'guide.gate.choice.title': ['Turn on notifications?', '要开启通知吗？', '通知をオンにしますか？'],
    'guide.gate.allow': ['Allow notifications', '允许通知', '通知を許可'],
    'guide.gate.later': ['Not now', '暂不开启', '今はしない'],
    'guide.gate.required.title': ['Notifications required', '需要开启通知', '通知が必要です'],
    'guide.gate.signOut': ['Sign out', '退出登录', 'ログアウト'],
    'users.tab.push': ['User notifications', '用户推送', 'ユーザー通知'],
    'users.push.enabled.label': ['Notifications', '通知功能', '通知機能'],
    'users.push.required.label': ['Require notifications', '强制开启通知', '通知を必須にする'],
    'users.push.required.needFeature': ['Turn on the notification feature first', '需要先开启通知功能', '先に通知機能をオンにしてください'],
    'settings.notify.required': ['Notifications stay on', '通知保持开启', '通知は常にオンです'],
  };
  LANGS.forEach((lang, i) => {
    setUiLang(lang);
    for (const [k, v] of Object.entries(want)) assert.equal(t(k as MsgKey), v[i], `${lang} ${k}`);
  });
});

test('placeholders are filled in every language', () => {
  for (const lang of LANGS) {
    setUiLang(lang);
    const devs = tn('users.act.pushOn', 3, { k: 1, n: 3, name: 'demo' });
    assert.ok(devs.includes('1') && devs.includes('3') && devs.includes('demo') && !devs.includes('{'), lang);
    assert.ok(!tn('users.act.pushOn', 1, { k: 1, n: 1, name: 'demo' }).includes('{'), lang);
    assert.ok(t('guide.gate.laterFailed', { reason: 'x' }).includes('x'), lang);
    assert.ok(t('users.push.failed', { reason: 'x' }).includes('x'), lang);
  }
});
