// v3.8: the unfinished exam / practice belongs to the account: whatever is unfinished is the same on every device. The browser's
// copy (session-storage.ts) stays the first place every change is written; this module sends what changed to the server, learns
// what other devices did, and brings the two together (domain/saved-merge.ts has the rules). It replaces the reporting of
// saved-marker.ts (v3.1); the reminders still come from the same requests.
//
// Nothing here may disturb the quiz: a request that fails keeps everything for the next try. The page itself (the open quiz, the
// overlay, the cards) is reached only through `SyncHost`, so this module draws nothing.
import type { SavedAnswer, SavedBody, SavedEnd, SavedList, SavedRow } from '../types/api.ts';
import { discardSaved, fetchSaved, sendSaved } from '../api/saved.ts';
import {
  cleanState, countsOf, dirtyIds, isSessionKey, overlay, patchOf, placeIn, placeSig, ranOut, sameContent, sigsOf, withClock, type QuestionPatch,
  type SavedState,
} from '../domain/saved-merge.ts';
import {
  clearSaved, rawCopy, readCopy, readExtras, stateFrom, writeCopy, writeExtras, type SavedCopy, type SessionToSave,
} from './session-storage.ts';
import { storageOwner } from './storage-keys.ts';

/** A change goes out this long after the last one, and at the latest this long after the first one that waits */
const WAIT_MS = 2000;
const MAX_WAIT_MS = 8000;
/**
 * The running clock alone is worth a request after this many seconds, and only from the device that wrote last: when the quiz is
 * left or hidden, and with the regular check while it is on screen (`tickSaved`; a session without a time limit: once a minute)
 */
const CLOCK_S = 15;
const LOOSE_CLOCK_S = 60;
/** How long a finished check still counts as coming back (another window's last write may arrive a moment later) */
const BACK_REST_MS = 2000;
const BACK_MS = 60_000;
/** Another window that shows the quiz sends its own changes; only when its copy stands still this long, it is sent from here */
const HELD_MS = 15_000;
/**
 * Continue was pressed here: the device it was taken from may still send its last changes (they wait `MAX_WAIT_MS` at most). They
 * are taken in, and the session stays here. After `LATE_MS` the server is asked once more; from then on news is news again
 */
const LATE_MS = 9000;
const TOOK_MS = 60_000;
/** A request that gives no answer for this long has failed (the network went away with it, the page was frozen) */
const HANG_MS = 20_000;
const MAX_REPLACES = 20;
/** The other windows of this browser are told about so many sessions that ended here */
const MAX_ENDED = 10;
/** The start of the app waits this long for the server's unfinished sessions (they are drawn when they come later) */
const START_MS = 6000;

/** Why the open quiz is covered: it goes on on another device / in another window of this browser, or it is over */
export type AwayKind = 'moved' | 'window' | SavedEnd;
export interface Away {
  kind: AwayKind;
  key: string;
  recordId: number | null;
  /** Over: it was finished or given up in another window of this browser, not on another device */
  here?: boolean;
}

export interface SyncHost {
  /** The key of the quiz that can be answered on this page now (null: none, covered, or its result is on its way) */
  open(): string | null;
  /** The key of the quiz that is covered because it goes on elsewhere (null: none) */
  covered(): string | null;
  /** The seconds used of the open quiz as its own clock counts them now (domain/quiz-clock.ts decides what counts in the background) */
  used(): number;
  /**
   * Another device added something: takes it into the open quiz, the question on screen stays. `clock`: the seconds used are these
   * now; left out, the longer time counts. Returns the quiz as it is now
   */
  merge(s: SavedState, clock?: number): SavedState | null;
  /** The newest state takes the place of the open quiz; `from`: where it comes from, for the toast (null = no toast) */
  join(s: SavedState, from: 'device' | 'window' | null): void;
  /** Covers the open quiz */
  away(a: Away): void;
  /** A stored session that is not open has ended elsewhere */
  dropped(s: SavedState, how: SavedEnd, recordId: number | null): void;
  /** The unfinished sessions of the server */
  list(rows: SavedRow[]): void;
  /** The cards may look different now */
  changed(): void;
  /** Asks the server for the sign-in state (and with it for news) soon */
  check(): void;
}

const NO_HOST: SyncHost = {
  open: () => null, covered: () => null, used: () => 0, merge: () => null, join: () => {}, away: () => {}, dropped: () => {}, list: () => {}, changed: () => {}, check: () => {},
};
let host: SyncHost = NO_HOST;

export function setSavedHost(h: SyncHost): void {
  host = h;
}

type Timer = ReturnType<typeof setTimeout>;

/** The part of a service worker registration that is used here */
interface NoteTray {
  getNotifications?(o: { tag: string }): Promise<Array<{ close(): void }>>;
}

/** The calls this module makes; tests swap them */
const io = {
  send: sendSaved as (b: SavedBody, keepalive: boolean) => Promise<SavedAnswer>,
  list: fetchSaved as (have: string | null) => Promise<SavedList>,
  discard: discardSaved as (key: string) => Promise<{ ok: boolean; stamp?: string }>,
  now: (): number => Date.now(),
  hidden: (): boolean => (globalThis as { document?: { visibilityState?: string } }).document?.visibilityState === 'hidden',
  later: (fn: () => void, ms: number): Timer => {
    const id = setTimeout(fn, ms);
    // (node: a waiting change must not keep a test run alive)
    (id as unknown as { unref?: () => void }).unref?.();
    return id;
  },
  cancel: (t: Timer | undefined): void => clearTimeout(t),
  /** Takes the reminder of an unfinished session out of the notification tray (a browser without notifications: nothing) */
  clearNotes: async (): Promise<void> => {
    // (`ready` would wait for ever where there is no worker)
    const sw = (globalThis.navigator as { serviceWorker?: { getRegistration(): Promise<NoteTray | undefined> } } | undefined)?.serviceWorker;
    const reg = await sw?.getRegistration();
    for (const n of (await reg?.getNotifications?.({ tag: 'remind' })) ?? []) n.close();
  },
};

/** It was continued, finished or given up: a reminder that still says "not finished yet" goes */
function clearRemindNotes(): void {
  void io.clearNotes().catch(() => {});
}

/** Test hook: replace the network calls, the clock and the timer (only the given parts change) */
export function setSavedIo(part: Partial<typeof io>): void {
  Object.assign(io, part);
}

/** This window (a reload is a new one); written into the stored copy while its quiz is on screen */
const WIN = Math.random().toString(36).slice(2, 12);

/** One unfinished session with everything that waits for the server */
interface Rec {
  state: SavedState;
  rev: number;
  dirty: Set<string>;
  replaces: string[];
  /** The state the server has at `rev`, when known: patches then carry only what differs */
  known: SavedState | null;
  /** What requests without an answer said: the server may have it or not, so it is said again until one is answered */
  sent: Map<string, QuestionPatch>;
  /** The person went to another question or changed the language */
  moved: boolean;
  /** Left or hidden after a while: the clock is worth telling */
  tick: boolean;
  /** Continue was pressed here: the other devices must learn that it moved */
  take: boolean;
  /** The clock the server knows */
  told: number;
  /** The last request got no answer: the server may have it, and then the newer revision there is this device's own */
  lost: boolean;
  /** This browser wrote last, as far as this page knows */
  mine: boolean;
  parked: boolean;
}

interface Flight {
  gen: number;
  at: number;
  key: string;
  keepalive: boolean;
  state: SavedState;
  whole: boolean;
  /** It carries answers, marks, checks or strikes */
  changed: boolean;
  sigs: Map<string, string>;
  replaces: string[];
  take: boolean;
  asked: 'submit' | 'timeUp' | null;
  tick: boolean;
  /** The seconds used that it says */
  clock: number;
  /** The time ran out here, and it says nothing about that */
  held: boolean;
  mark: string;
}

/** The session of the stored copy (or of the open quiz) in memory, and the raw text this window read or wrote last */
let cur: Rec | null = null;
let curRaw: string | null = null;
/** The key of the stored copy as this window saw it last (undefined: not looked yet) */
let slotKey: string | null | undefined;
/** The window that signs the copy this page only looks at (it came back, or was reloaded, and nothing was done here since) */
let follows: string | null = null;
/** The key and the given-up sessions of a quiz that starts now */
let starting: { key: string; replaces: string[] } | null = null;
/** The other unfinished sessions of the server, as last read */
let remote: SavedRow[] = [];
/** The last list as the server sent it, also with those that are over for this browser */
let lastRows: SavedRow[] = [];
/** Finished or given up here or elsewhere: whatever still arrives about them is ignored */
const closed = new Set<string>();
/** The server has no (or an older) state: the next request carries all of it */
const resend = new Set<string>();
/** The server refuses this state for good (too large): it stays in this browser only */
const refused = new Set<string>();

/** The digest of the unfinished sessions this page knows; null = not known */
let stamp: string | null = null;
/** The digest came with a write of this page: a change of another device just before it could be hidden behind it */
let unverified = false;
/** Counts every start and end of a write: an answer read across one may be older than it */
let seq = 0;
const flights = new Set<Flight>();
/** Numbers the reads of the list: an answer that a later one has overtaken is ignored */
let asks = 0;
let answeredAsk = 0;
/** Bumped on sign-out, a lost session and a new sign-in: what was asked before is ignored */
let gen = 0;
let paused = false;
let owner: number | null = null;

let timer: Timer | undefined;
let firstAt = 0;
/** The open quiz may send now (its waiting time is over, or something asked for it) */
let due = false;
/** Submit: the open quiz sends even when nothing changed, the answer says whether it is still open */
let force: { key: string; timeUp: boolean } | null = null;
let running: { gen: number; p: Promise<void> } | null = null;
/** Something asked for sending while it was running */
let more = false;

let backAt = 0;
let backUntil = 0;
let held: { raw: string; at: number } | null = null;
/** Continue was pressed here; `acted`: something was done here since */
let took: { key: string; at: number; acted: boolean } | null = null;
let lateTimer: Timer | undefined;
/**
 * The page of the open quiz was in the background (`hiddenAt`: it is now, `used`: its clock then). The clock of a timed exam went
 * on, but somebody may have gone on elsewhere meanwhile, and then these seconds do not count: they are left out of everything that
 * is stored and sent until the server was asked (`secs`; a quiz without a limit has none, its clock stood still). `since`: on
 * screen again; `active`: seconds on screen before that
 */
let gap: { key: string; secs: number; since: number; active: number } | null = null;
let hiddenAt: { key: string; at: number; used: number } | null = null;

const active = (): boolean => !paused && storageOwner() != null;
const uniq = (keys: readonly string[]): string[] => [...new Set(keys)];
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const pause = (ms: number): Promise<void> => new Promise((r) => void io.later(r, ms));

const fromCopy = (c: SavedCopy, parked = false): Rec => ({
  state: c.state, rev: c.rev, dirty: new Set(c.dirty), replaces: [...c.replaces], known: c.rev > 0 && !c.dirty.length ? c.state : null, sent: new Map(),
  moved: false, tick: false, take: false, told: c.state.elapsed, lost: false, mine: remote.find((r) => r.key === c.state.key)?.here ?? true, parked,
});
const toCopy = (r: Rec): SavedCopy => ({ state: r.state, rev: r.rev, dirty: [...r.dirty], replaces: r.replaces });
const isWhole = (r: Rec): boolean => r.rev === 0 || resend.has(r.state.key);
/** The server is missing something of it that must not be lost */
const unsent = (r: Rec): boolean => isWhole(r) || r.dirty.size > 0 || r.replaces.length > 0;
const needs = (r: Rec): boolean => !refused.has(r.state.key) && (unsent(r) || r.moved || r.tick || r.take || force?.key === r.state.key);
const isOpen = (r: Rec | null): r is Rec => r != null && r === cur && host.open() === r.state.key;

// ---------------------------------------------------------------- the clock of a page that was in the background

const secsSince = (at: number): number => Math.max(0, (io.now() - at) / 1000);

/** The open quiz was hidden at `at`, its clock said `used` then */
function goneAt(at: number, used: number): void {
  if (!isOpen(cur) || hiddenAt) return;
  hiddenAt = { key: cur.state.key, at, used };
  if (gap) gap.active += Math.max(0, (at - gap.since) / 1000);
}

function shown(): void {
  if (!hiddenAt) return;
  const before = gap?.key === hiddenAt.key ? gap : null;
  gap = { key: hiddenAt.key, secs: (before?.secs ?? 0) + Math.max(0, host.used() - hiddenAt.used), since: io.now(), active: before?.active ?? 0 };
  hiddenAt = null;
}

/** Nobody else had written the open quiz when the server was asked (at `asked`): the time in the background counts as always */
function counted(asked: number): void {
  // (the quiz page looks at the clock a moment before the page knows that it is back)
  if (gap && asked >= gap.since - 1000) gap = null;
  if (hiddenAt && asked > hiddenAt.at) hiddenAt = { ...hiddenAt, at: asked, used: Math.max(hiddenAt.used, host.used() - secsSince(asked)) };
}

/** The seconds used of the open quiz, without the time that may not count */
function clockOf(se: SessionToSave): number {
  const out = (gap?.key === se.key ? gap.secs : 0) + (hiddenAt?.key === se.key ? Math.max(0, se.elapsedSeconds - hiddenAt.used) : 0);
  return Math.max(0, Math.floor(se.elapsedSeconds - out + 0.001));
}

/**
 * Another device went on meanwhile: its clock, and the moment that was spent here since the page came back (more than a moment, when
 * there was no connection: then both were in use at the same time, and the longer time counts). `mine`: the clock here without the
 * time in the background. Undefined: the page was not away
 */
function clockAfter(other: SavedState, mine: number): number | undefined {
  shown();
  if (gap?.key !== other.key) return undefined;
  const here = gap.active + secsSince(gap.since);
  gap = null;
  return Math.max(Math.floor(other.elapsed + (here < CLOCK_S ? here : 0)), mine);
}

/** The clock of the page starts from the stored one again */
function noGap(key: string): void {
  gap = null;
  hiddenAt = io.hidden() ? { key, at: io.now(), used: host.used() } : null;
}

// ---------------------------------------------------------------- the copies of this browser

/** Writes the stored copy. The window that shows the quiz signs it; anybody else leaves the signature as it is */
function writeSlot(r: Rec): void {
  const key = r.state.key;
  let win: string | undefined;
  if (host.open() === key) win = io.hidden() ? undefined : WIN;
  else {
    const there = readCopy();
    if (there?.state.key === key && there.win !== WIN) win = there.win;
  }
  const raw = writeCopy({ ...toCopy(r), ...(win ? { win } : {}) });
  // Not stored although the server has all of it: the older text would bring back older answers after a reload, so it goes
  if (raw == null && !unsent(r)) clearSaved(key);
  if (r === cur || !host.open()) {
    cur = r;
    // (not stored, the storage is full or blocked: as long as nobody else writes what is there, `cur` counts)
    curRaw = raw ?? rawCopy();
    slotKey = raw != null ? key : readCopy()?.state.key ?? null;
    if (win === WIN) follows = null;
  }
}

function save(r: Rec): void {
  if (!r.parked) {
    const c = rawCopy() === curRaw ? null : readCopy();
    // Another window has written since: something else, or this session (its copy has everything this window had written); only
    // a newer revision of the very same content may go over that
    const behind = c != null && !c.win && r.rev >= c.rev && sameContent(c.state, r.state);
    if (c && (c.state.key !== r.state.key || (isOpen(r) && c.win !== WIN && !behind))) return;
    writeSlot(r);
    return;
  }
  const x = readExtras();
  // The server has all of it now: nothing has to be kept for it any more
  writeExtras({ ...x, parked: x.parked.flatMap((c) => (c.state.key !== r.state.key ? [c] : unsent(r) ? [toCopy(r)] : [])) });
}

function park(c: SavedCopy): void {
  const x = readExtras();
  const { win: _w, ...copy } = c;
  writeExtras({ ...x, parked: [copy, ...x.parked.filter((p) => p.state.key !== c.state.key)] });
}

/** The stored copy; the record in memory as long as no other window has written the copy (also when it could not be stored) */
function slotRec(): Rec | null {
  if (cur && rawCopy() === curRaw) return cur;
  const c = readCopy();
  slotKey = c?.state.key ?? null;
  if (!c) return null;
  const r = fromCopy(c);
  if (!host.open()) {
    cur = r;
    curRaw = rawCopy();
  }
  return r;
}

function recFor(key: string): Rec | null {
  if (cur?.state.key === key && (host.open() === key || rawCopy() === curRaw)) return cur;
  const s = slotRec();
  if (s?.state.key === key) return s;
  const p = readExtras().parked.find((c) => c.state.key === key);
  return p ? fromCopy(p, true) : null;
}

/** The newest state of a session this browser holds */
export const savedState = (key: string): SavedState | null => recFor(key)?.state ?? null;
/** The server's revision that this browser knows of it */
export const savedRev = (key: string): number | undefined => recFor(key)?.rev;

/**
 * Forgets every local copy of a session that is over; what it still had to tell the server about others is kept. `here`: it was
 * finished or given up in this window (its other windows say so)
 */
function dropLocal(key: string, here = false): SavedState | null {
  closed.add(key);
  resend.delete(key);
  clearRemindNotes();
  const x = readExtras();
  const c = readCopy();
  const mine = c?.state.key === key ? c : null;
  const parked = x.parked.find((p) => p.state.key === key);
  const told = [...(mine?.replaces ?? []), ...(parked?.replaces ?? []), ...(cur?.state.key === key ? cur.replaces : [])];
  if (here || told.length || parked) {
    writeExtras({
      parked: x.parked.filter((p) => p.state.key !== key), gone: uniq([...x.gone, ...told]), ended: here ? uniq([key, ...x.ended]).slice(0, MAX_ENDED) : x.ended,
    });
  }
  if (mine) {
    clearSaved(key);
    slotKey = null;
  }
  if (cur?.state.key === key) {
    disarm();
    cur = null;
    curRaw = null;
  }
  if (remote.some((r) => r.key === key)) {
    remote = remote.filter((r) => r.key !== key);
    host.list(remote);
  }
  return mine?.state ?? parked?.state ?? null;
}

/** Sessions given up (or finished) in this browser that the server may still list */
function givenUp(): Set<string> {
  const x = readExtras();
  return new Set([...closed, ...x.gone, ...x.ended, ...x.parked.flatMap((p) => p.replaces), ...(readCopy()?.replaces ?? []), ...(cur?.replaces ?? [])]);
}

// ---------------------------------------------------------------- what the page tells

/** A new quiz starts: `replaces` were given up for it, `done` are finished (their result is on its way by itself) */
export function beginSaved(key: string, replaces: readonly string[], done: readonly string[] = []): void {
  if (storageOwner() == null) return;
  const old = replaces.flatMap((k) => recFor(k)?.replaces ?? []);
  for (const k of [...done, ...replaces]) dropLocal(k, true);
  const all = uniq([...replaces, ...old]).filter((k) => k !== key);
  // dropLocal has moved what the old copies still had to tell to `gone`; it goes with the new session instead
  const now = all.slice(0, MAX_REPLACES);
  const x = readExtras();
  writeExtras({ ...x, gone: uniq([...x.gone.filter((k) => !now.includes(k)), ...all.slice(MAX_REPLACES)]) });
  starting = { key, replaces: now };
}

/** The quiz page shows this stored session now. `snap`: as the page shows it; `take`: Continue was pressed */
export function openSaved(snap: SavedState, take = false): void {
  if (storageOwner() == null) return;
  const c = cur?.state.key === snap.key && rawCopy() === curRaw ? null : readCopy();
  const r = c?.state.key === snap.key ? fromCopy(c) : cur?.state.key === snap.key ? cur : fromCopy({ state: snap, rev: 0, dirty: [], replaces: [] });
  // What the question bank no longer has is missing in `snap`: that is not a change made here
  r.state = snap;
  r.moved = false;
  r.tick = false;
  r.take = take;
  cur = r;
  clearRemindNotes();
  noGap(snap.key);
  // Only looking (a reload, coming back) does not sign the copy: another window may be the one in use
  curRaw = rawCopy();
  follows = null;
  if (take || curRaw == null) writeSlot(r);
  else {
    const there = readCopy();
    if (there?.state.key === snap.key && there.win && there.win !== WIN) follows = there.win;
  }
  if (take) {
    took = { key: snap.key, at: io.now(), acted: false };
    io.cancel(lateTimer);
    lateTimer = io.later(() => {
      if (took && active() && host.open() === took.key && !io.hidden()) host.check();
    }, LATE_MS);
  }
  if (needs(r)) void flushSaved();
}

/** Continue on Exam & practice: puts that session (from the server, or one that had to make room) into this browser's place */
export function takeSaved(key: string): SavedState | null {
  if (givenUp().has(key)) return null;
  const c = slotRec();
  if (c?.state.key === key) return c.state;
  const x = readExtras();
  const p = x.parked.find((k) => k.state.key === key);
  const row = remote.find((r) => r.key === key);
  const next = p ? fromCopy(p) : row ? fromCopy({ state: row.state, rev: row.rev, dirty: [], replaces: [] }) : null;
  if (!next) return null;
  if (c && unsent(c) && !closed.has(c.state.key)) park(toCopy(c));
  if (p) {
    const y = readExtras();
    writeExtras({ ...y, parked: y.parked.filter((k) => k.state.key !== key) });
  }
  cur = next;
  writeSlot(next);
  return next.state;
}

/**
 * The open quiz was saved: writes it into this browser, notes what changed and sends that soon (at once: a new session, the time
 * is up). An idle window never overwrites what another window of this browser has done since.
 */
export function noteSaved(se: SessionToSave): void {
  if (storageOwner() == null) return;
  const next = { ...stateFrom(se), elapsed: clockOf(se) };
  if (closed.has(next.key)) return;
  let r = cur?.state.key === next.key ? cur : null;
  let fresh = false;
  if (!r) {
    const c = readCopy();
    if (c?.state.key === next.key) r = fromCopy(c);
    else {
      fresh = true;
      r = fromCopy({ state: next, rev: 0, dirty: dirtyIds(null, next), replaces: starting?.key === next.key ? starting.replaces : [] });
    }
    cur = r;
    curRaw = fresh ? null : rawCopy();
    starting = null;
    noGap(next.key);
  }
  const ids = fresh ? [] : dirtyIds(r.state, next);
  const moved = placeSig(r.state) !== placeSig(next);
  const timeUp = next.timeUp === true && r.state.timeUp !== true;
  const touched = fresh || ids.length > 0 || moved || timeUp;
  if (took && (ids.length > 0 || moved)) took.acted = true;
  r.state = next;
  for (const id of ids) r.dirty.add(id);
  if (moved) r.moved = true;
  if (timeUp) r.tick = true;
  // (the 30-minute notice was shown: written, and told with the next change; nobody may be at this page)
  if (!store(r, touched, ids) || !touched || !active()) return;
  if (fresh || timeUp) void flushSaved();
  else schedule();
}

/**
 * The regular check while the quiz is on screen: its clock is stored, and told once it has moved on for a while, so that another
 * device goes on from there. Only by the device that wrote last: one that is only looked at must not take the session over
 */
export function tickSaved(se: SessionToSave): void {
  const r = cur;
  if (!active() || !isOpen(r) || r.state.key !== se.key || io.hidden() || follows || rawCopy() !== curRaw) return;
  const elapsed = clockOf(se);
  if (elapsed <= r.state.elapsed) return;
  r.state = { ...r.state, elapsed };
  if (r.mine && elapsed - r.told >= (r.state.limit != null ? CLOCK_S : LOOSE_CLOCK_S)) r.tick = true;
  writeSlot(r);
}

function store(r: Rec, touched: boolean, ids: readonly string[]): boolean {
  const raw = rawCopy();
  if (raw !== curRaw) {
    const c = raw == null ? null : readCopy();
    if (c && c.state.key === r.state.key) {
      if (c.win !== WIN) {
        if (!touched) return false;
        absorb(r, c, ids);
      }
    } else if (c && unsent(fromCopy(c)) && !closed.has(c.state.key)) park(c);
  }
  writeSlot(r);
  return true;
}

/**
 * Another window of this browser wrote the same session since. Every change is written at once and nobody writes over a copy it
 * does not know, so that copy has everything this window did before: only the changes made just now (`ids`) are put on top.
 */
function absorb(r: Rec, c: SavedCopy, ids: readonly string[]): void {
  const mine = r.state;
  const s = overlay(c.state, mine, ids);
  r.rev = c.rev;
  r.state = { ...s, idx: placeIn(s, mine), ...(mine.lang ? { lang: mine.lang } : {}) };
  r.known = null;
  r.dirty = new Set([...c.dirty, ...ids]);
  r.replaces = uniq([...r.replaces, ...c.replaces]);
  if (isOpen(r)) r.state = host.merge(r.state) ?? r.state;
}

/** The quiz was left (it is no longer open): what waits goes out now, with the clock when it ran a while */
export function closeSaved(): void {
  disarm();
  io.cancel(lateTimer);
  took = null;
  gap = null;
  hiddenAt = null;
  if (!cur || storageOwner() == null) return;
  if (rawCopy() === curRaw) {
    cur.take = false;
    if (cur.mine && cur.state.elapsed - cur.told >= CLOCK_S) cur.tick = true;
    writeSlot(cur);
  }
  void flushSaved();
}

/** The page is hidden or going away: what waits goes out in a request that outlives the page */
export function hideSaved(): void {
  if (storageOwner() == null) return;
  const open = isOpen(cur);
  const r = open ? cur : slotRec();
  if (!r) return;
  goneAt(io.now(), host.used());
  // The window lets go of the stored copy: another one may take it over
  if (open && rawCopy() === curRaw) {
    const raw = writeCopy(toCopy(r));
    if (raw != null) curRaw = raw;
  }
  if (!active() || closed.has(r.state.key) || (!open && heldElsewhere())) return;
  if (open && r.mine && r.state.elapsed - r.told >= CLOCK_S) r.tick = true;
  if (!needs(r) || [...flights].some((f) => f.keepalive && f.key === r.state.key && f.mark === markOf(r))) return;
  disarm();
  void send(r, true);
}

/** Given up here (Discard, its questions are gone): gone from this browser at once, and the server is told until it knows */
export function noteDiscarded(key: string): void {
  if (storageOwner() == null) return;
  dropLocal(key, true);
  const x = readExtras();
  writeExtras({ ...x, gone: uniq([...x.gone, key]) });
  if (active()) void pump();
}

/** Submitted (or its result is kept and sent by itself): the server ends the session with the attempt */
export function noteFinished(key: string): void {
  if (storageOwner() == null) return;
  dropLocal(key, true);
}

/** Nobody is signed in any more: nothing goes out until `resumeSaved`; the copy of this browser is still written */
export function pauseSaved(): void {
  paused = true;
  forgetRequests();
}

/** A user signed in (or the sign-in was renewed) */
export function resumeSaved(): void {
  forgetRequests();
  paused = false;
  if (owner === storageOwner()) return;
  owner = storageOwner();
  cur = null;
  curRaw = null;
  slotKey = undefined;
  starting = null;
  remote = [];
  lastRows = [];
  gap = null;
  hiddenAt = null;
  closed.clear();
  resend.clear();
  refused.clear();
}

function forgetRequests(): void {
  gen += 1;
  disarm();
  flights.clear();
  running = null;
  stamp = null;
  unverified = false;
  due = false;
  force = null;
  io.cancel(lateTimer);
  took = null;
}

// ---------------------------------------------------------------- sending

function disarm(): void {
  io.cancel(timer);
  timer = undefined;
  firstAt = 0;
}

function schedule(): void {
  const now = io.now();
  if (!firstAt) firstAt = now;
  io.cancel(timer);
  timer = io.later(() => void flushSaved(), Math.max(0, Math.min(WAIT_MS, firstAt + MAX_WAIT_MS - now)));
}

/** Sends everything that waits, one request at a time; resolves when nothing is left or a try failed */
export function flushSaved(): Promise<void> {
  if (!active()) return Promise.resolve();
  disarm();
  due = true;
  if (running?.gen === gen) more = true;
  return pump();
}

function pump(): Promise<void> {
  if (running && running.gen === gen) return running.p;
  const mine = gen;
  const all = async (): Promise<void> => {
    try {
      do {
        more = false;
        await run(mine);
        // (asked for during a try that failed: a new session must not wait for the next change)
      } while (more && mine === gen);
    } catch {
      /* everything is kept for the next try */
    } finally {
      // Here, not a moment later: whatever is asked for from now on starts a new run
      if (running?.gen === mine) running = null;
    }
  };
  // (`run` waits for a microtask first, so `running` is set before anything happens)
  running = { gen: mine, p: all() };
  return running.p;
}

async function run(mine: number): Promise<void> {
  // The microtask lets `running` be set first: everything asked for meanwhile joins this run
  await null;
  const tries = new Map<string, number>();
  while (mine === gen && active()) {
    const r = nextRec(tries);
    if (!r) break;
    if (r.lost && isOpen(r)) {
      // Has the server got the request that was not answered? Else its answer to the next one looks like news of another device
      r.lost = false;
      if (await look().then(() => true, () => false)) continue;
    }
    const answer = await send(r, false);
    if (mine !== gen || answer === 'failed') return;
    // Only a request that must be repeated counts: an open quiz may go on changing for as long as it likes
    if (answer === 'again' || !isOpen(r)) tries.set(r.state.key, (tries.get(r.state.key) ?? 0) + 1);
  }
  for (const key of readExtras().gone) {
    if (mine !== gen || !active()) return;
    seq += 1;
    const a = await io.discard(key);
    seq += 1;
    if (mine !== gen) return;
    if (typeof a?.stamp === 'string') ownStamp(a.stamp);
    const x = readExtras();
    writeExtras({ ...x, gone: x.gone.filter((k) => k !== key) });
  }
}

function nextRec(tries: ReadonlyMap<string, number>): Rec | null {
  const may = (r: Rec): boolean => needs(r) && !closed.has(r.state.key) && (tries.get(r.state.key) ?? 0) < 4;
  // Nothing goes out from a page that is behind another window of this browser: what waits here is in that window's copy
  if (due && isOpen(cur) && rawCopy() !== curRaw && readCopy()?.state.key === cur.state.key) otherWindow();
  const open = host.open();
  // (what waits in a copy that this page only looks at is sent by the window that writes it)
  if (due && isOpen(cur) && may(cur) && !(follows && heldElsewhere())) return cur;
  const s = slotRec();
  if (s && s.state.key !== open && may(s) && !heldElsewhere()) return s;
  for (const p of readExtras().parked) {
    const r = fromCopy(p, true);
    if (p.state.key !== open && may(r)) return r;
  }
  return null;
}

/** The stored copy is signed by another window that still writes it: that window sends it */
function heldElsewhere(): boolean {
  const raw = rawCopy();
  const win = raw == null ? undefined : readCopy()?.win;
  if (raw == null || !win || win === WIN) return false;
  if (held?.raw !== raw) held = { raw, at: io.now() };
  return io.now() - held.at < HELD_MS;
}

/** What a request for this session would say, the clock aside */
function markOf(r: Rec): string {
  const sig = sigsOf(r.state);
  return JSON.stringify([isWhole(r), placeSig(r.state), r.replaces, [...r.dirty].map((id) => [id, sig(id)])]);
}

type Outcome = 'ok' | 'again' | 'failed' | 'gone';

async function send(r: Rec, keepalive: boolean): Promise<Outcome> {
  const s = r.state;
  const key = s.key;
  const whole = isWhole(r);
  const patch = whole ? null : patchOf(s, r.dirty, r.known, r.sent);
  if (patch) {
    const before = r.dirty.size;
    for (const id of [...r.dirty]) if (!Object.prototype.hasOwnProperty.call(patch.q, id)) r.dirty.delete(id);
    if (r.dirty.size !== before && !r.parked && rawCopy() === curRaw) save(r);
  }
  if (r === cur) due = false;
  if (!needs(r)) return 'ok';
  // The time ran out on this page, but another device may have gone on with time left. Changes are always taken in by the server,
  // so they go without this clock; it follows by itself, and that the server ignores when anybody wrote in between
  const held = patch != null && ranOut(s) && !(r.known && ranOut(r.known)) && Object.keys(patch.q).length > 0;
  if (patch && held) {
    delete patch.elapsed;
    delete patch.warned;
    delete patch.timeUp;
  }
  const clock = held ? r.told : s.elapsed;
  const sig = sigsOf(s);
  const f: Flight = {
    gen, at: io.now(), key, keepalive: keepalive || io.hidden(), state: s, whole, changed: whole || r.dirty.size > 0,
    sigs: new Map([...r.dirty].map((id) => [id, sig(id)])), replaces: r.replaces, take: r.take,
    asked: force?.key !== key ? null : force.timeUp ? 'timeUp' : 'submit', tick: r.tick, clock, held, mark: markOf(r),
  };
  if (f.asked) force = null;
  r.tick = false;
  const body: SavedBody = {
    key, kind: s.kind, startedAt: s.startedAt, ...countsOf({ ...s, elapsed: clock }), base: r.rev,
    ...(patch ? { patch } : { state: s }), ...(r.replaces.length ? { replaces: r.replaces } : {}),
  };
  seq += 1;
  flights.add(f);
  let a: SavedAnswer;
  let hang: Timer | undefined;
  try {
    a = await Promise.race([
      io.send(body, f.keepalive),
      new Promise<never>((_, no) => { hang = io.later(() => no(new Error('no answer')), HANG_MS); }),
    ]);
  } catch (e) {
    const status = (e as { status?: unknown } | null)?.status;
    if (f.gen === gen && (status === 400 || status === 413)) refused.add(key);
    r.lost = true;
    if (f.tick && r === cur) r.tick = true;
    if (r === cur && patch) {
      for (const [id, q] of Object.entries(patch.q)) {
        r.sent.set(id, { ...r.sent.get(id), ...q });
        r.dirty.add(id);
      }
    }
    return 'failed';
  } finally {
    io.cancel(hang);
    seq += 1;
    flights.delete(f);
  }
  return answered(f, a);
}

function ownStamp(s: string): void {
  stamp = s;
  unverified = true;
}

function answered(f: Flight, a: SavedAnswer): Outcome {
  if (f.gen !== gen || closed.has(f.key) || !isObj(a)) return 'gone';
  if (typeof a.stamp === 'string') ownStamp(a.stamp);
  if (a.ended === 'finished' || a.ended === 'discarded') {
    over(f.key, a.ended, a.recordId ?? null);
    return 'gone';
  }
  const r = recFor(f.key);
  if (!r) return 'gone';
  if (a.need === 'state') {
    resend.add(f.key);
    due = true;
    return 'again';
  }
  // An older server knows only the reminder part of the request: nothing is confirmed, and nothing is repeated until the next change
  if (a.ok !== true || typeof a.rev !== 'number') return 'failed';
  const other = a.state == null ? null : cleanState(a.state);
  // Another device wrote in between: a request without answers changed nothing then
  const applied = f.changed || !other;
  if (applied) {
    const sig = sigsOf(r.state);
    for (const [id, was] of f.sigs) {
      if (sig(id) === was) {
        r.dirty.delete(id);
        r.sent.delete(id);
      }
      // Changed again meanwhile: a later request may have reached the server before this one
      else r.dirty.add(id);
    }
    if (placeSig(r.state) === placeSig(f.state)) r.moved = false;
    r.replaces = r.replaces.filter((k) => !f.replaces.includes(k));
    if (f.take) r.take = false;
    r.told = Math.max(r.told, f.clock);
    r.mine = true;
  }
  if (f.whole) resend.delete(f.key);
  const open = isOpen(r);
  if (!other) {
    if (open) counted(f.at);
    if (f.whole || a.rev > r.rev) {
      r.rev = a.rev;
      r.known = f.held ? { ...f.state, elapsed: f.clock, warned: false, timeUp: false } : f.state;
    }
    // Nobody wrote in between: now the clock may be told
    if (f.held) {
      r.tick = true;
      if (open) due = true;
    }
  } else if (f.whole || a.rev > r.rev) {
    if (open && (f.asked === 'timeUp' || (ranOut(r.state) && !ranOut(other)))) {
      // The exam goes on elsewhere, and there it still has time: it is not submitted from here
      wentOn(r, withClock(overlay(other, r.state, r.dirty), other), a.rev, 'device', true);
      return 'gone';
    }
    if (applied || (open && f.asked)) mergeInto(r, other, a.rev);
    else if (!open) replaceWith(r, other, a.rev);
    else if (f.take && !r.moved && !r.dirty.size) {
      // Continue was pressed on an older copy: show the newest one, then tell the others again that it moved here
      replaceWith(r, other, a.rev);
      host.join(other, null);
      if (cur) cur.take = true;
      due = true;
      return 'again';
    } else if (r.moved || r.take || r.dirty.size) mergeInto(r, other, a.rev);
    else if (io.hidden()) {
      // Nobody looks at this page: the check when it is shown again finds the newer state
      stamp = null;
      return 'ok';
    } else {
      wentOn(r, other, a.rev, 'device');
      return 'gone';
    }
  }
  let out: Outcome = 'ok';
  if (!applied && isOpen(r) && (r.moved || r.take)) {
    // The person is active here: the session moves to this device
    due = true;
    out = 'again';
  }
  save(r);
  noteRow(r);
  if (!isOpen(r)) host.changed();
  return out;
}

/** The server's merged state with what changed here since on top; the question on screen stays. `own`: nobody else wrote it */
function mergeInto(r: Rec, other: SavedState, rev: number, own = false): void {
  const mine = r.state;
  const s = overlay(other, mine, r.dirty);
  // (not open: the server had the clock of this copy with the request, its answer has the one that counts)
  r.state = withClock(s, other);
  r.rev = rev;
  r.known = other;
  r.told = other.elapsed;
  if (!isOpen(r)) return;
  const clock = own ? undefined : clockAfter(other, ranOut(mine) ? 0 : mine.elapsed);
  r.state = { ...s, idx: placeIn(s, mine), ...(mine.lang ? { lang: mine.lang } : {}) };
  r.state = host.merge(r.state, clock) ?? r.state;
}

/** The session as another device left it on the server (nothing waits here) */
function replaceWith(r: Rec, other: SavedState, rev: number): void {
  r.state = other;
  r.rev = rev;
  r.known = other;
  r.dirty.clear();
  r.moved = false;
  r.tick = false;
  r.told = other.elapsed;
  r.mine = false;
  if (!r.parked) writeSlot(r);
}

/** This browser wrote last: the row of the server's list says the same until it is read again */
function noteRow(r: Rec): void {
  if (unsent(r)) return;
  const s = r.state;
  const row: SavedRow = { key: s.key, kind: s.kind, rev: r.rev, savedAt: Math.floor(io.now() / 1000), ...countsOf(s), here: true, ua: null, app: false, state: s };
  remote = [row, ...remote.filter((x) => x.key !== s.key)];
  host.list(remote);
}

// ---------------------------------------------------------------- learning

/** The person has just come back to this page (tab shown, window focused, page restored, signed in again) */
export function noteBack(): void {
  shown();
  backAt = io.now();
  backUntil = backAt + BACK_MS;
}
const comingBack = (): boolean => io.now() < backUntil;
/** The session of the open quiz was taken over here a moment ago */
const justTook = (key: string): boolean => took?.key === key && io.now() < took.at + TOOK_MS;

/**
 * The computer slept from about `at` on, and the browser did not say that the page was hidden: the same as coming back to it. `used`:
 * the clock of the open quiz before that (left out: as if it had counted all the time since)
 */
export function noteSlept(at: number, used = Math.max(0, host.used() - secsSince(at))): void {
  if (at > backAt) goneAt(at, used);
  noteBack();
}

/** Taken before the sign-in state is asked for; `checkSaved` tells with it whether this page wrote meanwhile */
export const savedMark = (): { seq: number; at: number } => ({ seq, at: io.now() });

/**
 * After every successful check of the sign-in state: `digest` = its `saved` (undefined: an older server). Reads the unfinished
 * sessions when another device changed them, then sends again what could not be sent. `cards`: the page shows them, so a digest
 * that came with this page's own writes is checked once.
 */
export async function checkSaved(digest: string | undefined, mark: { seq: number; at: number }, cards: boolean): Promise<void> {
  if (digest === undefined || !active()) return;
  const mine = gen;
  if (running?.gen === gen) await running.p;
  if (mine !== gen) return;
  try {
    if (stamp === null || (mark.seq === seq && digest !== stamp) || (unverified && cards)) await look();
  } catch {
    return; // the next check tries again
  }
  if (mine !== gen) return;
  if (mark.seq === seq && digest === stamp) counted(mark.at);
  if (mark.at >= backAt) backUntil = Math.min(backUntil, io.now() + BACK_REST_MS);
  if (took && mark.at >= took.at + LATE_MS) took = null;
  await flushSaved();
}

/** The start of the app: what is unfinished on the server, before the first drawing; never fails, never waits long */
export async function startSaved(): Promise<void> {
  if (active()) await Promise.race([look().catch(() => {}), pause(START_MS)]);
  backUntil = Math.min(backUntil, io.now() + BACK_REST_MS);
}

/** Submit: sends what waits and asks at the same time whether the session is still open; at most `ms` */
export async function settleSaved(ms: number, timeUp = false): Promise<void> {
  if (!active() || !isOpen(cur)) return;
  force = { key: cur.state.key, timeUp };
  await Promise.race([flushSaved(), pause(ms)]);
  force = null;
}

/**
 * The time is up: asks once whether the exam goes on (or has ended) elsewhere, at most `ms`; then the quiz is covered or replaced.
 * False: the server gave no answer
 */
export async function askSaved(ms: number): Promise<boolean> {
  if (!active() || !isOpen(cur)) return true;
  const ask = async (): Promise<boolean> => {
    // Asked again when a write of this page crossed the question: its answer may be older than what that write brings
    for (let i = 0; i < 3; i += 1) {
      if (running?.gen === gen) await running.p;
      if (!isOpen(cur)) return true;
      await look(true);
      if (stamp !== null) return true;
    }
    return false;
  };
  return Promise.race([ask().catch(() => false), pause(ms).then(() => false)]);
}

/**
 * Whether an exam whose time ran out here goes on elsewhere with time left; asks the server first, at most `ms` (null: no answer).
 * `rev`: the revision known here when the time ran out; only what another device has written since counts, never a request of this
 * one whose answer was lost. If it goes on, it is unfinished here again
 */
export async function goesOnElsewhere(key: string, ms: number, rev = -1): Promise<boolean | null> {
  if (!active()) return null;
  // (a server from before v3.8 has no such list: no other device could have gone on)
  const ask = look().then(() => true, (e: unknown) => [404, 405].includes(Number((e as { status?: unknown } | null)?.status)));
  const told = await Promise.race([ask, pause(ms).then(() => false)]);
  const hasTime = (s: SavedState | null | undefined): boolean => s != null && s.limit != null && !ranOut(s);
  const row = lastRows.find((r) => r.key === key);
  // (the copy of this browser has time left only when somebody went on with it: another window, or a device it was taken from)
  if (!hasTime(savedState(key)) && !(row && !row.here && row.rev > rev && hasTime(row.state))) return told ? false : null;
  // Its copy here may have made room for another quiz: the card comes back
  if (closed.delete(key)) {
    const x = readExtras();
    writeExtras({ ...x, ended: x.ended.filter((k) => k !== key) });
    const skip = givenUp();
    remote = lastRows.filter((r) => !skip.has(r.key));
    host.list(remote);
  }
  return true;
}

/** Sign-out: what waits goes out before the session ends (the next device has it then) */
export async function drainSaved(ms: number): Promise<void> {
  if (active()) await Promise.race([flushSaved(), pause(ms)]);
}

async function look(timeUp = false): Promise<void> {
  const mine = gen;
  const before = seq;
  const ask = (asks += 1);
  const at = io.now();
  // The revisions known before the question: only an answer below these means that the server has lost something
  const had = new Map([...readExtras().parked.map(toHad), ...[slotRec(), cur].flatMap((r) => (r ? [toHad(r)] : []))]);
  const l = await io.list(host.open() ?? host.covered() ?? slotRec()?.state.key ?? null);
  if (mine !== gen || !active() || !isObj(l) || !Array.isArray(l.sessions)) return;
  // A later question was answered first: this answer is older than what the page shows
  if (ask < answeredAsk) return;
  answeredAsk = ask;
  // A write crossed this answer: what it says about the session of this browser may be older
  const clear = before === seq && ![...flights].some((f) => io.now() - f.at < HANG_MS);
  stamp = clear && typeof l.stamp === 'string' ? l.stamp : null;
  unverified = false;
  reconcile(l, { clear, timeUp, at, had });
}
const toHad = (r: Pick<SavedCopy, 'state' | 'rev'>): [string, number] => [r.state.key, r.rev];

/** What is known about one answer of the list */
interface Asked {
  /** No write of this page crossed it */
  clear: boolean;
  /** Asked because the time is up on this page */
  timeUp: boolean;
  at: number;
  had: ReadonlyMap<string, number>;
}

/** The server has less than this browser knew when it was asked: an older backup was put back, it gets everything again */
function lostThere(r: Rec, row: SavedRow | undefined, q: Asked): boolean {
  if ((row?.rev ?? 0) < (q.had.get(r.state.key) ?? 0)) return true;
  // The answer is older than what this page has learned meanwhile (another window, a write): the next check asks again
  stamp = null;
  return false;
}

function rowsOf(list: readonly unknown[]): SavedRow[] {
  const nowS = Math.floor(io.now() / 1000);
  return list.flatMap((x) => {
    if (!isObj(x) || !isSessionKey(x.key) || typeof x.rev !== 'number') return [];
    const state = cleanState(x.state);
    if (!state || state.key !== x.key) return [];
    return [{
      key: state.key, kind: state.kind, rev: x.rev, savedAt: typeof x.savedAt === 'number' ? x.savedAt : nowS, ...countsOf(state),
      here: x.here === true, ua: typeof x.ua === 'string' ? x.ua : null, app: x.app === true, state,
    }];
  });
}

function reconcile(l: SavedList, q: Asked): void {
  const e = l.ended;
  if (e && isSessionKey(e.key) && (e.how === 'finished' || e.how === 'discarded') && !closed.has(e.key)) {
    over(e.key, e.how, typeof e.recordId === 'number' ? e.recordId : null);
  }
  const skip = givenUp();
  const rows = rowsOf(l.sessions);
  lastRows = rows;
  remote = rows.filter((r) => !skip.has(r.key));
  host.list(remote);
  const row = (key: string): SavedRow | undefined => rows.find((r) => r.key === key);
  const open = host.open();
  if (q.clear && isOpen(cur)) learnOpen(cur, row(cur.state.key), q);
  const s = slotRec();
  if (s && s.state.key !== open && !closed.has(s.state.key)) learnStored(s, row(s.state.key), q);
  for (const p of readExtras().parked) if (p.state.key !== open) learnStored(fromCopy(p, true), row(p.state.key), q);
  host.changed();
  void pump();
}

/** The open quiz against the server's row */
function learnOpen(r: Rec, row: SavedRow | undefined, q: Asked): void {
  if (!row || row.rev < r.rev) {
    if (r.rev > 0 && lostThere(r, row, q)) resend.add(r.state.key);
    if (unsent(r)) due = true;
    return;
  }
  if (row.rev === r.rev) {
    if (!r.dirty.size) r.known = row.state;
    r.mine = row.here;
    r.told = row.state.elapsed;
    counted(q.at);
    return;
  }
  const own = row.here && rawCopy() === curRaw;
  if (own) {
    // The answer to a request of this window never arrived. What still waits goes on from this revision
    counted(q.at);
    mergeInto(r, row.state, row.rev, true);
    r.mine = true;
    if (unsent(r)) due = true;
    else r.tick = false;
    save(r);
  } else if (q.timeUp) {
    // The other device is the one in use, its clock counts; what was not sent from here is added
    wentOn(r, withClock(overlay(row.state, r.state, r.dirty), row.state), row.rev, row.here ? 'window' : 'device', true);
  } else if (needs(r)) {
    // The answer to what waits brings the merged state. Should nothing be left to send (changed back), the next check reads again
    due = true;
    stamp = null;
  } else wentOn(r, row.state, row.rev, row.here ? 'window' : 'device');
}

/** A stored session that is not open against the server's row */
function learnStored(r: Rec, row: SavedRow | undefined, q: Asked): void {
  if (!row || row.rev < r.rev) {
    if (q.clear && r.rev > 0 && lostThere(r, row, q)) resend.add(r.state.key);
    return;
  }
  if (row.rev > r.rev) {
    const was = r.state;
    if (unsent(r)) {
      const dirty = r.rev === 0 ? new Set(dirtyIds(null, r.state)) : r.dirty;
      r.state = overlay(row.state, r.state, dirty);
      r.dirty = dirty;
      r.rev = row.rev;
      r.known = row.state;
      save(r);
    } else {
      replaceWith(r, row.state, row.rev);
      if (r.parked) save(r);
    }
    // An older request of this browser: the time used here since then stays used, and an exam that ran out does not start again
    if (row.here && was.limit != null && (was.elapsed > r.state.elapsed || ranOut(was))) {
      r.state = laterClock(r.state, was);
      save(r);
    }
  } else {
    r.told = row.state.elapsed;
    if (!r.known) r.known = row.state;
  }
  r.mine = row.here;
}

const laterClock = (s: SavedState, was: SavedState): SavedState =>
  ({ ...s, elapsed: Math.max(s.elapsed, was.elapsed), warned: s.warned === true || was.warned === true, timeUp: s.timeUp === true || was.timeUp === true });

/** The open quiz went on elsewhere (`s` = the newest state): the page follows when the person has just come back, else it is covered */
function wentOn(r: Rec, s: SavedState, rev: number, from: 'device' | 'window', timeUp = false): void {
  const key = r.state.key;
  const back = comingBack();
  if (from === 'device' && !timeUp && justTook(key)) {
    stayHere(r, s, rev);
    return;
  }
  if (from === 'device' && !back && !timeUp && !r.dirty.size && !r.mine && sameContent(r.state, s) && s.elapsed - r.told >= CLOCK_S) {
    // This page only looks at the session of the other device, and there only the clock moved: the person here reads on
    mergeInto(r, s, rev);
    save(r);
    return;
  }
  const dirty = [...r.dirty];
  if (!back) host.away({ kind: from === 'device' ? 'moved' : 'window', key, recordId: null });
  if (from === 'device') {
    replaceWith(r, s, rev);
    if (dirty.length) {
      for (const id of dirty) r.dirty.add(id);
      r.known = null;
      writeSlot(r);
    }
  }
  if (!back) return;
  const clock = from === 'device' ? clockAfter(s, 0) : undefined;
  host.join(clock == null ? s : { ...s, elapsed: clock }, from);
}

/** Continue was pressed here a moment ago, and the device it was taken from has sent its last changes only now: they are taken in, and the session stays here */
function stayHere(r: Rec, s: SavedState, rev: number): void {
  if (took?.acted || r.dirty.size) {
    mergeInto(r, s, rev);
    save(r);
  } else {
    replaceWith(r, s, rev);
    host.join(s, 'device');
  }
  if (cur) cur.take = true;
  due = true;
}

/** A session is over, elsewhere. `here`: in another window of this browser */
function over(key: string, how: SavedEnd, recordId: number | null, here = readExtras().ended.includes(key)): void {
  const shownHere = host.open() === key || host.covered() === key;
  const s = dropLocal(key);
  if (shownHere) host.away({ kind: how, key, recordId, ...(here ? { here } : {}) });
  else {
    if (s) host.dropped(s, how, recordId);
    host.changed();
  }
}

/** Another window of this browser wrote or removed the stored copy (a `storage` event) */
export function otherWindow(): void {
  if (!active()) return;
  const c = readCopy();
  const was = slotKey === undefined ? cur?.state.key ?? null : slotKey;
  slotKey = c?.state.key ?? null;
  const key = host.open();
  const mine = key ?? host.covered();
  if (mine && c?.state.key !== mine && (readExtras().gone.includes(mine) || c?.replaces.includes(mine))) {
    over(mine, 'discarded', null, true);
    return;
  }
  // The copy that was there has gone: it was finished or given up in that window, or another one took its place. The server says which
  const swapped = was !== slotKey;
  if (swapped) stamp = null;
  if (!key || cur?.state.key !== key) {
    const skip = givenUp();
    const left = remote.filter((r) => !skip.has(r.key) && (c != null || r.key !== was));
    if (left.length !== remote.length) {
      remote = left;
      host.list(remote);
    }
    if (swapped) host.check();
    host.changed();
    return;
  }
  if (!c || c.state.key !== key) {
    if (swapped) host.check();
    return;
  }
  if (c.win === WIN) {
    // Sent from another window for this one, or that window has learned something newer
    if (c.rev > cur.rev) {
      stamp = null;
      host.check();
    }
    return;
  }
  if ((!c.win || c.win === follows) && sameContent(c.state, cur.state)) {
    // Put away there, or only what the server has confirmed changed
    if (c.rev >= cur.rev) {
      cur.rev = c.rev;
      cur.dirty = new Set(c.dirty);
      cur.known = c.dirty.length ? null : c.state;
      curRaw = rawCopy();
    }
    return;
  }
  wentOn(cur, c.state, c.rev, 'window');
}
