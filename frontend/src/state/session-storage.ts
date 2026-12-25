// The saved (in-progress) exam or practice in localStorage. Nothing read back is trusted: bad data is only dropped or corrected, never throws.
// Each user has their own saved exam (the key carries the user id, see storage-keys.ts); with nobody signed in nothing is
// read or written.
// v3.8: the account's unfinished session lives on the server, this copy is where every change is written first. Beside the
// state it holds what state/saved-sync.ts needs to bring the two together (`SavedCopy`); older versions ignore those members.
import type { AttemptKind, Bank, Mode, Question } from '../types/api.ts';
import { kindOf } from '../domain/attempt.ts';
import { isSheetKey, recordSheets, type Choice } from '../domain/choice.ts';
import { readTimedFields, writeTimedFields, UNTIMED, type TimedFields } from '../domain/exam-timer.ts';
import { stateOf, type Answer } from '../domain/grading.ts';
import type { Lang } from '../domain/language.ts';
import { cleanState, isSessionKey, startOf, type RawAnswer, type SavedState } from '../domain/saved-merge.ts';
import { cleanAnswer } from '../domain/session-renew.ts';
import { readStrikes, writeStrikes, type Strikes } from '../domain/strike.ts';
import { paths, sessionKey, storageOwner, syncKey } from './storage-keys.ts';

/** The key of the signed-in user's saved exam (null when nobody is signed in) */
function key(): string | null {
  const id = storageOwner();
  return id == null ? null : sessionKey(id);
}

export interface SavedSession {
  qs: Question[];
  answers: Record<string, Answer>;
  answered: number;
  flags: Set<string>;
  idx: number;
  elapsed: number;
  mode: Mode;
  sheets: string[];
  /** v3.9: what was chosen for it; null = not known (an older save; earlier questions again that were begun on another device) */
  choice: Choice | null;
  /** How many of the saved questions are no longer in the question bank */
  dropped: number;
  /** v0.6.5: exam or practice (a save from before v0.6.5 is an exam) */
  kind: AttemptKind;
  /** Practice: the questions already checked (only those that still have an answer); always empty for an exam */
  checked: Set<string>;
  /** v0.9: the session key (32 lower-case hex) and start time (unix seconds); a save without a valid key gets a new one */
  key: string;
  startedAt: number;
  /** v1.1 (TL-6): the time limit of a timed exam and its flags (an untimed exam, a practice and a bad save read back as untimed) */
  timed: TimedFields;
  /** v2.6: the wanted question language of the session; null = none saved (a save from before v2.6): the caller uses the default */
  lang: Lang | null;
  /** v3.4: the crossed-out options per question (empty = none; a save from before v3.4 has none) */
  strikes: Strikes;
}

export interface SessionToSave {
  qs: Question[];
  answers: Record<string, Answer>;
  flags: Set<string>;
  idx: number;
  elapsedSeconds: number;
  mode: Mode;
  sheets: string[];
  /** v3.9 */
  choice?: Choice | null;
  kind: AttemptKind;
  checked: Set<string>;
  key: string;
  startedAt: number;
  /** Absent = untimed */
  timed?: TimedFields;
  /** v2.6: the session's wanted question language */
  lang?: Lang;
  /** v3.4: the crossed-out options per question */
  strikes?: Strikes;
}

const MODES: readonly string[] = ['all', 'weak', 'retry'];
const LANGS: readonly string[] = ['ja', 'zh', 'en'];

/** A new session key: 16 random bytes as 32 lower-case hex characters (v0.9: ties a session to its AI chat and its record) */
export function newSessionKey(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** The JSON form of a session (format v1). Older versions ignore the keys that were added since */
export function stateFrom(se: SessionToSave): SavedState {
  const st = writeStrikes(se.strikes ?? {}, se.checked);
  const answers: Record<string, RawAnswer> = {};
  for (const [id, a] of Object.entries(se.answers)) if (Array.isArray(a)) answers[id] = a;
  return {
    v: 1, ids: se.qs.map((q) => q.id), answers, flags: [...se.flags],
    idx: se.idx, elapsed: Math.floor(se.elapsedSeconds), mode: se.mode, sheets: se.choice ? [...se.choice.sheets] : se.sheets,
    ...(se.choice ? { pick: { n: se.choice.n, weak: se.choice.weak } } : {}),
    // v0.6.5 (a missing kind reads back as an exam)
    kind: se.kind, checked: se.kind === 'practice' ? [...se.checked] : [],
    // v0.9
    key: se.key, startedAt: se.startedAt,
    // v2.6
    ...(se.lang ? { lang: se.lang } : {}),
    // v3.4: crossed-out options, left out when there are none
    ...(st ? { strikes: st } : {}),
    // v1.1: limit / warned / timeUp of a timed exam, nothing otherwise
    ...(se.kind === 'exam' ? writeTimedFields(se.timed ?? UNTIMED) : {}),
  };
}

function put(k: string, value: unknown): string | null {
  const raw = JSON.stringify(value);
  try {
    localStorage.setItem(k, raw);
    return raw;
  } catch {
    /* If it cannot be saved, so be it */
    return null;
  }
}

/** v3.8: what this browser holds of an unfinished session (still format v1, three more members and `win`) */
export interface SavedCopy {
  state: SavedState;
  /** The server revision it is based on (0 = the server has never seen it: a new session, a save from before v3.8) */
  rev: number;
  /** The questions changed since the server last confirmed */
  dirty: string[];
  /** Sessions given up for this one that the server has not been told about */
  replaces: string[];
  /** The browser window that shows this session on the quiz page now (none when it was left or hidden) */
  win?: string;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const keysIn = (x: unknown): string[] => (Array.isArray(x) ? x.filter(isSessionKey) : []);

function copyOf(d: unknown): SavedCopy | null {
  const state = cleanState(d);
  if (!state || !isObj(d)) return null;
  const rev = typeof d.rev === 'number' && Number.isInteger(d.rev) && d.rev > 0 ? d.rev : 0;
  const inIds = new Set(state.ids);
  const dirty = Array.isArray(d.dirty) ? d.dirty.filter((x): x is string => typeof x === 'string' && inIds.has(x)) : [];
  return { state, rev, dirty, replaces: keysIn(d.replaces), ...(typeof d.win === 'string' && d.win ? { win: d.win } : {}) };
}

const flat = (c: SavedCopy): Record<string, unknown> =>
  ({ ...c.state, rev: c.rev, dirty: c.dirty, replaces: c.replaces, ...(c.win ? { win: c.win } : {}) });

/** The raw text of the saved session (null when there is none): tells whether another window has written it since */
export function rawCopy(): string | null {
  const k = key();
  if (!k) return null;
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}

/**
 * The key and the start of a saved session. Without a valid key (a save from before v0.9, or a damaged one) both are new. A valid
 * key always stays, whatever the clock says: under a second key the server would keep the same session twice.
 */
function nameOf(d: Record<string, unknown>): { key: string; startedAt: number } {
  const nowS = Math.floor(Date.now() / 1000);
  return isSessionKey(d.key) ? { key: d.key, startedAt: startOf(d.startedAt, nowS) } : { key: newSessionKey(), startedAt: nowS };
}

/**
 * The saved session with its bookkeeping, whatever the question bank holds. A save without a valid key (before v0.9, damaged)
 * gets its key here and keeps it, so the same session is never sent under two names.
 */
export function readCopy(): SavedCopy | null {
  const k = key();
  const raw = rawCopy();
  if (!k || raw == null) return null;
  let d: unknown;
  try {
    d = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(d) || !Array.isArray(d.ids)) return null;
  const name = nameOf(d);
  if (name.key !== d.key || name.startedAt !== d.startedAt) {
    d = { ...d, ...name };
    if (!cleanState(d) || put(k, d) == null) return null;
  }
  return copyOf(d);
}

/** Writes the saved session; returns the raw text that is stored now (null when it could not be stored) */
export function writeCopy(c: SavedCopy): string | null {
  const k = key();
  return k ? put(k, flat(c)) : null;
}

/** v3.8: what else waits for the server */
export interface SyncExtras {
  /** Copies of other sessions that had to leave the one place above before the server had all of their answers */
  parked: SavedCopy[];
  /** Sessions given up here that the server has not been told about */
  gone: string[];
  /** The last sessions that were finished or given up in this browser, newest first: its other windows then do not say "on another device" */
  ended: string[];
}

/** What could not be written (storage full or blocked) is kept while the page is open */
const unwritten = new Map<number, SyncExtras>();

export function readExtras(): SyncExtras {
  const id = storageOwner();
  const held = id == null ? undefined : unwritten.get(id);
  if (held) return held;
  let d: unknown = null;
  try {
    d = id == null ? null : JSON.parse(localStorage.getItem(syncKey(id)) ?? 'null');
  } catch {
    /* damaged or blocked: nothing waits */
  }
  if (!isObj(d)) return { parked: [], gone: [], ended: [] };
  return {
    parked: Array.isArray(d.parked) ? d.parked.map(copyOf).filter((c): c is SavedCopy => !!c) : [], gone: keysIn(d.gone), ended: keysIn(d.ended),
  };
}

export function writeExtras(x: SyncExtras): void {
  const id = storageOwner();
  if (id == null) return;
  try {
    if (x.parked.length || x.gone.length || x.ended.length) {
      localStorage.setItem(syncKey(id), JSON.stringify({ parked: x.parked.map(flat), gone: x.gone, ended: x.ended }));
    } else localStorage.removeItem(syncKey(id));
    unwritten.delete(id);
  } catch {
    unwritten.set(id, x);
  }
}

/**
 * Removes the saved exam / practice. With `onlyKey` (v3.5: a finished session) only when the save is that session's: another
 * quiz saved meanwhile stays. A save without a valid key (old or damaged) is removed in both cases.
 */
export function clearSaved(onlyKey?: string): void {
  const k = key();
  if (!k) return;
  if (onlyKey !== undefined) {
    const stored = storedSessionKey();
    if (stored != null && stored !== onlyKey) return;
  }
  try {
    localStorage.removeItem(k);
  } catch {
    /* ignore */
  }
}

/**
 * v3.1: the raw session key of the saved exam / practice (32 lower-case hex), or null when nothing valid is saved. It does not
 * look at the question bank, so it still answers when `loadSaved` returns null because every saved question is gone.
 */
export function storedSessionKey(): string | null {
  const k = key();
  if (!k) return null;
  try {
    const d: unknown = JSON.parse(localStorage.getItem(k) ?? 'null');
    return isObj(d) && isSessionKey(d.key) ? d.key : null;
  } catch {
    return null;
  }
}

/**
 * Before v0.6 there was one user and one saved exam (`xexam.session.v1`). The upgrade gives the old data to the default
 * administrator, so the old saved exam goes to the first administrator who signs in on this browser (unless they already
 * have one); it is never shown to a plain user.
 */
export function adoptLegacySession(userId: number, isAdmin: boolean): void {
  try {
    const old = localStorage.getItem(paths.legacySession);
    if (old == null || !isAdmin) return;
    if (localStorage.getItem(sessionKey(userId)) == null) localStorage.setItem(sessionKey(userId), old);
    localStorage.removeItem(paths.legacySession);
  } catch {
    /* ignore */
  }
}

/** The saved exam / practice of this browser, matched against the current question bank (see `readState`) */
export function loadSaved(bank: Bank | null): SavedSession | null {
  const k = key();
  if (!bank || !k) return null;
  try {
    return readState(JSON.parse(localStorage.getItem(k) ?? 'null'), bank);
  } catch {
    return null;
  }
}

/** The choice of a saved session. The server does not keep how many were wanted: then as many as it has, except for earlier questions again */
function choiceIn(d: Record<string, unknown>, keys: string[], mode: Mode, asked: number): Choice | null {
  if (!keys.length) return null;
  const p = isObj(d.pick) && typeof d.pick.n === 'number' && d.pick.n >= 1 ? d.pick : null;
  if (p) return { sheets: keys, n: Math.trunc(p.n as number), weak: p.weak === true };
  return mode === 'retry' ? null : { sheets: keys, n: asked, weak: mode === 'weak' };
}

/** The questions of a bank by id (kept while the same list is in memory: several unfinished sessions are read per drawing) */
const byIdOf = new WeakMap<readonly Question[], Map<string, Question>>();

/**
 * Match a saved state (this browser's, or v3.8 one from the server) against the current question bank. Parts that do not match
 * are dropped; if nothing matches at all, return null.
 */
export function readState(d: unknown, bank: Bank | null): SavedSession | null {
  if (!bank || !isObj(d) || !Array.isArray(d.ids)) return null;
  let byId = byIdOf.get(bank.questions);
  if (!byId) {
    byId = new Map(bank.questions.map((q) => [q.id, q] as const));
    byIdOf.set(bank.questions, byId);
  }
  const all = byId;
  const qs = (d.ids as unknown[]).map((id) => (typeof id === 'string' ? all.get(id) : undefined)).filter((q): q is Question => !!q);
  if (!qs.length) return null;

  const rawAnswers = isObj(d.answers) ? d.answers : {};
  const answers: Record<string, Answer> = {};
  for (const q of qs) {
    const a = cleanAnswer(q, rawAnswers[q.id]);
    if (a !== undefined) answers[q.id] = a;
  }

  const keep = new Set(qs.map((q) => q.id));
  const answered = qs.filter((q) => stateOf(q, answers[q.id]) === 2).length;
  const flagsRaw = Array.isArray(d.flags) ? d.flags : [];
  const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? Math.trunc(x) : 0);
  const kind = kindOf(d);
  // A checked question must still be there and still have an answer (its feedback is drawn from it); otherwise it is open again
  const checkedRaw = kind === 'practice' && Array.isArray(d.checked) ? d.checked : [];
  const checked = new Set(checkedRaw.filter((id): id is string => {
    const cq = typeof id === 'string' && keep.has(id) ? all.get(id) : undefined;
    return !!cq && stateOf(cq, answers[cq.id]) > 0;
  }));

  const mode = typeof d.mode === 'string' && MODES.includes(d.mode) ? (d.mode as Mode) : 'all';
  const sheets = Array.isArray(d.sheets) ? d.sheets.filter((s): s is string => typeof s === 'string') : [];
  const chosen = sheets.filter(isSheetKey);
  const choice = choiceIn(d, chosen, mode, (d.ids as unknown[]).length);

  return {
    ...nameOf(d),
    qs, answers, answered,
    flags: new Set(flagsRaw.filter((id): id is string => typeof id === 'string' && keep.has(id))),
    // (by question: skipped ones before it do not move the place)
    idx: Math.min((d.ids as unknown[]).slice(0, Math.max(0, num(d.idx))).filter((id) => typeof id === 'string' && all.has(id)).length, qs.length - 1),
    elapsed: Math.max(0, num(d.elapsed)),
    mode,
    sheets: chosen.length ? recordSheets(mode, qs, choice) : sheets,
    choice,
    dropped: (d.ids as unknown[]).length - qs.length,
    kind,
    checked,
    timed: kind === 'exam' ? readTimedFields(d) : { ...UNTIMED },
    lang: typeof d.lang === 'string' && LANGS.includes(d.lang) ? (d.lang as Lang) : null,
    strikes: readStrikes(d.strikes, qs, answers, checked),
  };
}
