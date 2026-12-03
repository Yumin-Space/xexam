// v3.4 catalog contract (category picker, move one bank, AI category hints): every key exists in en, zh and ja, and the
// placeholders match.
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setUiLang, t, type MsgKey } from './index.ts';

afterEach(() => setUiLang('en'));

const LANGS = ['en', 'zh', 'ja'] as const;
const KEYS = [
  'banks.catpick.label', 'banks.catpick.new', 'banks.catpick.newTitle', 'banks.catpick.newOk', 'banks.catpick.taken', 'banks.catpick.hintNew',
  'banks.catpick.gone', 'banks.catpick.goneCancelled', 'banks.done.category', 'banks.done.catFallback', 'banks.cat.moveOne', 'banks.cat.moveOneAria', 'banks.cat.moveOneTitle',
  'banks.cat.movedOne', 'aigen.dlg.catSame', 'aigen.dlg.catMixed',
];

const holes = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();

test('every v3.4 category key exists in en, zh and ja', () => {
  for (const lang of LANGS) {
    setUiLang(lang);
    for (const k of KEYS) {
      const v = t(k as MsgKey);
      assert.ok(v && v !== k, `${lang} ${k}`);
    }
  }
});

test('the placeholders are the same in every language', () => {
  const by = (lang: (typeof LANGS)[number], k: string): string[] => {
    setUiLang(lang);
    return holes(t(k as MsgKey));
  };
  for (const k of KEYS) {
    const en = by('en', k);
    assert.deepEqual(by('zh', k), en, `zh ${k}`);
    assert.deepEqual(by('ja', k), en, `ja ${k}`);
  }
});

test('the New category button text ends with an ellipsis in every language', () => {
  for (const lang of LANGS) {
    setUiLang(lang);
    assert.ok(t('banks.catpick.new').endsWith('\u2026'), lang);
  }
});
