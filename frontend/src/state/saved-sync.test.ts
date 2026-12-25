// The shared unfinished session (v3.8): when it is sent, what is kept for the next try, and what the page does when the session
// went on or ended elsewhere. The server is state/saved-fake.ts, the clock and the timers are turned by hand; "another device"
// writes straight to the server, "another window" is a second copy of the module on the same browser storage.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import type { SavedAnswer, SavedBody, SavedRow } from '../types/api.ts';
import { dirtyIds, type SavedState } from '../domain/saved-merge.ts';
import { FakeSaved } from './saved-fake.ts';
import * as first from './saved-sync.ts';
import type { Away } from './saved-sync.ts';
import { readCopy, readExtras, type SessionToSave } from './session-storage.ts';
import { setStorageOwner } from './storage-keys.ts';

type Sync = typeof first;
const other: string = './saved-sync.ts?window=2';
const second = (await import(other)) as Sync;

const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, String(v)), removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(), key: () => null, length: 0,
} as Storage;
const SLOT = 'xexam.u7.session.v1';
const K = 'a'.repeat(32);
const K2 = 'b'.repeat(32);
const K3 = 'c'.repeat(32);

let clock = 1_780_000_000_000;
let timers: Array<{ at: number; fn: () => void }> = [];
const flushMicro = async (): Promise<void> => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
/** Turns the clock on, running what falls due on the way */
async function pass(ms: number): Promise<void> {
  const end = clock + ms;
  for (;;) {
    const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    timers = timers.filter((t) => t !== next);
    clock = Math.max(clock, next.at);
    next.fn();
    await flushMicro();
  }
  clock = end;
  await flushMicro();
}

type Quiz = Omit<SessionToSave, 'answers' | 'elapsedSeconds'> & { answers: Record<string, string[]>; elapsedSeconds: number };
const qs = ['q1', 'q2', 'q3', 'q4', 'q5'].map((id) => ({ id })) as unknown as SessionToSave['qs'];
const quiz = (key = K, o: Partial<Quiz> = {}): Quiz => ({
  qs, answers: {}, flags: new Set(), idx: 0, elapsedSeconds: 0, mode: 'all', sheets: ['S'], kind: 'practice', checked: new Set(), key, startedAt: 1_779_999_000, strikes: {}, ...o,
});
const quizOf = (s: SavedState): Quiz => ({
  ...quiz(s.key), answers: structuredClone(s.answers) as Quiz['answers'], flags: new Set(s.flags), checked: new Set(s.checked), idx: s.idx, elapsedSeconds: s.elapsed, kind: s.kind,
  strikes: structuredClone(s.strikes ?? {}), ...(s.lang ? { lang: s.lang as 'zh' } : {}), ...(s.limit != null ? { timed: { limit: s.limit, warned: !!s.warned, timeUp: !!s.timeUp } } : {}),
});

/** One page: the module with a tiny stand-in for the app */
class Page {
  open: Quiz | null = null;
  away: Away | null = null;
  joins: Array<[SavedState, string | null]> = [];
  merges = 0;
  ended: string[] = [];
  rows: SavedRow[] = [];
  checks = 0;
  hidden = false;
  keepalive = 0;
  /** How often the reminder was taken out of the notification tray */
  notes = 0;
  running = 0;
  most = 0;
  /** What the next request does instead */
  net: ((send: () => SavedAnswer) => SavedAnswer | Promise<SavedAnswer>) | null = null;
  sync: Sync;
  device: string;

  constructor(sync: Sync, device = 'here') {
    this.sync = sync;
    this.device = device;
  }

  start(): void {
    const page = this;
    this.sync.setSavedIo({
      now: () => clock, hidden: () => page.hidden,
      later: (fn, ms) => {
        const t = { at: clock + ms, fn };
        timers.push(t);
        return t as unknown as ReturnType<typeof setTimeout>;
      },
      cancel: (t) => { timers = timers.filter((x) => x !== (t as unknown)); },
      clearNotes: async () => { page.notes += 1; },
      list: async (have) => server.list(page.device, have),
      discard: async (key) => (page.net ? page.net(() => ({ ok: true })) : null, server.discard(page.device, key)),
      send: async (b: SavedBody, keepalive: boolean) => {
        page.running += 1;
        page.most = Math.max(page.most, page.running);
        if (keepalive) page.keepalive += 1;
        try {
          return page.net ? await page.net(() => server.post(page.device, b)) : server.post(page.device, b);
        } finally {
          page.running -= 1;
        }
      },
    });
    this.sync.setSavedHost({
      open: () => (page.open && !page.away ? page.open.key : null),
      covered: () => (page.away?.kind === 'moved' || page.away?.kind === 'window' ? page.away.key : null),
      used: () => page.open?.elapsedSeconds ?? 0,
      merge: (s, clock) => {
        page.merges += 1;
        const idx = page.open!.idx;
        page.open = { ...quizOf(s), idx, elapsedSeconds: clock ?? Math.max(page.open!.elapsedSeconds, s.elapsed) };
        return { ...s, idx, elapsed: page.open.elapsedSeconds };
      },
      join: (s, from) => {
        page.joins.push([structuredClone(s), from]);
        page.away = null;
        page.open = quizOf(s);
        page.sync.openSaved(structuredClone(s));
      },
      away: (a) => { page.away = a; },
      dropped: (s, how) => void page.ended.push(`${s.key[0]}:${how}`),
      list: (rows) => { page.rows = rows; },
      changed: () => {},
      check: () => { page.checks += 1; },
    });
    this.sync.resumeSaved();
  }

  save(): void { this.sync.noteSaved(this.open!); }
  /** Answers a question */
  pick(id: string, a: string[]): void {
    this.open!.answers = { ...this.open!.answers, [id]: a };
    this.save();
  }

  async begin(key = K, replaces: string[] = [], o: Partial<Quiz> = {}): Promise<void> {
    this.sync.beginSaved(key, replaces);
    this.open = quiz(key, o);
    this.away = null;
    this.save();
    await flushMicro();
  }

  async resume(key = K, take = true): Promise<void> {
    const s = this.sync.takeSaved(key);
    assert.ok(s, 'there is something to continue');
    this.open = quizOf(s);
    this.away = null;
    this.sync.openSaved(structuredClone(s), take);
    await flushMicro();
  }

  leave(): void {
    if (this.open && !this.away) this.save();
    this.open = null;
    this.away = null;
    this.sync.closeSaved();
  }

  /** One check of the sign-in state (`cards`: Home or Exam & practice is shown) */
  async check(cards = this.open == null): Promise<void> {
    const mark = this.sync.savedMark();
    void this.sync.checkSaved(server.stamp(), mark, cards);
    await flushMicro();
  }
}

let server = new FakeSaved();
let page = new Page(first);
const stored = (): SavedState => server.rows.get(K)!.state!;
const slot = (): NonNullable<ReturnType<typeof readCopy>> => readCopy()!;
const lost = (): never => { throw new Error('offline'); };

/** Both windows start without anything in memory */
function freshWindows(): void {
  setStorageOwner(null);
  for (const w of [first, second]) {
    w.resumeSaved();
    w.pauseSaved();
  }
  setStorageOwner(7);
}

beforeEach(() => {
  mem.clear();
  timers = [];
  clock += 1_000_000;
  server = new FakeSaved();
  server.now = Math.floor(clock / 1000);
  freshWindows();
  page = new Page(first);
  page.start();
});

// ---------------------------------------------------------------- sending

test('a new session goes out at once as a whole; the copy keeps the revision and nothing is waiting', async () => {
  await page.begin();
  assert.equal(server.log.length, 1);
  const b = server.log[0]!.body;
  assert.deepEqual([b.base, b.key, b.kind, b.answered, b.total, b.timeLeft, b.state?.ids.length, b.patch], [0, K, 'practice', 0, 5, null, 5, undefined]);
  assert.deepEqual([slot().rev, slot().dirty, slot().replaces], [1, [], []]);
  for (const k of ['rev', 'dirty', 'replaces', 'win']) assert.equal(k in (b.state as object), false, `${k} stays in the browser`);
});

test('changes go out 2 s after the last one, only what changed', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  assert.deepEqual([slot().dirty, slot().state.answers], [['q1'], { q1: ['A'] }], 'written first');
  await pass(1500);
  page.pick('q2', ['B']);
  await pass(1900);
  assert.equal(server.log.length, 1);
  await pass(200);
  assert.equal(server.log.length, 2);
  assert.deepEqual(server.log[1]!.body.patch, { idx: 0, elapsed: 0, q: { q1: { a: ['A'] }, q2: { a: ['B'] } } });
  assert.deepEqual([server.log[1]!.body.base, server.log[1]!.body.state, server.log[1]!.body.answered], [1, undefined, 2]);
  assert.deepEqual([slot().rev, slot().dirty], [2, []]);
  assert.deepEqual(stored().answers, { q1: ['A'], q2: ['B'] });
});

test('constant changes go out 8 s after the first one at the latest', async () => {
  await page.begin();
  for (let i = 0; i < 9; i++) {
    page.pick('q1', [i % 2 ? 'A' : 'B']);
    await pass(1000);
  }
  assert.equal(server.log.length, 2);
});

test('another question, a mark and a crossed-out option count as changes; the running clock and the 30-minute notice do not', async () => {
  await page.begin(K, [], { kind: 'exam', timed: { limit: 3600, warned: false, timeUp: false } });
  page.open!.elapsedSeconds = 500;
  page.save();
  page.open!.timed = { limit: 3600, warned: true, timeUp: false };
  page.save();
  await pass(20_000);
  assert.equal(server.log.length, 1);
  page.open!.idx = 3;
  page.save();
  await pass(2000);
  assert.deepEqual(server.log[1]!.body.patch, { idx: 3, elapsed: 500, warned: true, timeUp: false, q: {} });
  page.open!.flags = new Set(['q4']);
  page.save();
  await pass(2000);
  assert.deepEqual(server.log[2]!.body.patch?.q, { q4: { f: true } });
  page.open!.strikes = { q4: ['C'] };
  page.save();
  await pass(2000);
  assert.deepEqual(server.log[3]!.body.patch?.q, { q4: { s: ['C'] } });
  assert.equal(server.log[3]!.body.timeLeft, 3100);
});

test('the time is up: told at once', async () => {
  await page.begin(K, [], { kind: 'exam', timed: { limit: 60, warned: false, timeUp: false } });
  page.open!.elapsedSeconds = 60;
  page.open!.timed = { limit: 60, warned: false, timeUp: true };
  page.save();
  await flushMicro();
  assert.deepEqual([server.log.length, server.log[1]!.body.patch?.timeUp, server.log[1]!.body.timeLeft], [2, true, 0]);
});

test('one request at a time; what changes meanwhile goes with the next one', async () => {
  await page.begin();
  let answer: (() => void) | null = null;
  page.net = (send) => new Promise((r) => { answer = () => r(send()); });
  page.pick('q1', ['A']);
  await pass(2000);
  page.pick('q1', ['B']);
  page.pick('q2', ['C']);
  await pass(5000);
  assert.equal(server.log.length, 1, 'still waiting for the first answer');
  answer!();
  await flushMicro();
  assert.deepEqual(stored().answers, { q1: ['A'] });
  assert.deepEqual(slot().dirty.sort(), ['q1', 'q2'], 'changed again meanwhile: still waiting');
  answer!();
  await flushMicro();
  assert.deepEqual(stored().answers, { q1: ['B'], q2: ['C'] });
  assert.deepEqual([page.most, slot().dirty], [1, []]);
});

test('a failed request keeps everything: the next change, the next check of the sign-in state', async () => {
  await page.begin();
  page.net = lost;
  page.pick('q1', ['A']);
  await pass(2000);
  assert.deepEqual([slot().dirty, slot().rev], [['q1'], 1]);
  await pass(60_000);
  page.net = null;
  page.pick('q2', ['B']);
  await pass(2000);
  assert.deepEqual(stored().answers, { q1: ['A'], q2: ['B'] });
  page.net = lost;
  page.pick('q3', ['C']);
  await pass(2000);
  page.net = null;
  await page.check();
  assert.deepEqual([stored().answers.q3, slot().dirty], [['C'], []]);
});

test('a session that never reached the server goes out as a whole later', async () => {
  page.net = lost;
  await page.begin();
  page.pick('q1', ['A']);
  await pass(5000);
  assert.deepEqual([slot().rev, server.rows.size], [0, 0]);
  page.net = null;
  await page.check();
  assert.deepEqual([slot().rev, stored().answers], [1, { q1: ['A'] }]);
});

test('leaving: what waits goes out now; the clock alone only after 15 s', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  page.leave();
  await flushMicro();
  assert.equal(server.log.length, 2);
  assert.equal(slot().win, undefined, 'the window lets go of the copy');
  await page.resume(K, false);
  page.open!.elapsedSeconds += 14;
  page.leave();
  await flushMicro();
  assert.equal(server.log.length, 2);
  await page.resume(K, false);
  page.open!.elapsedSeconds += 20;
  page.leave();
  await flushMicro();
  assert.equal(server.log.length, 3);
  assert.deepEqual(server.log[2]!.body.patch, { idx: 0, elapsed: 34, q: {} });
});

test('hidden: goes out with keepalive, even beside a running request, but not twice', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  page.hidden = true;
  page.save();
  let answer: (() => void) | null = null;
  page.net = (send) => new Promise((r) => { answer = () => r(send()); });
  first.hideSaved();
  first.hideSaved(); // pagehide follows visibilitychange
  await flushMicro();
  assert.equal(page.keepalive, 1);
  answer!();
  await flushMicro();
  assert.deepEqual(stored().answers, { q1: ['A'] });
  first.hideSaved();
  assert.equal(page.keepalive, 1, 'nothing new');
});

test('two requests that overtake each other: the newer answer stays, and the server gets it again', async () => {
  await page.begin();
  const held: Array<() => void> = [];
  page.net = (send) => new Promise((r) => { held.push(() => r(send())); });
  page.pick('q1', ['A']);
  await pass(2000);
  page.pick('q1', ['B']);
  page.hidden = true;
  first.hideSaved();
  await flushMicro();
  assert.equal(held.length, 2);
  page.net = null;
  held[1]!(); // the later request arrives first
  await flushMicro();
  held[0]!();
  await flushMicro();
  assert.deepEqual(page.open!.answers, { q1: ['B'] });
  await page.check();
  assert.deepEqual([stored().answers, slot().dirty], [{ q1: ['B'] }, []]);
});

test('changed and changed back while an answer was lost: the server gets the last one all the same', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  await pass(2000);
  page.net = (send) => { send(); throw new Error('answer lost'); };
  page.pick('q1', ['B']);
  await pass(2000);
  assert.deepEqual(stored().answers, { q1: ['B'] });
  page.net = null;
  page.pick('q1', ['A']); // what the server confirmed last, but no longer has
  await pass(2000);
  assert.deepEqual([stored().answers, slot().dirty], [{ q1: ['A'] }, []]);
});

test('"need state": the server has none for this key, so all of it follows', async () => {
  await page.begin();
  server.rows.delete(K);
  page.pick('q1', ['A']);
  await pass(2000);
  assert.deepEqual(server.log.map((l) => (l.body.state ? 'state' : 'patch')), ['state', 'patch', 'state']);
  assert.deepEqual([stored().answers, slot().rev, slot().dirty], [{ q1: ['A'] }, 1, []]);
});

test('an older server confirms nothing: everything stays in the browser and nothing is repeated by itself', async () => {
  let asked = 0;
  page.net = () => { asked += 1; return { ok: true }; };
  await page.begin();
  page.pick('q1', ['A']);
  await pass(60_000);
  assert.equal(asked, 2);
  assert.deepEqual([slot().rev, slot().dirty], [0, ['q1']]);
  await first.checkSaved(undefined, first.savedMark(), true);
  assert.deepEqual([asked, server.gets], [2, 0], 'and it is not asked for a list');
});

test('a state the server refuses (400) stays in this browser and is not sent again', async () => {
  let asked = 0;
  page.net = () => { asked += 1; throw Object.assign(new Error('400'), { status: 400 }); };
  await page.begin();
  page.pick('q1', ['A']);
  await pass(10_000);
  assert.equal(asked, 1);
  assert.deepEqual(slot().state.answers, { q1: ['A'] });
});

test('signed out: nothing goes out, a late answer is ignored; the copy is still written and goes out after signing in', async () => {
  await page.begin();
  let answer: (() => void) | null = null;
  page.net = (send) => new Promise((r) => { answer = () => r(send()); });
  page.pick('q1', ['A']);
  await pass(2000);
  first.pauseSaved();
  answer!();
  await flushMicro();
  assert.deepEqual([slot().rev, slot().dirty], [1, ['q1']]);
  page.net = null;
  page.pick('q2', ['B']);
  await pass(10_000);
  assert.equal(server.log.length, 2);
  assert.deepEqual(slot().dirty, ['q1', 'q2']);
  first.resumeSaved();
  await first.startSaved();
  await flushMicro();
  assert.deepEqual(stored().answers, { q1: ['A'], q2: ['B'] });
  assert.deepEqual([page.away, slot().dirty], [null, []]);
});

test('nobody signed in: nothing is written, nothing is sent', async () => {
  setStorageOwner(null);
  await page.begin();
  first.noteDiscarded(K);
  await pass(10_000);
  assert.deepEqual([server.log.length, mem.size], [0, 0]);
});

// ---------------------------------------------------------------- learning: the open quiz

test('continued on another device while this page waits: covered, its clock is not told any more', async () => {
  await page.begin();
  server.other(K, { q3: { a: ['C'] } });
  await page.check();
  assert.deepEqual(page.away, { kind: 'moved', key: K, recordId: null });
  assert.deepEqual([slot().state.answers, slot().rev, slot().win], [{ q3: ['C'] }, 2, undefined], 'the copy has the newest state');
  const sent = server.log.length;
  page.hidden = true;
  first.hideSaved();
  page.leave();
  await flushMicro();
  assert.equal(server.log.length, sent);
});

test('在这里继续: the newest state, and the other device learns that it moved here', async () => {
  await page.begin();
  server.other(K, { q3: { a: ['C'] } });
  await page.check();
  await page.resume(K);
  assert.deepEqual(page.open!.answers, { q3: ['C'] });
  assert.deepEqual(server.log.at(-1)!.body.patch?.q, {}, 'an empty patch');
  assert.deepEqual([server.rows.get(K)!.rev, server.rows.get(K)!.device], [3, 'here']);
});

test('Continue on an older copy: the newest state is shown and the session still moves here', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  server.other(K, { q3: { a: ['C'] } }, { idx: 2 });
  await page.resume(K);
  assert.deepEqual([page.open!.answers, page.open!.idx, page.away], [{ q3: ['C'] }, 2, null]);
  assert.deepEqual(page.joins.map((j) => j[1]), [null], 'no toast');
  assert.deepEqual([server.rows.get(K)!.device, server.rows.get(K)!.rev], ['here', 3]);
});

test('coming back to a page whose session went on elsewhere: the newest state, no cover', async () => {
  await page.begin();
  server.other(K, { q3: { a: ['C'] } }, { idx: 2, elapsed: 77 });
  first.noteBack();
  await page.check();
  assert.equal(page.away, null);
  assert.deepEqual(page.joins.map((j) => j[1]), ['device']);
  assert.deepEqual([page.open!.idx, page.open!.elapsedSeconds, page.open!.answers], [2, 77, { q3: ['C'] }]);
  const row = server.rows.get(K)!;
  assert.deepEqual([row.rev, row.device], [2, 'phone'], 'only looking does not take it away from the other device');
  // After that visit the next news covers the page again
  await pass(3000);
  server.other(K, { q4: { a: ['D'] } });
  await page.check();
  assert.equal(page.away!.kind, 'moved');
});

test('a page that only looks at the session of the other device: that one\'s clock runs on, the person here reads on', async () => {
  await page.begin();
  server.other(K, { q3: { a: ['C'] } }, { elapsed: 30 });
  first.noteBack();
  await page.check();
  await pass(3000);
  server.other(K, {}, { elapsed: 70 });
  await page.check();
  assert.deepEqual([page.away, slot().rev, page.open!.elapsedSeconds], [null, 3, 70]);
  page.pick('q1', ['A']);
  await pass(2000);
  assert.deepEqual([server.rows.get(K)!.rev, slot().dirty], [4, []], 'on the newest revision');
});

test('Continue on another device covers the device that was in use, also when its clock has moved on since', async () => {
  await page.begin();
  server.other(K, {}, { elapsed: 0 });
  server.other(K, {}, { elapsed: 40 });
  await page.check();
  assert.equal(page.away!.kind, 'moved');
});

test('Continue on another device without an answer yet covers this page', async () => {
  await page.begin();
  server.other(K, {}, { elapsed: 0 });
  await page.check();
  assert.equal(page.away!.kind, 'moved');
});

test('both changed something: nothing is lost, what changed here wins on the same question, the question on screen stays', async () => {
  await page.begin(K, [], { idx: 4 });
  server.other(K, { q1: { a: ['C'] }, q2: { a: ['C'], f: true } }, { idx: 1 });
  page.pick('q1', ['A']);
  page.pick('q5', ['B']);
  await page.check();
  assert.deepEqual([page.away, page.open!.idx, page.merges], [null, 4, 1]);
  assert.deepEqual(page.open!.answers, { q1: ['A'], q2: ['C'], q5: ['B'] });
  assert.deepEqual([...page.open!.flags], ['q2']);
  assert.deepEqual(stored().answers, page.open!.answers);
  assert.deepEqual([slot().rev, slot().dirty], [server.rows.get(K)!.rev, []]);
});

test('changed and changed back while the other device went on: nothing is left to send, and the newer state is still learned', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  await pass(2000);
  server.other(K, { q2: { a: ['C'] } });
  page.pick('q1', ['B']);
  page.pick('q1', ['A']);
  await page.check();
  await page.check();
  assert.deepEqual([slot().rev, slot().state.answers], [3, { q1: ['A'], q2: ['C'] }]);
});

test('a question that was checked on the other device keeps that answer', async () => {
  await page.begin();
  server.other(K, { q1: { a: ['C'], c: true } });
  page.pick('q1', ['A']);
  await pass(2000);
  assert.deepEqual([page.open!.answers.q1, [...page.open!.checked]], [['C'], ['q1']]);
  assert.deepEqual([stored().answers.q1, slot().dirty], [['C'], []]);
});

test('going to another question here while the other device was ahead: the page stays, takes what is new, and the session moves here', async () => {
  await page.begin();
  server.other(K, { q1: { a: ['C'] } });
  page.open!.idx = 3;
  page.save();
  await pass(2000);
  assert.deepEqual([page.away, page.open!.idx, page.open!.answers], [null, 3, { q1: ['C'] }]);
  assert.deepEqual([stored().idx, server.rows.get(K)!.device], [3, 'here']);
});

test('finished elsewhere: covered with the record; the copy is gone; later saves and answers are ignored', async () => {
  await page.begin();
  server.attempt('phone', K, 88);
  await page.check();
  assert.deepEqual(page.away, { kind: 'finished', key: K, recordId: 88 });
  assert.equal(readCopy(), null);
  const sent = server.log.length;
  page.save();
  await pass(10_000);
  assert.deepEqual([readCopy(), server.log.length], [null, sent]);
});

test('given up elsewhere: the next request says so', async () => {
  await page.begin();
  server.discard('phone', K);
  page.pick('q1', ['A']);
  await pass(2000);
  assert.deepEqual(page.away, { kind: 'discarded', key: K, recordId: null });
  assert.equal(readCopy(), null);
});

test('own writes cause no reading in the quiz; one is made when the cards are shown again', async () => {
  await page.begin();
  for (const id of ['q1', 'q2', 'q3']) {
    page.pick(id, ['A']);
    await pass(2000);
    await page.check();
  }
  assert.equal(server.gets, 0);
  // Something new on the phone was hidden behind this page's own writes
  server.post('phone', { key: K2, kind: 'practice', answered: 0, total: 1, startedAt: 5, timeLeft: null, base: 0, state: { ...stored(), key: K2 } });
  page.pick('q4', ['A']);
  await pass(2000);
  page.leave();
  await page.check();
  assert.equal(server.gets, 1);
  assert.deepEqual(page.rows.map((r) => r.key).sort(), [K, K2]);
  await page.check();
  assert.equal(server.gets, 1);
});

test('an answer that never arrived is not taken for another device', async () => {
  await page.begin();
  page.net = (send) => { send(); throw new Error('lost'); };
  page.open!.elapsedSeconds = 60;
  page.hidden = true;
  page.save();
  first.hideSaved();
  await flushMicro();
  page.net = null;
  page.hidden = false;
  await page.check();
  assert.deepEqual([page.away, page.joins.length, slot().rev], [null, 0, 2]);
});

test('hidden while the session went on elsewhere: the page is left alone, coming back shows the newest state', async () => {
  await page.begin();
  server.other(K, { q1: { a: ['C'] } });
  page.open!.elapsedSeconds = 300;
  page.hidden = true;
  page.save();
  first.hideSaved();
  await flushMicro();
  assert.deepEqual([page.away, page.joins.length, server.rows.get(K)!.rev], [null, 0, 2]);
  page.hidden = false;
  first.noteBack();
  await page.check();
  assert.deepEqual([page.joins.length, page.open!.answers, page.open!.elapsedSeconds], [1, { q1: ['C'] }, 1]);
});

// ---------------------------------------------------------------- the time is up, submit

const timed = { kind: 'exam' as const, timed: { limit: 600, warned: false, timeUp: false } };

test('the time is up on a page that is not in use: covered instead of submitted, the other device\'s clock counts', async () => {
  await page.begin(K, [], timed);
  server.other(K, { q1: { a: ['C'] } }, { elapsed: 100 });
  page.open!.elapsedSeconds = 600;
  page.save();
  await first.askSaved(3000);
  assert.equal(page.away!.kind, 'moved');
  assert.equal(slot().state.elapsed, 100);
  assert.equal(stored().timeUp ?? false, false);
});

test('the same with an answer that was not sent yet: it is added', async () => {
  await page.begin(K, [], timed);
  server.other(K, { q1: { a: ['C'] } }, { elapsed: 100 });
  page.net = lost;
  page.pick('q2', ['B']);
  await pass(2000);
  page.net = null;
  page.open!.elapsedSeconds = 600;
  page.save();
  await first.askSaved(3000);
  await flushMicro();
  assert.equal(page.away!.kind, 'moved');
  assert.deepEqual([stored().answers, stored().elapsed, slot().dirty], [{ q1: ['C'], q2: ['B'] }, 100, []]);
});

test('the time is up and nothing happened elsewhere, or nobody answers: the page goes on', async () => {
  await page.begin(K, [], timed);
  await first.askSaved(3000);
  assert.equal(page.away, null);
  first.setSavedIo({ list: () => new Promise(() => {}) });
  let done = false;
  void first.askSaved(3000).then(() => { done = true; });
  await pass(2900);
  assert.equal(done, false);
  await pass(200);
  assert.deepEqual([done, page.away], [true, null]);
});

test('finished elsewhere when the time runs out here: covered', async () => {
  await page.begin(K, [], timed);
  server.attempt('phone', K, 5);
  await first.askSaved(3000);
  assert.deepEqual(page.away, { kind: 'finished', key: K, recordId: 5 });
});

test('submit: what waits goes first, and an answer of another device comes back with it', async () => {
  await page.begin();
  server.other(K, { q1: { a: ['C'] } });
  page.pick('q2', ['B']);
  await first.settleSaved(2000);
  assert.deepEqual(page.open!.answers, { q1: ['C'], q2: ['B'] });
  assert.deepEqual([stored().answers, page.away], [page.open!.answers, null]);
});

test('submit with nothing waiting still learns that it was finished elsewhere; with no answer it waits 2 s at most', async () => {
  await page.begin();
  let done = false;
  page.net = () => new Promise(() => {});
  void first.settleSaved(2000).then(() => { done = true; });
  await pass(1900);
  assert.equal(done, false);
  await pass(200);
  assert.equal(done, true);
  first.pauseSaved();
  first.resumeSaved();
  page.net = null;
  server.attempt('phone', K, 9);
  await first.settleSaved(2000);
  assert.deepEqual(page.away, { kind: 'finished', key: K, recordId: 9 });
});

// ---------------------------------------------------------------- the stored copy, other sessions

test('the start: a newer state from another device replaces the copy, changes of this browser are kept on top', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  server.other(K, { q3: { a: ['C'] } }, { idx: 2 });
  await first.startSaved();
  assert.deepEqual([slot().rev, slot().state.answers, slot().state.idx], [2, { q3: ['C'] }, 2]);
  assert.equal(page.rows.length, 1);
  assert.deepEqual([page.rows[0]!.here, page.rows[0]!.ua], [false, 'Mozilla/5.0 (phone)']);
  // offline answers here, more answers there
  await page.resume(K, false);
  page.net = lost;
  page.pick('q1', ['A']);
  page.leave();
  await flushMicro();
  server.other(K, { q4: { a: ['D'] } });
  page.net = null;
  await first.startSaved();
  assert.deepEqual(slot().state.answers, { q1: ['A'], q3: ['C'], q4: ['D'] }, 'shown before anything is sent');
  await flushMicro();
  assert.deepEqual([stored().answers, slot().dirty], [{ q1: ['A'], q3: ['C'], q4: ['D'] }, []]);
});

test('the start: a session that was finished elsewhere is gone', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  server.attempt('phone', K, 3);
  await first.startSaved();
  assert.deepEqual([readCopy(), page.ended, page.rows], [null, ['a:finished'], []]);
});

test('a save from before v3.8 is sent as a new session; two browsers with different old ones: both are there', async () => {
  mem.set(SLOT, JSON.stringify({ v: 1, ids: ['q1', 'q2'], answers: { q1: ['A'] }, flags: [], idx: 1, elapsed: 5, mode: 'all', sheets: [], kind: 'practice', checked: [], key: K, startedAt: 1_700_000_000 }));
  server.post('phone', { key: K2, kind: 'practice', answered: 0, total: 1, startedAt: 5, timeLeft: null, base: 0, state: { v: 1, ids: ['q1'], answers: {}, flags: [], idx: 0, elapsed: 1, mode: 'all', sheets: [], kind: 'practice', checked: [], key: K2, startedAt: 5 } });
  await first.startSaved();
  await flushMicro();
  assert.deepEqual([slot().rev, stored().answers], [1, { q1: ['A'] }]);
  assert.deepEqual(page.rows.map((r) => r.key).sort(), [K, K2]);
});

test('a save without a valid key gets one, once', async () => {
  mem.set(SLOT, JSON.stringify({ v: 1, ids: ['q1'], answers: {}, idx: 0, elapsed: 5 }));
  const key = slot().state.key;
  assert.match(key, /^[0-9a-f]{32}$/);
  assert.equal(slot().state.key, key);
});

test('the server has no such session (an older backup): it gets it again', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  page.leave();
  await flushMicro();
  server.rows.clear();
  await first.startSaved();
  await flushMicro();
  assert.deepEqual([stored().answers, slot().rev], [{ q1: ['A'] }, 1]);
});

test('starting a new one tells the server what was given up for it, until it knows', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  page.net = lost;
  await page.begin(K2, [K]);
  assert.deepEqual([slot().state.key, slot().replaces], [K2, [K]]);
  page.leave();
  await first.startSaved();
  assert.deepEqual(page.rows, [], 'the old one does not come back meanwhile');
  page.net = null;
  // given up before it ever reached the server: the third one tells about both
  await page.begin(K3, [K2]);
  assert.deepEqual([server.rows.get(K)!.ended, server.rows.get(K2)!.ended, slot().replaces], ['discarded', 'discarded', []]);
  assert.equal(server.rows.get(K3)!.rev, 1);
});

test('Discard without a connection: gone here at once, told when it works again, also after a reload', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  page.net = lost;
  first.noteDiscarded(K);
  await flushMicro();
  assert.deepEqual([readCopy(), readExtras().gone, page.rows], [null, [K], []]);
  await first.startSaved();
  assert.deepEqual([page.rows, server.rows.get(K)!.ended], [[], null]);
  page.net = null;
  await page.check();
  assert.deepEqual([server.rows.get(K)!.ended, readExtras().gone], ['discarded', []]);
});

test('continuing another session makes room without losing what waits', async () => {
  server.post('phone', { key: K2, kind: 'practice', answered: 0, total: 1, startedAt: 5, timeLeft: null, base: 0, state: { v: 1, ids: ['q1', 'q2'], answers: { q2: ['B'] }, flags: [], idx: 0, elapsed: 1, mode: 'all', sheets: [], kind: 'practice', checked: [], key: K2, startedAt: 5 } });
  await page.begin();
  await page.check(true);
  page.net = lost;
  page.pick('q1', ['A']);
  page.leave();
  await flushMicro();
  await page.resume(K2);
  assert.deepEqual(page.open!.answers, { q2: ['B'] });
  assert.deepEqual([slot().state.key, readExtras().parked.map((p) => [p.state.key, p.dirty])], [K2, [[K, ['q1']]]]);
  page.net = null;
  await page.check();
  assert.deepEqual([stored().answers, readExtras().parked], [{ q1: ['A'] }, []]);
  page.leave();
  await flushMicro();
  await page.resume(K);
  assert.deepEqual(page.open!.answers, { q1: ['A'] });
});

test('finished here: nothing is told about it any more, what it gave up still is', async () => {
  page.net = lost;
  await page.begin(K2, [K]);
  first.noteFinished(K2);
  page.open = null;
  assert.deepEqual([readCopy(), readExtras().gone], [null, [K]]);
  page.net = null;
  await page.check();
  assert.deepEqual([server.rows.get(K)!.ended, server.rows.has(K2)], ['discarded', false]);
});

test('sign-out keeps the copy and waits a moment for the last answers', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  await first.drainSaved(1500);
  assert.deepEqual(stored().answers, { q1: ['A'] });
  assert.ok(readCopy());
});

// ---------------------------------------------------------------- two windows of one browser

test('continued in another window: this one is covered; back here it takes over', async () => {
  await page.begin();
  const win2 = new Page(second);
  win2.start();
  await win2.resume(K);
  first.otherWindow();
  assert.equal(page.away!.kind, 'window');
  win2.pick('q1', ['A']);
  await pass(2000);
  // The covered window is hidden or left: the copy of the other one stays
  const before = mem.get(SLOT);
  page.hidden = true;
  first.hideSaved();
  assert.equal(mem.get(SLOT), before);
  page.hidden = false;
  await page.resume(K);
  assert.deepEqual(page.open!.answers, { q1: ['A'] });
  second.otherWindow();
  assert.equal(win2.away!.kind, 'window');
  second.pauseSaved();
});

test('two windows side by side: one that only follows the other does not claim the session, so they never pull it back and forth', async () => {
  await page.begin();
  const win2 = new Page(second);
  win2.start();
  await win2.resume(K);
  win2.pick('q1', ['A']);
  first.noteBack();
  first.otherWindow();
  assert.deepEqual([page.away, page.joins.length, page.joins[0]![1]], [null, 1, 'window']);
  assert.notEqual(slot().win, undefined);
  const before = mem.get(SLOT);
  await page.check();
  assert.equal(mem.get(SLOT), before, 'nothing written, so the other window hears nothing');
  await pass(2000); // the other window sends its change
  first.otherWindow();
  assert.deepEqual([page.away, page.joins.length, slot().rev], [null, 1, server.rows.get(K)!.rev]);
  // Answering here does claim it
  page.pick('q2', ['B']);
  second.otherWindow();
  await flushMicro();
  assert.deepEqual(slot().state.answers, { q1: ['A'], q2: ['B'] });
  second.pauseSaved();
});

test('an idle window never overwrites the newer copy of another one', async () => {
  await page.begin();
  const win2 = new Page(second);
  win2.start();
  await win2.resume(K);
  win2.pick('q1', ['A']);
  // (this window has not heard of it yet)
  const before = mem.get(SLOT);
  page.open!.elapsedSeconds = 90;
  page.save();
  assert.equal(mem.get(SLOT), before);
  // Something changed here too: both are kept
  page.pick('q2', ['B']);
  assert.deepEqual(slot().state.answers, { q1: ['A'], q2: ['B'] });
  assert.deepEqual(page.open!.answers, { q1: ['A'], q2: ['B'] });
  second.pauseSaved();
});

test('a window that is behind sends nothing old: what waited in it went on in the other window', async () => {
  await page.begin();
  page.net = lost;
  page.pick('q1', ['A']);
  await pass(2000);
  const win2 = new Page(second);
  win2.start();
  await win2.resume(K);
  win2.pick('q1', ['B']);
  await pass(2000);
  assert.deepEqual(stored().answers, { q1: ['B'] });
  // The connection of the first window works again, and it has not heard of the other one yet
  page.net = null;
  await page.check();
  assert.deepEqual([stored().answers, slot().state.answers], [{ q1: ['B'] }, { q1: ['B'] }]);
  second.pauseSaved();
});

test('another window on Exam & practice leaves the changes of the window that is answering to that window', async () => {
  await page.begin();
  const win2 = new Page(second);
  win2.start();
  page.pick('q1', ['A']);
  await win2.check(true);
  assert.equal(server.log.length, 1);
  // That window was closed the hard way: its last changes are sent from here in the end
  await pass(1000);
  timers = [];
  first.pauseSaved();
  await pass(20_000);
  await win2.check(true);
  assert.deepEqual(stored().answers, { q1: ['A'] });
  second.pauseSaved();
});

test('finished in another window: this one asks the server', async () => {
  await page.begin();
  mem.delete(SLOT);
  first.otherWindow();
  assert.equal(page.checks, 1);
  server.attempt('here', K, 4);
  await page.check();
  assert.deepEqual(page.away, { kind: 'finished', key: K, recordId: 4 });
});

// ---------------------------------------------------------------- the clock on several devices (TD-2, FE-2, FE-1)

const timedState = (): SavedState => stored();
const tick = async (seconds: number): Promise<void> => {
  page.open!.elapsedSeconds += seconds;
  page.sync.tickSaved(page.open!);
  await pass(seconds * 1000);
  await page.check();
};

test('a timed exam that is only read tells its clock with the regular check, so another device goes on from there', async () => {
  await page.begin(K, [], timed);
  await tick(10);
  assert.deepEqual([server.log.length, slot().state.elapsed], [1, 10], 'stored here, not worth a request yet');
  await tick(10);
  assert.deepEqual(server.log[1]!.body.patch, { idx: 0, elapsed: 20, warned: false, timeUp: false, q: {} });
  await tick(20);
  assert.deepEqual([timedState().elapsed, server.gets], [40, 0], 'and nothing is read for it');
});

test('the clock that could not be told when the quiz was left goes out with the next check', async () => {
  await page.begin(K, [], timed);
  page.net = lost;
  page.open!.elapsedSeconds = 50;
  page.leave();
  await flushMicro();
  assert.equal(stored().elapsed, 0);
  page.net = null;
  await page.check();
  await flushMicro();
  assert.equal(stored().elapsed, 50);
});

test('without a time limit the clock is told once a minute', async () => {
  await page.begin();
  for (let i = 0; i < 6; i++) await tick(20);
  assert.deepEqual([server.log.length, stored().elapsed], [3, 120]);
});

test('the clock is told only by the device that wrote last, only while its page is on screen and not covered', async () => {
  await page.begin(K, [], timed);
  server.other(K, { q3: { a: ['C'] } }, { elapsed: 30 });
  first.noteBack();
  await page.check(); // only looking
  const sent = server.log.length;
  await tick(20);
  await tick(20);
  page.open!.elapsedSeconds += 30;
  page.hidden = true;
  page.save();
  first.hideSaved();
  await flushMicro();
  assert.deepEqual([server.log.length, server.rows.get(K)!.device], [sent, 'phone'], 'the session stays with the other device');
  page.hidden = false;
  first.noteBack();
  await page.check();
  page.pick('q1', ['A']); // now it is in use here
  await pass(2000);
  await tick(20);
  assert.equal(server.log.length, sent + 2);
  server.other(K, { q4: { a: ['D'] } });
  await page.check();
  assert.equal(page.away!.kind, 'moved');
  const before = server.log.length;
  first.tickSaved(quizOf(stored()));
  await page.check();
  assert.equal(server.log.length, before);
});

test('two devices with the exam on screen: the one in use tells its clock, and the other one never takes it over by that', async () => {
  await page.begin(K, [], timed);
  const phone = new Page(second, 'phone');
  const mine = new Map(mem);
  // (its own browser storage: swapped in while the phone acts)
  const theirs = new Map<string, string>();
  const on = async (p: 'phone' | 'pc', act: () => Promise<void> | void): Promise<void> => {
    const from = p === 'phone' ? theirs : mine;
    mem.clear();
    for (const [k, v] of from) mem.set(k, v);
    await act();
    from.clear();
    for (const [k, v] of mem) from.set(k, v);
  };
  await on('phone', async () => {
    phone.start();
    await second.startSaved();
    await phone.resume(K, false);
  });
  for (let i = 0; i < 5; i++) {
    page.open!.elapsedSeconds += 20;
    phone.open!.elapsedSeconds += 20;
    await on('pc', async () => { first.tickSaved(page.open!); await page.check(); });
    await on('phone', async () => { second.tickSaved(phone.open!); await phone.check(); });
    clock += 20_000;
  }
  assert.deepEqual([server.rows.get(K)!.device, page.away, phone.away, stored().elapsed], ['here', null, null, 100]);
  // Continue on the phone: the computer is covered although nothing was answered
  await on('phone', async () => { await phone.resume(K, true); });
  await on('pc', async () => { await page.check(); });
  assert.deepEqual([page.away?.kind, phone.away], ['moved', null]);
  second.pauseSaved();
});

/** The page is hidden at `at` seconds, `away` seconds pass, and it is shown again (its clock went on meanwhile) */
async function hideFor(away: number, during: () => void = () => {}): Promise<void> {
  page.save();
  page.hidden = true;
  first.hideSaved();
  await flushMicro();
  during();
  clock += away * 1000;
  page.open!.elapsedSeconds += away;
  page.hidden = false;
  first.noteBack();
}

test('an answer right after coming back does not charge the time in the background to an exam that went on elsewhere', async () => {
  await page.begin(K, [], { kind: 'exam', timed: { limit: 3600, warned: false, timeUp: false } });
  page.open!.elapsedSeconds = 5;
  await hideFor(3300, () => void server.other(K, { q1: { a: ['C'] } }, { elapsed: 300 }));
  clock += 2000;
  page.open!.elapsedSeconds += 2;
  page.pick('q2', ['B']); // before the check has answered
  assert.equal(slot().state.elapsed, 7);
  await page.check();
  await flushMicro();
  assert.deepEqual(stored().answers, { q1: ['C'], q2: ['B'] });
  assert.equal(stored().elapsed, 300, 'the clock of the device that was in use');
  assert.equal(page.open!.elapsedSeconds, 302, 'and what was spent here since');
  assert.equal(page.away, null);
});

test('the same when the change goes out before the check', async () => {
  await page.begin(K, [], { kind: 'exam', timed: { limit: 3600, warned: false, timeUp: false } });
  await hideFor(3300, () => void server.other(K, { q1: { a: ['C'] } }, { elapsed: 300 }));
  page.pick('q2', ['B']);
  await pass(2000);
  assert.deepEqual([stored().elapsed, page.open!.elapsedSeconds], [300, 302]);
});

test('nobody went on meanwhile: the time in the background counts as always', async () => {
  await page.begin(K, [], { kind: 'exam', timed: { limit: 3600, warned: false, timeUp: false } });
  page.open!.elapsedSeconds = 5;
  await hideFor(900);
  page.pick('q2', ['B']);
  assert.equal(slot().state.elapsed, 5);
  await page.check();
  page.pick('q3', ['B']);
  assert.equal(slot().state.elapsed, 905);
  await pass(2000);
  assert.equal(stored().elapsed, 905);
  // twice away before anything answers
  await hideFor(100);
  clock += 3000;
  page.open!.elapsedSeconds += 3;
  await hideFor(100);
  page.pick('q4', ['B']);
  assert.equal(slot().state.elapsed, 908);
  await pass(2000); // the answer to that change says that nobody else wrote
  page.pick('q5', ['B']);
  assert.equal(slot().state.elapsed, 1108);
});

test('a practice stands still in the background: nothing is taken off its clock, also while the server cannot be asked', async () => {
  await page.begin();
  page.open!.elapsedSeconds = 100;
  page.save();
  page.hidden = true;
  first.hideSaved();
  await flushMicro();
  page.net = lost;
  clock += 28_800_000; // a night; the clock of the quiz does not move
  page.hidden = false;
  first.noteBack();
  page.open!.elapsedSeconds += 3;
  page.pick('q1', ['A']);
  await pass(2000);
  assert.equal(slot().state.elapsed, 103, 'a reload now goes on from here');
  page.net = null;
  await page.check();
  page.pick('q2', ['A']);
  await pass(2000);
  assert.equal(stored().elapsed, 103);
});

test('a practice left open overnight on a computer that slept, and finished further on the phone: its clock is the one of the phone', async () => {
  await page.begin();
  page.open!.elapsedSeconds = 100;
  page.save();
  await pass(2000);
  const at = clock;
  server.other(K, { q1: { a: ['C'] } }, { elapsed: 260 });
  clock += 28_800_000;
  first.noteSlept(at, 100);
  page.pick('q2', ['B']);
  assert.equal(slot().state.elapsed, 100);
  await page.check();
  await flushMicro();
  assert.deepEqual([page.open!.elapsedSeconds, page.open!.answers, page.away], [260, { q1: ['C'], q2: ['B'] }, null]);
});

test('the reminder goes when the quiz is continued, finished, given up or over elsewhere, not with every answer', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  await pass(9000);
  page.leave();
  const steps: Array<[string, () => Promise<void> | void]> = [
    ['continued', () => page.resume()],
    ['finished', () => first.noteFinished(K)],
    ['given up', async () => { await page.begin(K2); page.notes = 0; first.noteDiscarded(K2); }],
    ['over elsewhere', async () => { await page.begin(K3); page.notes = 0; server.attempt('phone', K3, 5); await page.check(); }],
  ];
  assert.equal(page.notes, 0);
  for (const [name, act] of steps) {
    page.notes = 0;
    await act();
    await flushMicro();
    assert.ok(page.notes > 0, name);
  }
});

test('the computer slept and nothing said so: the same as coming back', async () => {
  await page.begin(K, [], { kind: 'exam', timed: { limit: 3600, warned: false, timeUp: false } });
  await pass(5000);
  const at = clock;
  server.other(K, { q1: { a: ['C'] } }, { elapsed: 300 });
  clock += 3_000_000;
  page.open!.elapsedSeconds = 3005;
  first.noteSlept(at);
  page.pick('q2', ['B']);
  await page.check();
  assert.deepEqual([stored().elapsed, page.open!.elapsedSeconds, page.away], [300, 300, null]);
});

for (const waits of [true, false]) {
  test(`the time ran out on a device that woke up, and the first question to the server fails (${waits ? 'an answer waits' : 'nothing waits'}): the exam goes on elsewhere untouched`, async () => {
    await page.begin(K, [], timed);
    if (waits) {
      page.net = lost;
      page.pick('q2', ['B']);
      await pass(2000);
    }
    await hideFor(5000, () => void server.other(K, { q1: { a: ['C'] } }, { elapsed: 100 }));
    page.net = null;
    first.setSavedIo({ list: async () => { throw new Error('offline'); } });
    await first.askSaved(3000);
    assert.deepEqual([page.away, page.joins.length], [null, 0], 'no answer');
    page.open!.timed = { limit: 600, warned: false, timeUp: true };
    page.save(); // the page marks it and submits
    await first.settleSaved(2000, true);
    assert.deepEqual([stored().elapsed, stored().timeUp ?? false], [100, false], 'nothing of this clock arrives');
    assert.deepEqual(stored().answers, waits ? { q1: ['C'], q2: ['B'] } : { q1: ['C'] });
    assert.deepEqual([page.joins.length, page.open!.elapsedSeconds, page.open!.timed!.timeUp], [1, 100, false], 'and the page follows the exam');
  });
}

test('the answer to the waiting change comes before the submit: the page follows the exam then already', async () => {
  await page.begin(K, [], timed);
  server.other(K, { q1: { a: ['C'] } }, { elapsed: 100 });
  page.open!.elapsedSeconds = 700;
  page.open!.timed = { limit: 600, warned: false, timeUp: true };
  page.pick('q2', ['B']);
  await flushMicro();
  assert.equal(page.away!.kind, 'moved');
  assert.deepEqual([stored().elapsed, stored().timeUp ?? false, slot().state.elapsed, stored().answers], [100, false, 100, { q1: ['C'], q2: ['B'] }]);
  assert.equal(server.log.length, 3, 'and nothing more is sent');
});

test('the same with a page that is closed before anything arrives: its copy never ends the exam either', async () => {
  await page.begin(K, [], timed);
  page.net = lost;
  page.open!.elapsedSeconds = 5000;
  page.open!.timed = { limit: 600, warned: false, timeUp: true };
  page.pick('q2', ['B']);
  await flushMicro();
  page.leave();
  server.other(K, { q1: { a: ['C'] } }, { elapsed: 100 });
  page.net = null;
  await page.check();
  await flushMicro();
  await page.check();
  assert.deepEqual([stored().elapsed, stored().timeUp ?? false, stored().answers], [100, false, { q1: ['C'], q2: ['B'] }]);
  assert.deepEqual([slot().state.elapsed, slot().state.timeUp ?? false, slot().dirty], [100, false, []]);
});

test('nobody else wrote: the last answer goes first, and then that the time is up', async () => {
  await page.begin(K, [], timed);
  page.net = lost;
  page.pick('q2', ['B']);
  await pass(2000);
  page.net = null;
  page.open!.elapsedSeconds = 601;
  page.open!.timed = { limit: 600, warned: false, timeUp: true };
  page.save();
  await flushMicro();
  assert.deepEqual(server.log.slice(1).map((l) => l.body.patch), [{ idx: 0, q: { q2: { a: ['B'] } } }, { idx: 0, elapsed: 601, warned: false, timeUp: true, q: {} }]);
  assert.deepEqual(server.log.slice(1).map((l) => l.body.timeLeft), [600, 0]);
  assert.deepEqual([stored().timeUp, stored().elapsed, slot().dirty], [true, 601, []]);
});

// ---------------------------------------------------------------- requests that hang or overtake each other (FE-6, FE-7)

test('a request that never answers has failed after 20 s: what waits goes out again, and the page learns again', async () => {
  for (const how of ['hidden', 'queue'] as const) {
    mem.clear();
    server = new FakeSaved();
    server.now = Math.floor(clock / 1000);
    freshWindows();
    page = new Page(first);
    page.start();
    const key = how === 'hidden' ? K : K2;
    await page.begin(key);
    page.net = () => new Promise(() => {});
    page.pick('q1', ['A']);
    if (how === 'hidden') {
      page.hidden = true;
      first.hideSaved();
      await flushMicro();
      page.hidden = false;
    } else await pass(2000);
    page.net = null;
    await pass(20_000);
    await page.check();
    assert.deepEqual([server.rows.get(key)!.state!.answers, slot().dirty], [{ q1: ['A'] }, []], how);
    await pass(3000);
    server.other(key, { q2: { a: ['B'] } });
    await page.check();
    assert.equal(page.away!.kind, 'moved', how);
  }
});

test('a request that hangs longer than its time limit (the timer stood still with the page) does not keep the page from learning', async () => {
  await page.begin();
  page.net = () => new Promise(() => {});
  page.open!.elapsedSeconds = 100;
  page.hidden = true;
  page.save();
  first.hideSaved();
  page.hidden = false;
  timers = []; // frozen: no timer ever runs
  server.other(K, { q2: { a: ['B'] } }, { elapsed: 200 });
  clock += 30_000;
  await page.check();
  assert.equal(page.away!.kind, 'moved');
  first.pauseSaved();
});

test('two reads that overtake each other: the older answer changes nothing, and the session stays where it is', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  await page.check();
  const held: Array<() => void> = [];
  first.setSavedIo({ list: async (have) => { const a = server.list('here', have); await new Promise<void>((r) => { held.push(r); }); return a; } });
  server.other(K, { q1: { a: ['A'] } });
  void page.check(true); // carries the older list
  await flushMicro();
  server.other(K, { q2: { a: ['A'] } });
  server.discard('phone', K2);
  void page.check(true);
  await flushMicro();
  held[1]!();
  await flushMicro();
  const [rows, row] = [page.rows, server.rows.get(K)!];
  held[0]!();
  await flushMicro();
  await pass(5000);
  assert.deepEqual([page.rows, row.rev, row.device, server.log.at(-1)!.device], [rows, 3, 'phone', 'phone']);
  assert.deepEqual(slot().state.answers, { q1: ['A'], q2: ['A'] });
});

test('a read that is older than what the page learned meanwhile is asked again, it is not taken for a loss', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  await page.check();
  let release: () => void = () => {};
  first.setSavedIo({ list: async (have) => { const a = server.list('here', have); await new Promise<void>((r) => { release = r; }); return a; } });
  server.other(K, { q1: { a: ['A'] } });
  void page.check(true);
  await flushMicro();
  // another window of this browser learns something newer and stores it
  server.other(K, { q2: { a: ['A'] } });
  mem.set(SLOT, JSON.stringify({ ...stored(), rev: 3, dirty: [], replaces: [] }));
  release();
  await flushMicro();
  await pass(5000);
  assert.deepEqual([server.rows.get(K)!.rev, server.rows.get(K)!.device], [3, 'phone']);
  first.setSavedIo({ list: async (have) => server.list('here', have) });
  const gets = server.gets;
  await page.check(true);
  assert.equal(server.gets, gets + 1);
});

test('something asked for while a try fails is tried at once: a new session does not wait for the next change', async () => {
  await page.begin();
  let fail: () => void = () => {};
  page.net = () => new Promise((_, no) => { fail = () => no(new Error('offline')); });
  page.pick('q1', ['A']);
  await pass(2000);
  void page.begin(K2, [K]);
  await flushMicro();
  page.net = null;
  fail();
  await flushMicro();
  assert.deepEqual([server.rows.get(K2)?.rev, server.rows.get(K)!.ended], [1, 'discarded']);
});

// ---------------------------------------------------------------- the storage is full (FE-4)

/** Nothing can be written any more (`blocked`: nor read) */
function noStorage(blocked = false): () => void {
  const { setItem, getItem } = localStorage;
  const no = (): never => { throw new Error('QuotaExceededError'); };
  localStorage.setItem = no;
  if (blocked) localStorage.getItem = no;
  return () => Object.assign(localStorage, { setItem, getItem });
}

test('the storage is full: the open quiz goes on in memory, nothing disappears, nothing claims that another window has it', async () => {
  await page.begin();
  page.pick('q1', ['A']);
  await pass(3000);
  page.hidden = true;
  first.hideSaved(); // the copy is no longer signed by this window
  await flushMicro();
  page.hidden = false;
  first.noteBack();
  await page.check();
  await pass(3000);
  const again = noStorage();
  try {
    page.pick('q2', ['B']);
    await pass(500);
    page.pick('q3', ['C']);
    await pass(20_000);
    await page.check();
    assert.deepEqual([page.away, page.merges, page.open!.answers], [null, 0, { q1: ['A'], q2: ['B'], q3: ['C'] }]);
    assert.deepEqual(stored().answers, page.open!.answers);
    assert.equal(readCopy(), null, 'an older copy that would come back after a reload is gone, the server has all of it');
    page.pick('q4', ['D']);
    page.leave(); // the last answer goes out although it was never stored
    await flushMicro();
    assert.deepEqual(stored().answers.q4, ['D']);
    assert.deepEqual(first.takeSaved(K)?.answers, stored().answers, 'Continue opens what was last on screen');
  } finally {
    again();
  }
});

test('the storage is blocked altogether: leaving within 2 s still sends the last answer', async () => {
  const again = noStorage(true);
  try {
    await page.begin();
    page.pick('q1', ['A']);
    await pass(3000);
    page.pick('q2', ['B']);
    page.leave();
    await flushMicro();
    assert.deepEqual(stored().answers, { q1: ['A'], q2: ['B'] });
  } finally {
    again();
  }
});

test('the storage is full: Continue on another session gives that one, and what waited of the first one still goes out', async () => {
  server.post('phone', { key: K2, kind: 'practice', answered: 0, total: 1, startedAt: 5, timeLeft: null, base: 0, state: { v: 1, ids: ['q1', 'q2'], answers: { q2: ['B'] }, flags: [], idx: 0, elapsed: 1, mode: 'all', sheets: [], kind: 'practice', checked: [], key: K2, startedAt: 5 } });
  await page.begin();
  await page.check(true);
  page.net = lost;
  page.pick('q1', ['A']);
  page.leave();
  await flushMicro();
  const again = noStorage();
  try {
    await page.resume(K2);
    assert.deepEqual([page.open!.key, page.open!.answers], [K2, { q2: ['B'] }]);
    page.net = null;
    page.pick('q1', ['C']);
    await pass(3000);
    await page.check();
    assert.deepEqual([server.rows.get(K2)!.state!.answers, stored().answers], [{ q1: ['C'], q2: ['B'] }, { q1: ['A'] }]);
  } finally {
    again();
  }
});

// ---------------------------------------------------------------- a clock that runs ahead (FE-5, S1)

test('a session started on a device whose clock is an hour ahead keeps its key and its start here', async (ctx) => {
  ctx.mock.method(Date, 'now', () => clock);
  const startedAt = Math.floor(clock / 1000) + 3600;
  const state: SavedState = { v: 1, ids: ['q1', 'q2'], answers: {}, flags: [], idx: 0, elapsed: 0, mode: 'all', sheets: ['S'], kind: 'practice', checked: [], key: K, startedAt };
  server.post('phone', { key: K, kind: 'practice', answered: 0, total: 2, startedAt, timeLeft: null, base: 0, state });
  await page.check(true);
  assert.equal(page.rows[0]!.state.startedAt, startedAt);
  const s = first.takeSaved(K)!;
  page.open = { ...quizOf(s), startedAt: s.startedAt, qs: qs.slice(0, 2) };
  first.openSaved(structuredClone(s), true);
  await flushMicro();
  server.other(K, { q1: { a: ['A'] } });
  page.pick('q2', ['B']);
  page.leave();
  await flushMicro();
  await page.check(true);
  await flushMicro();
  assert.deepEqual([slot().state.key, slot().state.startedAt, [...server.rows.keys()]], [K, startedAt, [K]]);
  assert.deepEqual(new Set(server.log.map((l) => l.body.startedAt)), new Set([startedAt]));
});

// ---------------------------------------------------------------- just taken over (TD-4)

/** The computer (this page) takes the session over; the last answer of the phone arrives `ms` later */
async function lateAnswer(ms: number, act: () => void = () => {}): Promise<void> {
  await page.begin();
  page.leave();
  await flushMicro();
  server.other(K, { q1: { a: ['A'] } }, { idx: 1 });
  await page.check();
  await page.resume(K);
  act();
  await pass(ms);
  server.other(K, { q2: { a: ['B'] } }, { idx: 2 });
}

test('Continue was pressed a moment ago, and the last answer of the other device comes in after it: taken in, the session stays here', async () => {
  await lateAnswer(3000);
  await pass(6000);
  assert.equal(page.checks, 1, 'the server is asked once more by itself');
  await page.check();
  assert.deepEqual([page.away, page.open!.answers, page.open!.idx], [null, { q1: ['A'], q2: ['B'] }, 2]);
  assert.equal(server.rows.get(K)!.device, 'here', 'so the other device learns that it moved');
  assert.deepEqual(server.log.at(-1)!.body.patch?.q, {});
  // After that, news is news again
  await pass(3000);
  server.other(K, { q3: { a: ['C'] } });
  await page.check();
  assert.equal((page.away as Away | null)?.kind, 'moved');
});

test('the same after something was done here: the question on screen stays', async () => {
  await lateAnswer(3000, () => {
    page.open!.idx = 4;
    page.save();
  });
  await pass(6000);
  await page.check();
  assert.deepEqual([page.away, page.open!.answers, page.open!.idx, page.joins.length], [null, { q1: ['A'], q2: ['B'] }, 4, 0]);
  assert.equal(server.rows.get(K)!.device, 'here');
});

test('what the other device does more than 9 s later covers this page', async () => {
  await lateAnswer(9000);
  await page.check();
  await pass(100);
  server.other(K, { q3: { a: ['C'] } });
  await page.check();
  assert.equal(page.away!.kind, 'moved');
});

// ---------------------------------------------------------------- the other windows of this browser (TD-1, TD-5, TD-7)

test('covered because of another window, and that one finishes or gives it up: this page asks at once and says so', async () => {
  for (const how of ['finished', 'discarded', 'replaced'] as const) {
    mem.clear();
    server = new FakeSaved();
    server.now = Math.floor(clock / 1000);
    freshWindows();
    page = new Page(first);
    page.start();
    await page.begin();
    const win2 = new Page(second);
    win2.start();
    await second.startSaved();
    await win2.resume(K);
    first.otherWindow();
    assert.equal(page.away!.kind, 'window');
    page.checks = 0;
    if (how === 'finished') {
      server.attempt('here', K, 12);
      second.noteFinished(K);
      win2.open = null;
      first.otherWindow();
      first.otherWindow(); // (the event of the second key)
      assert.equal(page.checks, 1, 'the server is asked, once');
      await page.check();
      assert.deepEqual(page.away, { kind: 'finished', key: K, recordId: 12, here: true });
    } else {
      if (how === 'discarded') {
        win2.open = null;
        second.noteDiscarded(K);
      } else await win2.begin(K2, [K]);
      first.otherWindow();
      await flushMicro();
      if (page.away!.kind === 'window') await page.check();
      assert.deepEqual(page.away, { kind: 'discarded', key: K, recordId: null, here: true }, how);
    }
    second.pauseSaved();
  }
});

test('finished on another device while another window covers this page: it still says "another device"', async () => {
  await page.begin();
  const win2 = new Page(second);
  win2.start();
  await second.startSaved();
  await win2.resume(K);
  first.otherWindow();
  server.attempt('phone', K, 13);
  await win2.check();
  assert.deepEqual(win2.away, { kind: 'finished', key: K, recordId: 13 });
  first.otherWindow();
  await page.check();
  assert.deepEqual(page.away, { kind: 'finished', key: K, recordId: 13 });
  second.pauseSaved();
});

test('Exam & practice in a second window: a session given up or finished in the first one leaves the list at once', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  const win2 = new Page(second);
  win2.start();
  await second.startSaved();
  assert.deepEqual(win2.rows.map((r) => r.key), [K]);
  first.noteDiscarded(K);
  second.otherWindow();
  assert.deepEqual([win2.rows, win2.checks], [[], 1]);
  await flushMicro();
  await win2.check();
  await page.begin();
  assert.equal(readCopy(), null, 'a session that was given up never comes back');
  await page.begin(K2);
  second.otherWindow();
  await win2.check();
  assert.deepEqual(win2.rows.map((r) => r.key), [K2]);
  await page.begin(K3, [K2]);
  second.otherWindow();
  assert.deepEqual(win2.rows, [], 'replaced by another one');
  second.pauseSaved();
});

test('the first window learns that the phone has finished it: the list of the second window follows without waiting for the server', async () => {
  await page.begin();
  page.leave();
  await flushMicro();
  const win2 = new Page(second);
  win2.start();
  await second.startSaved();
  assert.equal(win2.rows.length, 1);
  server.attempt('phone', K, 14);
  await page.check(true);
  assert.equal(readCopy(), null);
  second.otherWindow();
  assert.deepEqual([win2.rows, win2.checks], [[], 1]);
  second.pauseSaved();
});

// ---------------------------------------------------------------- everything at once

/** The windows of the random runs: a reload or a new tab is a fresh copy of the module */
const windows: Sync[] = [first, second];
for (let i = 3; i <= 6; i++) windows.push((await import(other.replace('=2', `=${i}`))) as Sync);

/** One random run; returns what went wrong at its end (nothing: []) */
async function randomRun(seed: number): Promise<string[]> {
  let r = (seed * 2654435761) >>> 0;
  const rnd = (n: number): number => {
    r = (r ^ (r << 13)) >>> 0;
    r ^= r >>> 17;
    r = (r ^ (r << 5)) >>> 0;
    return r % n;
  };
  const last = new Map<string, { here?: string; phone?: string }>();
  let at = 0;
  let line: 'works' | 'offline' | 'answers get lost' = 'works';
  let hiddenTab: Page | null = null;
  const lineOf = (p: Page): void => {
    p.net = line === 'works' ? null : (send) => {
      if (line !== 'offline' && rnd(2)) send();
      throw new Error(line);
    };
  };
  const nextPage = (): Page => {
    at = (at + 1) % windows.length;
    const p = new Page(windows[at]!);
    p.start();
    lineOf(p);
    return p;
  };
  const back = async (): Promise<void> => {
    page.sync.noteBack();
    if ((page.away?.kind === 'moved' || page.away?.kind === 'window') && readCopy()) await page.resume(K, false);
    if (line !== 'offline') await page.check();
  };
  const hide = async (): Promise<void> => {
    if (!page.away) page.save();
    page.hidden = true;
    page.sync.hideSaved();
    if (rnd(2)) await flushMicro();
  };
  await page.begin();
  for (let i = 25 + rnd(30); i > 0; i--) {
    const id = `q${1 + rnd(5)}`;
    const a = 'ABCD'[rnd(4)]!;
    const here = page.open != null && !page.away;
    const there = server.rows.get(K)!.state;
    const what = rnd(15);
    if (what < 4 && here && !page.open!.checked.has(id)) {
      page.pick(id, [a]);
      last.set(id, { ...last.get(id), here: a });
    } else if (what < 6 && there && !there.checked.includes(id)) {
      server.other(K, { [id]: rnd(6) ? { a: [a] } : { a: [a], c: true } });
      last.set(id, { ...last.get(id), phone: a });
    } else if (what === 6 && there) server.other(K, {}, { elapsed: there.elapsed + rnd(40) });
    else if (what === 7 && here) {
      page.open!.idx = rnd(5);
      page.save();
    } else if (what === 14 && here) { // the regular check of a page that is only read
      page.open!.elapsedSeconds += 10 + rnd(90);
      page.sync.tickSaved(page.open!);
      if (line !== 'offline') await page.check();
    } else if (what === 8) {
      line = (['works', 'offline', 'answers get lost'] as const)[rnd(3)]!;
      lineOf(page);
    } else if (what === 9) await pass([300, 2500, 9000, 70_000][rnd(4)]!);
    else if (what === 10) {
      await hide();
      page.hidden = false;
      await back();
    } else if (what === 11) {
      page.leave();
      if (readCopy()) await page.resume(K);
    } else if (what === 12) { // a reload; the page's last requests are on their way or not
      await hide();
      for (const p of [page, hiddenTab]) p?.sync.pauseSaved();
      hiddenTab = null;
      timers = [];
      page = nextPage();
      if (line !== 'offline') await page.sync.startSaved();
      await page.resume(K, false);
    } else if (what === 13) { // to another tab of this browser and back
      await hide();
      const was = page;
      if (hiddenTab) {
        page = hiddenTab;
        page.hidden = false;
        lineOf(page);
        page.sync.otherWindow();
        await back();
      } else {
        page = nextPage();
        await page.sync.startSaved();
        await page.resume(K, rnd(2) === 0);
      }
      hiddenTab = was;
    }
    hiddenTab?.sync.otherWindow();
  }
  line = 'works';
  for (const p of [page, hiddenTab]) if (p) lineOf(p);
  for (let i = 0; i < 2; i++) {
    await pass(20_000);
    await page.check(i > 0);
  }
  for (const w of windows) w.pauseSaved();
  const wrong: string[] = [];
  const end = stored();
  const c = readCopy();
  if (!c || dirtyIds(end, c.state).length || c.dirty.length || c.rev !== server.rows.get(K)!.rev) wrong.push('the copy and the server differ');
  for (const [id, l] of last) {
    const got = end.answers[id]?.[0];
    if (got === undefined || (got !== l.here && got !== l.phone)) wrong.push(`${id} is ${got}, last were ${l.here} here and ${l.phone} on the phone`);
  }
  return wrong;
}

test('random runs of two tabs, a phone, reloads and a bad connection: every last answer is there, and all of them agree in the end', async () => {
  for (let seed = 1; seed <= 250; seed++) {
    for (const w of windows) w.pauseSaved();
    mem.clear();
    timers = [];
    clock += 10_000_000;
    server = new FakeSaved();
    server.now = Math.floor(clock / 1000);
    setStorageOwner(null);
    for (const w of windows) w.resumeSaved();
    setStorageOwner(7);
    for (const w of windows) w.pauseSaved();
    page = new Page(first);
    page.start();
    assert.deepEqual(await randomRun(seed), [], `seed ${seed}`);
  }
});
