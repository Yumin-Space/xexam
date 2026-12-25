// Defensive tests for reading the saved exam: bad data is only dropped or corrected, never throws.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beforeEach, test } from 'node:test';
import {
  adoptLegacySession, clearSaved, loadSaved, newSessionKey, readCopy, readExtras, stateFrom, storedSessionKey, writeCopy, writeExtras,
} from './session-storage.ts';
import { setStorageOwner } from './storage-keys.ts';
import type { Bank, Question } from '../types/api.ts';

/** Saved the way the app does it (saved-sync.ts): the state with its bookkeeping */
const saveSession = (se: Parameters<typeof stateFrom>[0]): void => void writeCopy({ state: stateFrom(se), rev: 0, dirty: [], replaces: [] });

// A minimal stand-in for localStorage
const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
  key: () => null,
  length: 0,
} as Storage;

/** A session key and start time for the saves of these tests (v0.9) */
const K1 = '0123456789abcdef0123456789abcdef';
const T1 = 1_700_000_000;
/** The saved exam of user 7, the user signed in for most tests */
const KEY = 'xexam.u7.session.v1';
const LEGACY = 'xexam.session.v1';
const q = (id: string, kind: Question['kind'], extra: Partial<Question> = {}): Question => ({
  kind, tag: '', stem: id, options: [{ key: 'A', text: 'a' }, { key: 'B', text: 'b' }, { key: 'C', text: 'c' }],
  items: [], answer: ['A'], translation: '', zh: null, explanation: '', mnemonic: '', note: '', id, sheet: 'S', row: 1, bank: 1, ...extra,
});
const hot = q('h', 'hotspot', { options: [], items: [{ text: 'x', choices: ['はい', 'いいえ'] }, { text: 'y', choices: ['はい', 'いいえ'] }], answer: [0, 1] });
const bank = { file: '', mtime: '', error: '', sheets: [], questions: [q('s', 'single'), q('m', 'multi'), hot] } as Bank;

beforeEach(() => {
  mem.clear();
  setStorageOwner(7);
});
const put = (v: unknown): void => void mem.set(KEY, typeof v === 'string' ? v : JSON.stringify(v));

test('missing / not JSON / not an object / no ids: returns null, does not throw', () => {
  assert.equal(loadSaved(bank), null);
  for (const raw of ['not json', 'null', '5', '[]', '"x"', '{}', '{"ids": "s"}']) {
    put(raw);
    assert.equal(loadSaved(bank), null, raw);
  }
  assert.equal(loadSaved(null), null);
});

test('none of the ids are in the question bank: returns null', () => {
  put({ ids: ['gone1', 'gone2'] });
  assert.equal(loadSaved(bank), null);
});

test('normal round trip: reads back exactly what was saved', () => {
  saveSession({ qs: bank.questions, answers: { s: ['B'], h: [0, null] }, flags: new Set(['m']), idx: 1, elapsedSeconds: 75.9, mode: 'weak', sheets: ['S'], kind: 'exam', checked: new Set(), key: K1, startedAt: T1 });
  const r = loadSaved(bank);
  assert.ok(r);
  assert.equal(r.qs.length, 3);
  assert.deepEqual(r.answers.s, ['B']);
  assert.deepEqual(r.answers.h, [0, null]);
  assert.deepEqual([...r.flags], ['m']);
  assert.equal(r.idx, 1);
  assert.equal(r.elapsed, 75);
  assert.equal(r.mode, 'weak');
  assert.equal(r.answered, 1, 'a hotspot question answered only halfway does not count as answered');
  assert.equal(r.dropped, 0);
});

test('v3.9: the choice of a set is read back; from the server, which keeps only its sheets, as good as they tell it', () => {
  const base = { answers: {}, flags: new Set<string>(), idx: 0, elapsedSeconds: 0, sheets: ['S'], kind: 'practice' as const, checked: new Set<string>(), key: K1, startedAt: T1 };
  const keys = bank.questions.map((x) => `${x.bank}\u0001${x.sheet}`).slice(0, 1);
  const choice = { sheets: [...keys, '99\u0001Other'], n: 20, weak: false };
  const names = [...new Set(bank.questions.map((x) => x.sheet))];
  for (const mode of ['all', 'retry'] as const) {
    saveSession({ ...base, qs: bank.questions, mode, choice });
    const r = loadSaved(bank)!;
    assert.deepEqual([r.choice, r.sheets], [choice, names], mode);
  }
  const d = JSON.parse(mem.get(KEY)!);
  delete d.pick;
  put({ ...d, mode: 'weak' });
  assert.deepEqual(loadSaved(bank)!.choice, { ...choice, n: 3, weak: true });
  put({ ...d, mode: 'retry' });
  assert.equal(loadSaved(bank)!.choice, null, 'the size of the set before is not known');
  saveSession({ ...base, qs: bank.questions, mode: 'all' });
  assert.deepEqual([loadSaved(bank)!.choice, loadSaved(bank)!.sheets], [null, ['S']]);
});

test('some questions are no longer in the question bank: skipped and counted', () => {
  put({ ids: ['s', 'gone', 'm'], answers: {}, idx: 0, elapsed: 0, mode: 'all', sheets: [] });
  const r = loadSaved(bank);
  assert.ok(r);
  assert.deepEqual(r.qs.map((x) => x.id), ['s', 'm']);
  assert.equal(r.dropped, 1);
});

test('answer refers to options that no longer exist: only the existing ones are kept', () => {
  put({ ids: ['m'], answers: { m: ['A', 'Z', 'C', 7, null] } });
  const r = loadSaved(bank);
  assert.ok(r);
  assert.deepEqual(r.answers.m, ['A', 'C']);
});

test('single choice saved with several / duplicate keys: normalized to one', () => {
  put({ ids: ['s', 'm'], answers: { s: ['A', 'B'], m: ['A', 'A', 'C'] } });
  const r = loadSaved(bank);
  assert.ok(r);
  assert.deepEqual(r.answers.s, ['A']);
  assert.deepEqual(r.answers.m, ['A', 'C']);
});

test('hotspot answer too long / too short / out of range / non-integer: truncated, padded with null, set to null', () => {
  put({ ids: ['h'], answers: { h: [0, 1, 1, 1] } });
  assert.deepEqual(loadSaved(bank)?.answers.h, [0, 1]);
  put({ ids: ['h'], answers: { h: [1] } });
  assert.deepEqual(loadSaved(bank)?.answers.h, [1, null]);
  put({ ids: ['h'], answers: { h: [5, -1] } });
  assert.equal(loadSaved(bank)?.answers.h, undefined, 'all out of range: treated as unanswered');
  put({ ids: ['h'], answers: { h: [0.5, '1'] } });
  assert.equal(loadSaved(bank)?.answers.h, undefined);
});

test('bad values of flags / idx / elapsed / mode / sheets are corrected', () => {
  put({ ids: ['s', 'm'], flags: 'abc', idx: 999, elapsed: 'x', mode: 'hacked', sheets: 5 });
  let r = loadSaved(bank);
  assert.ok(r);
  assert.equal(r.flags.size, 0);
  assert.equal(r.idx, 1, 'an out-of-range idx is clamped to the last question');
  assert.equal(r.elapsed, 0);
  assert.equal(r.mode, 'all');
  assert.deepEqual(r.sheets, []);
  put({ ids: ['s', 'm'], idx: -5, elapsed: -30, flags: ['s', 'nope', 3] });
  r = loadSaved(bank);
  assert.ok(r);
  assert.equal(r.idx, 0);
  assert.equal(r.elapsed, 0);
  assert.deepEqual([...r.flags], ['s']);
});

test('v3.5: clearSaved with a key removes only that session; an old or damaged save goes either way', () => {
  const A = 'a'.repeat(32);
  const save = (): void => saveSession({ qs: bank.questions, answers: { s: ['B'] }, flags: new Set(), idx: 0, elapsedSeconds: 1, mode: 'all', sheets: ['S'], kind: 'exam', checked: new Set(), key: K1, startedAt: T1 });
  save();
  clearSaved(A);
  assert.equal(storedSessionKey(), K1);
  assert.deepEqual(loadSaved(bank)?.answers, { s: ['B'] });
  clearSaved(K1);
  assert.equal(mem.has(KEY), false);
  save();
  clearSaved();
  assert.equal(mem.has(KEY), false);
  for (const old of [{ v: 1, ids: ['s'] }, { v: 1, ids: ['s'], key: 'x' }, 'not json']) {
    put(old);
    clearSaved(A);
    assert.equal(mem.has(KEY), false);
  }
});

test('clearSaved clears the saved exam; keys from the old version are not read', () => {
  saveSession({ qs: bank.questions, answers: {}, flags: new Set(), idx: 0, elapsedSeconds: 0, mode: 'all', sheets: [], kind: 'exam', checked: new Set(), key: K1, startedAt: T1 });
  assert.ok(loadSaved(bank));
  clearSaved();
  assert.equal(loadSaved(bank), null);
  mem.set('someother.session.v1', JSON.stringify({ ids: ['s'] }));
  assert.equal(loadSaved(bank), null);
});

test('each user has their own saved exam; nobody signed in reads and writes nothing', () => {
  saveSession({ qs: bank.questions, answers: { s: ['B'] }, flags: new Set(), idx: 0, elapsedSeconds: 5, mode: 'all', sheets: [], kind: 'exam', checked: new Set(), key: K1, startedAt: T1 });
  assert.ok(mem.has(KEY));
  setStorageOwner(8);
  assert.equal(loadSaved(bank), null, 'another user does not see it');
  clearSaved();
  assert.ok(mem.has(KEY), "another user's clearSaved leaves it alone");
  setStorageOwner(null);
  assert.equal(loadSaved(bank), null);
  saveSession({ qs: bank.questions, answers: {}, flags: new Set(), idx: 0, elapsedSeconds: 0, mode: 'all', sheets: [], kind: 'exam', checked: new Set(), key: K1, startedAt: T1 });
  assert.deepEqual([...mem.keys()], [KEY], 'nothing is written without a user');
  setStorageOwner(7);
  assert.deepEqual(loadSaved(bank)?.answers.s, ['B']);
});

test('the saved exam of the version before users goes to the first administrator only', () => {
  const old = JSON.stringify({ ids: ['s'], answers: { s: ['C'] } });
  mem.set(LEGACY, old);
  assert.equal(loadSaved(bank), null, 'the old key is not read directly');
  adoptLegacySession(7, false);
  assert.equal(mem.get(LEGACY), old, 'a plain user does not take it');
  assert.equal(loadSaved(bank), null);
  adoptLegacySession(7, true);
  assert.equal(mem.has(LEGACY), false);
  assert.deepEqual(loadSaved(bank)?.answers.s, ['C']);
  // An administrator who already has a saved exam keeps theirs
  mem.set(LEGACY, JSON.stringify({ ids: ['m'] }));
  adoptLegacySession(7, true);
  assert.equal(mem.has(LEGACY), false);
  assert.deepEqual(loadSaved(bank)?.qs.map((x) => x.id), ['s']);
});

// ---------------------------------------------------------------- practice (v0.6.5)

test('a practice keeps its kind and its checked questions; a checked question without an answer is open again', () => {
  saveSession({
    qs: bank.questions, answers: { s: ['B'], m: ['A'] }, flags: new Set(), idx: 2, elapsedSeconds: 30, mode: 'all', sheets: ['S'],
    kind: 'practice', checked: new Set(['s', 'm']), key: K1, startedAt: T1,
  });
  let sv = loadSaved(bank);
  assert.equal(sv?.kind, 'practice');
  assert.deepEqual([...(sv?.checked ?? [])].sort(), ['m', 's']);
  // edited by hand: a checked id whose answer is gone, an unknown id and a non-string are dropped
  const raw = JSON.parse(mem.get(KEY) as string) as Record<string, unknown>;
  put({ ...raw, answers: { s: ['B'] }, checked: ['s', 'm', 'nope', 5] });
  sv = loadSaved(bank);
  assert.deepEqual([...(sv?.checked ?? [])], ['s']);
});

test('an exam saves no checked questions, and a save without kind (before v0.6.5) is an exam', () => {
  saveSession({ qs: bank.questions, answers: { s: ['B'] }, flags: new Set(), idx: 0, elapsedSeconds: 0, mode: 'all', sheets: [], kind: 'exam', checked: new Set(['s']), key: K1, startedAt: T1 });
  let sv = loadSaved(bank);
  assert.equal(sv?.kind, 'exam');
  assert.equal(sv?.checked.size, 0);
  put({ v: 1, ids: ['s'], answers: { s: ['B'] }, checked: ['s'] });
  sv = loadSaved(bank);
  assert.equal(sv?.kind, 'exam');
  assert.equal(sv?.checked.size, 0);
  put({ v: 1, ids: ['s'], answers: {}, kind: 'weird' });
  assert.equal(loadSaved(bank)?.kind, 'exam');
});

// ---------------------------------------------------------------- v0.9: session key and start time

const base = { qs: bank.questions, answers: {}, flags: new Set<string>(), idx: 0, elapsedSeconds: 0, mode: 'all' as const, sheets: [] as string[], kind: 'practice' as const, checked: new Set<string>() };

test('newSessionKey: 32 lower-case hex characters, different every time', () => {
  const a = newSessionKey();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, newSessionKey());
});

test('the session key and start time survive a save and a load (resume keeps the same AI chat)', () => {
  saveSession({ ...base, key: K1, startedAt: T1 });
  const sv = loadSaved(bank);
  assert.equal(sv?.key, K1);
  assert.equal(sv?.startedAt, T1);
  const raw = JSON.parse(mem.get(KEY) as string) as Record<string, unknown>;
  assert.equal(raw.v, 1, 'the format stays v1');
  assert.equal(raw.key, K1);
  assert.equal(raw.startedAt, T1);
});

test('a v0.8 save (no key) gets a new valid key and the time now', () => {
  const before = Math.floor(Date.now() / 1000);
  put({ ids: ['s'], answers: {}, idx: 0, elapsed: 0, mode: 'all', sheets: [] });
  const sv = loadSaved(bank);
  assert.ok(sv);
  assert.match(sv.key, /^[0-9a-f]{32}$/);
  assert.ok(sv.startedAt >= before && sv.startedAt <= Math.floor(Date.now() / 1000) + 1);
});

test('an invalid key (wrong shape, upper case) is replaced together with the start time', () => {
  const cases: Array<[unknown, unknown]> = [['xyz', T1], [K1.toUpperCase(), T1], [K1.slice(1), T1], [5, T1], [null, null]];
  for (const [key, startedAt] of cases) {
    put({ ids: ['s'], key, startedAt });
    const sv = loadSaved(bank);
    assert.ok(sv, JSON.stringify([key, startedAt]));
    assert.notEqual(sv.key, key, JSON.stringify([key, startedAt]));
    assert.match(sv.key, /^[0-9a-f]{32}$/);
    assert.ok(sv.startedAt >= 1 && sv.startedAt <= Math.floor(Date.now() / 1000) + 1);
  }
});

test('v3.8: a valid key always stays: with a start time ahead of this clock (another device started it), and with a damaged one', () => {
  const now = Math.floor(Date.now() / 1000);
  for (const ahead of [200, 10_000, 86_400]) {
    put({ ids: ['s'], key: K1, startedAt: now + ahead });
    assert.deepEqual([loadSaved(bank)?.key, loadSaved(bank)?.startedAt], [K1, now + ahead]);
    assert.deepEqual([readCopy()?.state.key, readCopy()?.state.startedAt], [K1, now + ahead]);
  }
  for (const bad of [0, 1.5, '1700000000', null]) {
    put({ ids: ['s'], key: K1, startedAt: bad, rev: 4 });
    const c = readCopy();
    assert.deepEqual([c?.state.key, c?.rev], [K1, 4], String(bad));
    assert.ok(Math.abs(c!.state.startedAt - now) < 5);
    assert.equal(loadSaved(bank)?.key, K1);
  }
});

test('v1.1 TL-6: a timed exam keeps limit / warned / timeUp; an untimed exam writes none; a bad limit drops all three', () => {
  saveSession({ ...base, kind: 'exam', key: K1, startedAt: T1, timed: { limit: 3600, warned: true, timeUp: false } });
  let raw = JSON.parse(mem.get(KEY) as string) as Record<string, unknown>;
  assert.equal(raw.v, 1);
  assert.equal(raw.limit, 3600);
  assert.equal(raw.warned, true);
  assert.deepEqual(loadSaved(bank)?.timed, { limit: 3600, warned: true, timeUp: false });
  saveSession({ ...base, kind: 'exam', key: K1, startedAt: T1, timed: { limit: 600, warned: false, timeUp: true } });
  assert.deepEqual(loadSaved(bank)?.timed, { limit: 600, warned: false, timeUp: true });
  saveSession({ ...base, kind: 'exam', key: K1, startedAt: T1 });
  raw = JSON.parse(mem.get(KEY) as string) as Record<string, unknown>;
  assert.equal('limit' in raw || 'warned' in raw || 'timeUp' in raw, false);
  assert.deepEqual(loadSaved(bank)?.timed, { limit: null, warned: false, timeUp: false });
  for (const bad of [59, 36001, 3600.5, '3600', null]) {
    put({ ids: ['s'], limit: bad, warned: true, timeUp: true });
    assert.deepEqual(loadSaved(bank)?.timed, { limit: null, warned: false, timeUp: false }, String(bad));
  }
  // flags without a limit are dropped
  put({ ids: ['s'], warned: true });
  assert.deepEqual(loadSaved(bank)?.timed, { limit: null, warned: false, timeUp: false });
});

test('v1.1: a practice never carries a time limit, even when the save has one', () => {
  saveSession({ ...base, kind: 'practice', key: K1, startedAt: T1, timed: { limit: 600, warned: false, timeUp: false } });
  const raw = JSON.parse(mem.get(KEY) as string) as Record<string, unknown>;
  assert.equal('limit' in raw, false);
  put({ ids: ['s'], kind: 'practice', limit: 600 });
  assert.equal(loadSaved(bank)?.timed.limit, null);
});

test('v2.6: the session language round-trips; a save without it (or with a bad one) reads back as null (the default applies)', () => {
  const base = { qs: [bank.questions[0]!], answers: {}, flags: new Set<string>(), idx: 0, elapsedSeconds: 0, mode: 'all' as const, sheets: [], checked: new Set<string>() };
  for (const lang of ['zh', 'en', 'ja'] as const) {
    saveSession({ ...base, kind: 'exam', key: K1, startedAt: T1, lang });
    assert.equal(loadSaved(bank)?.lang, lang);
  }
  saveSession({ ...base, kind: 'exam', key: K1, startedAt: T1 });
  assert.equal(loadSaved(bank)?.lang, null);
  assert.equal(JSON.parse(mem.get(KEY) ?? '{}').lang, undefined);
  put({ v: 1, ids: ['s'], lang: 'fr' });
  assert.equal(loadSaved(bank)?.lang, null);
  put({ v: 1, ids: ['s'], lang: 5 });
  assert.equal(loadSaved(bank)?.lang, null);
});

test('v2.6: the quiz language switch changes only the session (no settings write); a new session starts from the default', () => {
  const src = readFileSync(new URL('./actions.ts', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export function setSessionLang'), src.indexOf('function syncQuiz'));
  assert.ok(fn.includes('se.lang = code') && fn.includes('persistSession()'));
  assert.ok(!fn.includes('updateSettings'), 'the switch must not write the settings');
  assert.ok(!src.includes('export function setQuestionLang'));
  assert.match(src, /lang: S\.settings\.questionLang,\r?\n  \};\r?\n  persistSession\(\);/);
  assert.match(src, /lang: sv\.lang \?\? S\.settings\.questionLang/);
});

// ---- v3.4: crossed-out options
const saveWith = (kind: 'exam' | 'practice', strikes: Record<string, string[]>, extra: { answers?: Record<string, string[]>; checked?: Set<string> } = {}): void =>
  saveSession({ qs: bank.questions, answers: extra.answers ?? {}, flags: new Set(), idx: 0, elapsedSeconds: 1, mode: 'all', sheets: ['S'], kind, checked: extra.checked ?? new Set(), key: K1, startedAt: T1, strikes });

test('strikes survive save and load (practice)', () => {
  saveWith('practice', { s: ['C', 'B'], m: ['A'] });
  assert.deepEqual(loadSaved(bank)?.strikes, { s: ['B', 'C'], m: ['A'] });
});

test('strikes survive save and load (exam)', () => {
  saveWith('exam', { s: ['B'] });
  assert.deepEqual(loadSaved(bank)?.strikes, { s: ['B'] });
});

test('a save without strikes (before v3.4) loads with no strikes', () => {
  put({ v: 1, ids: ['s', 'm'], answers: {} });
  assert.deepEqual(loadSaved(bank)?.strikes, {});
});

test('no strikes key in the JSON when nothing is struck', () => {
  saveWith('exam', {});
  assert.equal(JSON.parse(mem.get(KEY) ?? '{}').strikes, undefined);
});

test('strikes of a checked practice question are not saved', () => {
  saveWith('practice', { s: ['B'], m: ['A'] }, { answers: { s: ['A'] }, checked: new Set(['s']) });
  assert.deepEqual(JSON.parse(mem.get(KEY) ?? '{}').strikes, { m: ['A'] });
  assert.deepEqual(loadSaved(bank)?.strikes, { m: ['A'] });
});

test('a struck key that is also in the answer is dropped on load', () => {
  put({ v: 1, ids: ['s'], answers: { s: ['B'] }, strikes: { s: ['B', 'C'] } });
  assert.deepEqual(loadSaved(bank)?.strikes, { s: ['C'] });
});

// ---------------------------------------------------------------- v3.8: the copy of the account's unfinished session

test('v3.8: the copy round-trips with its three members; the session reads back as before, also for an older version', () => {
  const full = {
    qs: bank.questions, answers: { s: ['B'], h: [0, null] }, flags: new Set(['m']), idx: 1, elapsedSeconds: 75.9, mode: 'weak' as const, sheets: ['S'], kind: 'exam' as const,
    checked: new Set<string>(), key: K1, startedAt: T1, lang: 'zh' as const, strikes: { m: ['C'] }, timed: { limit: 600, warned: true, timeUp: false },
  };
  put(stateFrom(full));
  const plain = mem.get(KEY);
  const c = readCopy()!;
  assert.deepEqual([c.rev, c.dirty, c.replaces, c.win], [0, [], [], undefined], 'a save of v3.7: never seen by the server');
  writeCopy({ ...c, rev: 7, dirty: ['s', 'h'], replaces: ['f'.repeat(32)], win: 'w1' });
  assert.deepEqual(readCopy(), { ...c, rev: 7, dirty: ['s', 'h'], replaces: ['f'.repeat(32)], win: 'w1' });
  const raw = JSON.parse(mem.get(KEY)!) as Record<string, unknown>;
  const { rev: _r, dirty: _d, replaces: _p, win: _w, ...rest } = raw;
  assert.deepEqual(rest, JSON.parse(plain!), 'format v1 is unchanged beside them');
  const sv = loadSaved(bank)!;
  assert.deepEqual([sv.key, sv.idx, sv.elapsed, sv.answers, sv.strikes, sv.timed, sv.lang], [K1, 1, 75, { s: ['B'], h: [0, null] }, { m: ['C'] }, { limit: 600, warned: true, timeUp: false }, 'zh']);
});

test('v3.8: bad bookkeeping is dropped, nothing stored or nobody signed in gives no copy', () => {
  assert.equal(readCopy(), null);
  put({ v: 1, ids: ['s', 'm'], answers: {}, key: K1, startedAt: T1, rev: -3, dirty: ['s', 'gone', 5], replaces: ['x', K1, null], win: 7 });
  assert.deepEqual([readCopy()!.rev, readCopy()!.dirty, readCopy()!.replaces, readCopy()!.win], [0, ['s'], [K1], undefined]);
  for (const bad of ['not json', { ids: [] }, { key: K1 }]) {
    put(bad);
    assert.equal(readCopy(), null);
  }
  put({ v: 1, ids: ['s'], key: K1, startedAt: T1 });
  setStorageOwner(null);
  assert.equal(readCopy(), null);
});

test('v3.8: a question that was deleted meanwhile does not move the place', () => {
  put({ v: 1, ids: ['gone', 's', 'm', 'h'], answers: {}, idx: 2, key: K1, startedAt: T1 });
  const sv = loadSaved(bank)!;
  assert.equal(sv.qs[sv.idx]!.id, 'm');
  put({ v: 1, ids: ['s', 'm', 'gone'], answers: {}, idx: 2, key: K1, startedAt: T1 });
  assert.equal(loadSaved(bank)!.idx, 1);
});

test('v3.8: what waits beside the one copy is kept per user, and removed when nothing waits', () => {
  const none = { parked: [], gone: [], ended: [] };
  assert.deepEqual(readExtras(), none);
  put({ v: 1, ids: ['s'], answers: { s: ['A'] }, key: K1, startedAt: T1, rev: 2, dirty: ['s'] });
  const c = readCopy()!;
  const some = { parked: [c], gone: ['f'.repeat(32)], ended: ['e'.repeat(32)] };
  writeExtras(some);
  assert.deepEqual(readExtras(), some);
  setStorageOwner(8);
  assert.deepEqual(readExtras(), none);
  setStorageOwner(7);
  writeExtras(none);
  assert.equal(mem.has('xexam.u7.sync.v1'), false);
  mem.set('xexam.u7.sync.v1', 'broken');
  assert.deepEqual(readExtras(), none);
});

test('v3.8: what cannot be written there (the storage is full) is kept while the page is open', () => {
  put({ v: 1, ids: ['s'], answers: { s: ['A'] }, key: K1, startedAt: T1, rev: 2, dirty: ['s'] });
  const some = { parked: [readCopy()!], gone: ['f'.repeat(32)], ended: [] };
  const set = localStorage.setItem;
  localStorage.setItem = () => { throw new Error('full'); };
  try {
    writeExtras(some);
    assert.deepEqual(readExtras(), some);
    setStorageOwner(8);
    assert.deepEqual(readExtras().parked, [], 'per user');
    setStorageOwner(7);
  } finally {
    localStorage.setItem = set;
  }
  writeExtras(readExtras());
  assert.ok(mem.has('xexam.u7.sync.v1'));
  mem.delete('xexam.u7.sync.v1');
  assert.deepEqual(readExtras().gone, []);
});
