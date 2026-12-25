import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { activityDetail, activityObject } from './activity-detail.ts';
import { setUiLang } from './index.ts';

afterEach(() => setUiLang('en'));

test('activityDetail: keys and codes in the language of the reader', () => {
  setUiLang('zh');
  assert.equal(activityDetail('settings.update', { keys: ['theme', 'uiLang'] }), '主题、界面语言');
  assert.equal(activityDetail('study.submit', { kind: 'practice', total: 12, correct: 8, end: null }), '练习 · 答对 8 / 12 题');
  assert.equal(activityDetail('study.submit', { kind: 'exam', total: 12, correct: 8, end: 'submit' }), '考试 · 答对 8 / 12 题');
  assert.equal(activityDetail('study.submit', { kind: 'exam', total: 12, correct: 8, end: 'timeUp' }), '考试 · 答对 8 / 12 题；时间到，自动交卷');
  assert.equal(activityDetail('auth.lock', { round: 1, minutes: 1 }), '第 1 次锁定；锁定 1 分钟');
  assert.equal(activityDetail('ai.users.features', { on: ['chat', 'hint'], off: [] }), '开启：AI 对话、AI 提示');
  assert.equal(activityDetail('ai.users.features', { suspended: true }), '已暂停 AI+');
  setUiLang('ja');
  assert.equal(activityDetail('settings.update', { keys: ['theme', 'uiLang'] }), 'テーマ、表示言語');
  assert.equal(activityDetail('system.aiLink', { state: 'up' }), '接続中');
  setUiLang('en');
  assert.equal(activityDetail('bank.import', { sheets: 1, questions: 30 }), '1 sheet; 30 questions');
  assert.equal(activityDetail('users.update', { changed: ['role', 'banks'], role: 'admin' }), 'Changed: Role, Question banks; Role: Administrator');
});

test('activityDetail: names stay as they are, unknown keys and codes are shown raw, hosts keep the arrow', () => {
  setUiLang('zh');
  // a category called "user" is a name, not the role
  assert.equal(activityDetail('bank.categories', { op: 'create', name: 'user' }), '操作：新建；名称：user');
  assert.equal(activityDetail('ai.x', { futureKey: 'x', keys: ['futureCode'] }), 'futureKey: x；futureCode');
  assert.equal(activityDetail('ai.settings.keyReuse', { oldHost: 'old.example.com', newHost: 'api.example.com' }), 'old.example.com → api.example.com');
  assert.equal(activityDetail('auth.signin', null), '');
});

test('activityDetail: ids and the sign-in rule only in the opened entry', () => {
  setUiLang('zh');
  assert.equal(activityDetail('auth.signin', { rule: 'admin' }), '');
  assert.equal(activityDetail('auth.signin', { rule: 'admin' }, true), '登录有效期：管理员');
  assert.equal(activityDetail('bank.categoryMove', { count: 2, categoryId: 7 }), '数量：2');
  assert.equal(activityDetail('bank.categoryMove', { count: 2, categoryId: 7 }, true), '数量：2；分类编号：7');
});

test('activityObject: pages and codes in words, names untouched', () => {
  setUiLang('zh');
  assert.equal(activityObject('page.view', 'home'), '主页');
  assert.equal(activityObject('page.view', 'quiz'), '答题页');
  assert.equal(activityObject('page.view', 'ai'), 'AI 对话');
  assert.equal(activityObject('ai.settings.model', 'default'), '默认模型');
  assert.equal(activityObject('users.update', 'default'), 'default');
  assert.equal(activityObject('auth.signin', null), '');
});
