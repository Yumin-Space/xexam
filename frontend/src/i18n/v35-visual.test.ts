// v3.5 texts: the models note names the tab as the page does, a failed sign-in does not read "Signed in", the finish buttons'
// saving text exists. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { setUiLang, t } from './index.ts';

afterEach(() => setUiLang('en'));

test('the note of the AI settings models names the users tab by its full label', () => {
  for (const lang of ['en', 'zh', 'ja'] as const) {
    setUiLang(lang);
    assert.ok(t('ai.set.models.note').includes(t('ai.set.tab.users')), lang);
  }
});

test('the sign-in action reads the same beside Success and Failed', () => {
  assert.equal(t('act.a.auth.signin'), 'Sign-in');
});

test('the saving text of the finish buttons', () => {
  const texts = (['en', 'zh', 'ja'] as const).map((lang) => {
    setUiLang(lang);
    return [t('quiz.saving'), t('quiz.savingShort')];
  });
  assert.deepEqual(texts, [['Saving…', 'Saving'], ['保存中…', '保存中'], ['保存中…', '保存中']]);
});
