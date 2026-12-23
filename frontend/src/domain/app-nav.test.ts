import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EDGE_EXEMPT_SELECTOR, backDepth, backKey, edgeBlock, isForeign, linkHash, pageDepth, planBack, quizBackSteps, quizMark, swipeKind,
  upRoute,
  type BackSnap,
} from './app-nav.ts';
import { parseHash } from '../router.ts';

const hashes: [string, number][] = [
  ['#/', 0], ['#/study', 1], ['#/banks', 1], ['#/users', 1], ['#/users/4/records', 2], ['#/users/4/records/9', 3],
  ['#/logs', 1], ['#/records', 1], ['#/records/7', 2], ['#/records/wrong', 2], ['#/settings', 1], ['#/profile', 1],
  ['#/about', 1], ['#/quiz', 2], ['#/result', 1], ['#/ai', 1], ['#/ai-settings', 1],
];
test('pageDepth: all 17 routes', () => {
  assert.equal(hashes.length, 17);
  for (const [h, n] of hashes) assert.equal(pageDepth(parseHash(h)), n, h);
});

const snap = (hash: string, extra: Partial<BackSnap> = {}): BackSnap => ({
  route: parseHash(hash), ready: true, authView: false, gate: false, dialog: 'none', layers: {}, ...extra,
});

test('upRoute', () => {
  assert.deepEqual(upRoute(parseHash('#/records/7')), { name: 'records' });
  assert.deepEqual(upRoute(parseHash('#/users/4/records')), { name: 'users' });
  assert.deepEqual(upRoute(parseHash('#/users/4/records/9')), { name: 'userRecords', user: 4 });
  assert.deepEqual(upRoute(parseHash('#/records/wrong')), { name: 'records' });
  assert.deepEqual(upRoute(parseHash('#/result')), { name: 'home' });
  assert.equal(upRoute(parseHash('#/')), null);
});

test('backDepth: pages, layers, forced zero', () => {
  assert.equal(backDepth(snap('#/')), 0);
  assert.equal(backDepth(snap('#/', { layers: { menu: true } })), 1);
  assert.equal(backDepth(snap('#/', { layers: { dashBank: true } })), 1);
  assert.equal(backDepth(snap('#/quiz', { layers: { qzSheet: true } })), 3);
  assert.equal(backDepth(snap('#/users/4/records/9')), 3);
  assert.equal(backDepth(snap('#/ai', { layers: { aiDrawer: true } })), 2);
  assert.equal(backDepth(snap('#/ai', { layers: { aiMemory: true } })), 2);
  assert.equal(backDepth(snap('#/records/7', { ready: false })), 0);
  assert.equal(backDepth(snap('#/records/7', { authView: true })), 0);
  assert.equal(backDepth(snap('#/records/7', { gate: true })), 0);
  // dialogs are not counted (Chrome keeps their own watchers)
  assert.equal(backDepth(snap('#/records', { dialog: 'other' })), 1);
});

test('planBack: every row of 2.3', () => {
  assert.deepEqual(planBack(snap('#/records', { dialog: 'other' })), { close: 'dialog', to: null });
  assert.deepEqual(planBack(snap('#/ai-settings', { dialog: 'viewer' })), { close: 'dialog', to: null });
  assert.deepEqual(planBack(snap('#/ai-settings', { dialog: 'viewer', layers: { viewerChat: true } })), { close: 'viewerChat', to: null });
  // dialog beats layers
  assert.deepEqual(planBack(snap('#/quiz', { dialog: 'other', layers: { qzSheet: true } })), { close: 'dialog', to: null });
  // layer order
  assert.equal(planBack(snap('#/quiz', { layers: { qzSheet: true, menu: true } })).close, 'qzSheet');
  assert.equal(planBack(snap('#/ai', { layers: { aiDrawer: true, aiMemory: true } })).close, 'aiDrawer');
  assert.deepEqual(planBack(snap('#/', { layers: { menu: true } })), { close: 'menu', to: null });
  assert.deepEqual(planBack(snap('#/', { layers: { dashBank: true } })), { close: 'dashBank', to: null });
  assert.deepEqual(planBack(snap('#/ai', { layers: { aiMemory: true } })), { close: 'aiMemory', to: null });
  // pages
  assert.deepEqual(planBack(snap('#/records/7')), { close: null, to: { name: 'records' } });
  assert.deepEqual(planBack(snap('#/users/4/records')), { close: null, to: { name: 'users' } });
  assert.deepEqual(planBack(snap('#/users/4/records/9')), { close: null, to: { name: 'userRecords', user: 4 } });
  assert.deepEqual(planBack(snap('#/quiz')), { close: null, to: 'leaveQuiz' });
  assert.deepEqual(planBack(snap('#/result')), { close: null, to: { name: 'home' } });
  assert.deepEqual(planBack(snap('#/records/wrong')), { close: null, to: { name: 'records' } });
  assert.deepEqual(planBack(snap('#/')), { close: null, to: null });
  // depth forced to 0
  assert.deepEqual(planBack(snap('#/records/7', { ready: false })), { close: null, to: null });
  assert.deepEqual(planBack(snap('#/quiz', { authView: true, layers: { menu: true } })), { close: null, to: null });
  assert.deepEqual(planBack(snap('#/records', { gate: true })), { close: null, to: null });
});

test('swipeKind: only the seven', () => {
  assert.equal(swipeKind(snap('#/records/7')), 'record');
  assert.equal(swipeKind(snap('#/records/wrong')), 'wrong');
  assert.equal(swipeKind(snap('#/users/4/records')), 'userRecords');
  assert.equal(swipeKind(snap('#/users/4/records/9')), 'userRecord');
  assert.equal(swipeKind(snap('#/ai-settings', { dialog: 'viewer' })), 'viewerList');
  assert.equal(swipeKind(snap('#/ai-settings', { dialog: 'viewer', layers: { viewerChat: true } })), 'viewerChat');
  assert.equal(swipeKind(snap('#/ai', { layers: { aiMemory: true } })), 'aiMemory');
  for (const [h] of hashes) {
    if (['#/records/7', '#/records/wrong', '#/users/4/records', '#/users/4/records/9'].includes(h)) continue;
    assert.equal(swipeKind(snap(h)), null, h);
  }
  // disarmed
  assert.equal(swipeKind(snap('#/records/7', { layers: { menu: true } })), null);
  assert.equal(swipeKind(snap('#/records/7', { dialog: 'other' })), null);
  assert.equal(swipeKind(snap('#/ai', { layers: { aiMemory: true, aiDrawer: true } })), null);
  assert.equal(swipeKind(snap('#/ai-settings', { dialog: 'viewer', layers: { menu: true } })), null);
  assert.equal(swipeKind(snap('#/records/7', { authView: true })), null);
  assert.equal(swipeKind(snap('#/records/7', { ready: false })), null);
});

test('linkHash', () => {
  const ok = { href: '#/records/7', button: 0 };
  assert.equal(linkHash(ok), '#/records/7');
  assert.equal(linkHash({ ...ok, href: '#/ai-settings?tab=users' }), '#/ai-settings?tab=users');
  assert.equal(linkHash({ ...ok, target: '_blank' }), null);
  assert.equal(linkHash({ ...ok, target: '_self' }), '#/records/7');
  assert.equal(linkHash({ ...ok, download: true }), null);
  assert.equal(linkHash({ ...ok, ctrlKey: true }), null);
  assert.equal(linkHash({ ...ok, metaKey: true }), null);
  assert.equal(linkHash({ ...ok, shiftKey: true }), null);
  assert.equal(linkHash({ ...ok, altKey: true }), null);
  assert.equal(linkHash({ ...ok, button: 1 }), null);
  assert.equal(linkHash({ ...ok, defaultPrevented: true }), null);
  assert.equal(linkHash({ ...ok, href: 'https://example.com/#/x' }), null);
  assert.equal(linkHash({ ...ok, href: '#top' }), null);
  assert.equal(linkHash({ ...ok, href: null }), null);
});

test('edgeBlock', () => {
  const e = { touches: 1, x: 5, width: 390, insetL: 0, insetR: 0, onControl: false };
  assert.equal(edgeBlock(e), true);
  assert.equal(edgeBlock({ ...e, x: 20 }), true);
  assert.equal(edgeBlock({ ...e, x: 21 }), false);
  assert.equal(edgeBlock({ ...e, x: 21, insetL: 47 }), true);
  assert.equal(edgeBlock({ ...e, x: 67, insetL: 47 }), true);
  assert.equal(edgeBlock({ ...e, x: 68, insetL: 47 }), false);
  assert.equal(edgeBlock({ ...e, x: 370 }), true);
  assert.equal(edgeBlock({ ...e, x: 369 }), false);
  assert.equal(edgeBlock({ ...e, x: 349, insetR: 21 }), true);
  assert.equal(edgeBlock({ ...e, x: 348, insetR: 21 }), false);
  assert.equal(edgeBlock({ ...e, onControl: true }), false);
  assert.equal(edgeBlock({ ...e, touches: 2 }), false);
  assert.equal(edgeBlock({ ...e, touches: 0 }), false);
  assert.match(EDGE_EXEMPT_SELECTOR, /\[contenteditable\]/);
});

test('backKey', () => {
  const k = (key: string, extra: object = {}) => ({ kind: 'key' as const, key, ...extra });
  assert.equal(backKey(k('ArrowLeft', { altKey: true }), false), 'back');
  assert.equal(backKey(k('ArrowRight', { altKey: true }), false), 'forward');
  assert.equal(backKey(k('ArrowLeft'), false), null);
  assert.equal(backKey(k('ArrowLeft', { altKey: true, ctrlKey: true }), false), null);
  assert.equal(backKey(k('ArrowLeft', { altKey: true, shiftKey: true }), false), null);
  assert.equal(backKey(k('[', { metaKey: true }), true), 'back');
  assert.equal(backKey(k(']', { metaKey: true }), true), 'forward');
  assert.equal(backKey(k('ArrowLeft', { altKey: true }), true), null);
  assert.equal(backKey(k('[', { metaKey: true, altKey: true }), true), null);
  assert.equal(backKey(k('[', { metaKey: true }), false), null);
  assert.equal(backKey(k('BrowserBack'), false), 'back');
  assert.equal(backKey(k('BrowserForward'), true), 'forward');
  assert.equal(backKey(k('ArrowLeft', { altKey: true, editable: true }), false), null);
  assert.equal(backKey(k('[', { metaKey: true, editable: true }), true), null);
  assert.equal(backKey(k('BrowserBack', { editable: true }), false), null);
  assert.equal(backKey(k('ArrowLeft', { altKey: true, repeat: true }), false), null);
  assert.equal(backKey({ kind: 'mouse', button: 3 }, false), 'back');
  assert.equal(backKey({ kind: 'mouse', button: 4 }, true), 'forward');
  assert.equal(backKey({ kind: 'mouse', button: 0 }, true), null);
  assert.equal(backKey({ kind: 'mouse', button: 1 }, true), null);
});

test('isForeign', () => {
  assert.equal(isForeign('#/records', '#/records'), false);
  assert.equal(isForeign('#/records', '#/study'), true);
  assert.equal(isForeign('#/records', null), true);
  assert.equal(isForeign('', '#/'), false);
  assert.equal(isForeign('#', '#/'), false);
  assert.equal(isForeign('#/x', '#/'), true);
  // a set of pending own hashes (two moves before their events)
  assert.equal(isForeign('#/records/7', new Set(['#/records', '#/records/7'])), false);
  assert.equal(isForeign('#/about', new Set(['#/records'])), true);
  assert.equal(isForeign('', new Set(['#/'])), false);
});

test('quizBackSteps: back over a quiz entry this page load pushed from the target route, else replace', () => {
  const m = quizMark('#/study', 'doc1');
  assert.equal(quizBackSteps(m, '#/study', 'doc1'), 1);
  assert.equal(quizBackSteps(quizMark('#/study?x=1', 'doc1'), '#/study/', 'doc1'), 1); // the same route
  assert.equal(quizBackSteps({ ...m, qzSheet: true }, '#/study', 'doc1'), 2); // the answer sheet's entry on top
  assert.equal(quizBackSteps({ ...m, figView: true }, '#/study', 'doc1'), 2); // v3.7: a full-screen picture's entry on top
  assert.equal(quizBackSteps({ ...m, qzSheet: true, figView: true }, '#/study', 'doc1'), 3);
  assert.equal(quizBackSteps(quizMark('#/result', 'doc1'), '#/result', 'doc1'), 1);
  assert.equal(quizBackSteps(quizMark('#/result', 'doc1'), '#/study', 'doc1'), 0);
  assert.equal(quizBackSteps(quizMark('', 'doc1'), '#/study', 'doc1'), 0); // pushed from Home
  assert.equal(quizBackSteps(quizMark('', 'doc1'), '#/', 'doc1'), 1);
  assert.equal(quizBackSteps(m, '#/study', 'doc2'), 0); // marked before a reload
  assert.equal(quizBackSteps(null, '#/study', 'doc1'), 0); // a deep link / push link
  assert.equal(quizBackSteps({ qzSheet: true }, '#/study', 'doc1'), 0);
  assert.equal(quizBackSteps('x', '#/study', 'doc1'), 0);
});
