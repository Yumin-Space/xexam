// The pure rules of the shared unfinished session (v3.8): what changed, the patch that says so, two copies becoming one.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanState, countsOf, dirtyIds, overlay, patchOf, placeIn, placeSig, questionSig, ranOut, sameContent, startOf, withClock, type SavedState,
} from './saved-merge.ts';

const K = '0123456789abcdef0123456789abcdef';
const st = (o: Partial<SavedState> = {}): SavedState => ({
  v: 1, ids: ['a', 'b', 'c', 'd'], answers: {}, flags: [], idx: 0, elapsed: 10, mode: 'all', sheets: ['S'], kind: 'practice', checked: [], key: K, startedAt: 1_780_000_000, ...o,
});

test('questionSig: every kind of change shows, an empty answer is no answer', () => {
  const base = st();
  const none = questionSig(base, 'a');
  assert.equal(questionSig(st({ answers: { a: [] } }), 'a'), none);
  assert.equal(questionSig(st({ answers: { a: [null, null] } }), 'a'), none);
  const all = [st({ answers: { a: ['A'] } }), st({ answers: { a: ['B'] } }), st({ answers: { a: [0, null] } }), st({ flags: ['a'] }), st({ checked: ['a'] }), st({ strikes: { a: ['A'] } })];
  assert.equal(new Set([none, ...all.map((s) => questionSig(s, 'a'))]).size, 7);
  assert.equal(questionSig(all[0]!, 'b'), none);
});

test('dirtyIds: the questions that differ, both ways; the clock, the place and unknown ids are no change', () => {
  const prev = st({ answers: { a: ['A'], b: ['B'] }, flags: ['c'], strikes: { d: ['A'] } });
  assert.deepEqual(dirtyIds(prev, { ...prev, idx: 3, elapsed: 99, lang: 'zh' }), []);
  assert.deepEqual(dirtyIds(prev, { ...prev, answers: { a: ['A'] }, flags: [], strikes: {} }).sort(), ['b', 'c', 'd']);
  assert.deepEqual(dirtyIds(prev, { ...prev, answers: { ...prev.answers, gone: ['A'] } }), []);
  assert.deepEqual(dirtyIds(null, prev).sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual(dirtyIds(null, st()), []);
});

test('patchOf: without a known state every member of the changed questions', () => {
  const s = st({ answers: { a: ['A'], b: [0, null] }, flags: ['b'], checked: ['a'], strikes: { c: ['B', 'D'] }, idx: 2, elapsed: 33, lang: 'ja' });
  assert.deepEqual(patchOf(s, ['a', 'b', 'c', 'd', 'nope']), {
    idx: 2, elapsed: 33, lang: 'ja',
    q: { a: { a: ['A'], f: false, c: true, s: null }, b: { a: [0, null], f: true, s: null }, c: { a: null, f: false, s: ['B', 'D'] }, d: { a: null, f: false, s: null } },
  });
  assert.deepEqual(patchOf(s, []).q, {});
});

test('patchOf: with a known state only what differs, so a mark never takes back an answer given elsewhere; a check carries its answer', () => {
  const known = st({ answers: { a: ['A'], b: ['B'], c: ['C'] }, strikes: { b: ['A'] } });
  const now = st({ answers: { a: ['A'], b: ['B'] }, flags: ['a'], checked: ['b'] });
  assert.deepEqual(patchOf(now, ['a', 'b', 'c'], known).q, { a: { f: true }, b: { a: ['B'], c: true, s: null }, c: { a: null } });
  assert.deepEqual(patchOf(known, ['a', 'b'], known).q, {}, 'changed and changed back');
});

test('patchOf: what a request without an answer said is said again, even back at what is known', () => {
  const known = st({ answers: { a: ['A'] }, flags: ['a'] });
  assert.deepEqual(patchOf(known, ['a'], known, new Map([['a', { a: ['B'], f: false }]])).q, { a: { a: ['A'], f: true } });
  assert.deepEqual(patchOf(known, ['a'], known, new Map([['b', { a: ['B'] }]])).q, {});
});

test('patchOf: the flags of the clock only for a timed exam', () => {
  assert.deepEqual(patchOf(st({ kind: 'exam', limit: 600, warned: true }), []), { idx: 0, elapsed: 10, warned: true, timeUp: false, q: {} });
  assert.equal('warned' in patchOf(st({ kind: 'exam' }), []), false);
});

test('overlay: what changed here wins per question, everything else is the server\'s', () => {
  const remote = st({ answers: { a: ['A'], b: ['B'], c: ['C'] }, flags: ['a'], strikes: { d: ['A'] }, idx: 3, elapsed: 100, lang: 'en' });
  const local = st({ answers: { a: ['D'], b: ['D'] }, flags: ['b'], strikes: { d: ['C'] }, idx: 1, elapsed: 40, lang: 'zh' });
  const m = overlay(remote, local, ['b', 'd']);
  assert.deepEqual(m.answers, { a: ['A'], b: ['D'], c: ['C'] });
  assert.deepEqual([...m.flags].sort(), ['a', 'b']);
  assert.deepEqual(m.strikes, { d: ['C'] });
  assert.deepEqual([m.idx, m.lang, m.elapsed], [1, 'zh', 100]);
  const idle = overlay(remote, local, []);
  assert.deepEqual(idle, remote, 'nothing changed here: the server\'s state');
  assert.deepEqual(remote.answers, { a: ['A'], b: ['B'], c: ['C'] }, 'the input is not changed');
});

test('overlay: a question checked elsewhere keeps the answer it was checked with; only its mark can change', () => {
  const remote = st({ answers: { a: ['A'] }, checked: ['a'] });
  const m = overlay(remote, st({ answers: { a: ['B'] }, checked: ['a'], flags: ['a'], strikes: { a: ['C'] } }), ['a']);
  assert.deepEqual([m.answers, m.checked, m.flags, m.strikes], [{ a: ['A'] }, ['a'], ['a'], undefined]);
  // a check made here is added, with its answer and without its strikes
  const n = overlay(st({ answers: { a: ['A'] }, strikes: { a: ['C'] } }), st({ answers: { a: ['B'] }, checked: ['a'] }), ['a']);
  assert.deepEqual([n.answers, n.checked, n.strikes], [{ a: ['B'] }, ['a'], undefined]);
});

test('overlay: an answer removed here is removed; the questions, the limit and the start never change; the flags of the clock add up', () => {
  const remote = st({ kind: 'exam', answers: { a: ['A'] }, limit: 600, warned: true, timeUp: false });
  const m = overlay(remote, st({ kind: 'exam', ids: ['a'], limit: 1200, startedAt: 5, elapsed: 500, warned: false }), ['a']);
  assert.deepEqual([m.answers, m.ids, m.limit, m.startedAt, m.elapsed, m.warned, m.timeUp], [{}, remote.ids, 600, remote.startedAt, 500, true, false]);
});

test('a copy that lacks a deleted question: the place is the question, not its number', () => {
  const all = st({ idx: 0 });
  const less = st({ ids: ['a', 'c', 'd'], idx: 1, answers: { c: ['C'] } });
  assert.equal(placeIn(all, less), 2);
  assert.equal(placeIn(less, st({ idx: 3 })), 2);
  assert.equal(placeIn(less, st({ idx: 1 })), 1, 'the question itself is the missing one');
  assert.equal(overlay(all, less, ['c']).idx, 2);
  assert.equal(patchOf(less, [], all).idx, 2);
  assert.equal(sameContent(less, st({ idx: 2, answers: { c: ['C'] } })), true);
});

test('overlay: the place stays inside the questions', () => {
  assert.equal(overlay(st({ ids: ['a', 'b'] }), st({ idx: 3, answers: { a: ['A'] } }), ['a']).idx, 1);
});

test('cleanState: only the known members; no key, start or question: null', () => {
  const raw = { ...st({ answers: { a: ['A'] }, lang: 'zh' }), rev: 5, dirty: ['a'], win: 'w', extra: 1, answersX: {} };
  assert.deepEqual(cleanState(raw), st({ answers: { a: ['A'] }, lang: 'zh' }));
  for (const bad of [null, 5, [], {}, { ...raw, key: 'x' }, { ...raw, startedAt: 1.5 }, { ...raw, ids: [] }, { ...raw, ids: 'a' }, { ...raw, ids: [1] }]) assert.equal(cleanState(bad), null);
  const odd = cleanState({ key: K, startedAt: 5, ids: ['a', 7], answers: { a: 'A', b: ['B'] }, flags: 'x', idx: -4, elapsed: 'x', strikes: { a: [], b: ['A', 3] }, kind: 'x', limit: 5 });
  assert.deepEqual(odd, { v: 1, ids: ['a'], answers: { b: ['B'] }, flags: [], idx: 0, elapsed: 0, mode: 'all', sheets: [], kind: 'exam', checked: [], key: K, startedAt: 5, strikes: { b: ['A'] } });
});

test('countsOf: the answered questions, and the time left of a timed exam only', () => {
  const answers = { a: ['A'], b: [], c: [null, 1], d: [null, null] };
  assert.deepEqual(countsOf(st({ answers })), { answered: 2, total: 4, timeLeft: null });
  assert.deepEqual(countsOf(st({ kind: 'exam', limit: 600, elapsed: 100 })), { answered: 0, total: 4, timeLeft: 500 });
  assert.equal(countsOf(st({ kind: 'exam', limit: 600, elapsed: 900 })).timeLeft, 0);
});

test('v3.9: what was chosen survives the merge with a server that keeps only the sheets', () => {
  const mine = st({ sheets: ['1\u0001S'], pick: { n: 20, weak: false } });
  assert.deepEqual(overlay(st({ sheets: ['1\u0001S'] }), mine, ['a']).pick, { n: 20, weak: false });
  assert.deepEqual(cleanState(JSON.parse(JSON.stringify(mine)))?.pick, { n: 20, weak: false });
  for (const pick of [5, { n: 0 }, { n: 'x' }, null]) assert.equal('pick' in cleanState({ ...st(), pick })!, false);
});

test('placeSig and sameContent: the clock never counts', () => {
  const a = st({ answers: { a: ['A'] }, elapsed: 5 });
  assert.equal(placeSig(a), placeSig({ ...a, elapsed: 500, warned: true }));
  assert.notEqual(placeSig(a), placeSig({ ...a, idx: 1 }));
  assert.notEqual(placeSig(a), placeSig({ ...a, lang: 'zh' }));
  assert.equal(sameContent(a, { ...a, elapsed: 500 }), true);
  assert.equal(sameContent(a, { ...a, idx: 1 }), false);
  assert.equal(sameContent(a, { ...a, flags: ['b'] }), false);
});

test('startOf: a start time ahead of this clock stays as it is; only a damaged one becomes the time now', () => {
  for (const t of [1, 100, 4000, 4_102_444_800]) assert.equal(startOf(t, 100), t);
  for (const bad of [0, -5, 1.5, 4_102_444_801, NaN, '100', null, undefined]) assert.equal(startOf(bad, 100), 100, String(bad));
});

test('overlay: the time that ran out here never ends an exam that still has time on the other device', () => {
  const exam = (o: Partial<SavedState>): SavedState => st({ kind: 'exam', limit: 600, warned: false, timeUp: false, ...o });
  const phone = exam({ answers: { b: ['C'] }, elapsed: 100 });
  for (const late of [exam({ answers: { a: ['A'] }, elapsed: 5000 }), exam({ answers: { a: ['A'] }, elapsed: 90, warned: true, timeUp: true })]) {
    assert.equal(ranOut(late), true);
    const m = overlay(phone, late, ['a']);
    assert.deepEqual([m.answers, m.elapsed, m.warned, m.timeUp], [{ a: ['A'], b: ['C'] }, 100, false, false]);
  }
  // both have time: the longer one; it ran out there: it stays so
  assert.equal(overlay(phone, exam({ elapsed: 400 }), ['a']).elapsed, 400);
  assert.deepEqual([overlay(exam({ elapsed: 600, timeUp: true }), exam({ elapsed: 30 }), ['a'])].map((m) => [m.elapsed, m.timeUp]), [[600, true]]);
  assert.equal(ranOut(st({ elapsed: 9999 })), false, 'no limit');
  assert.deepEqual(withClock(st({ elapsed: 9 }), st({ elapsed: 5 })), st({ elapsed: 5 }));
});
