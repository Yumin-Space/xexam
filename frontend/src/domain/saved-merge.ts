// v3.8: one unfinished exam / practice per account, on every device. Pure rules over the state that the browser stores
// (state/session-storage.ts, format v1) and the server keeps: which questions changed, the patch that says so, and how two
// copies of one session become one. Nothing read from outside is trusted. The server applies the same merge rules.
import type { AttemptKind } from '../types/api.ts';
import { isEmptyAnswer, isTimeUp, readTimedFields, remaining, writeTimedFields } from './exam-timer.ts';

/** One answer as stored: letters, or the index per hotspot item (null = open) */
export type RawAnswer = Array<string | number | null>;

/** The saved session as JSON (what localStorage and the server hold) */
export interface SavedState {
  v: 1;
  ids: string[];
  answers: Record<string, RawAnswer>;
  flags: string[];
  idx: number;
  elapsed: number;
  mode: string;
  /** v3.9: the sheets that were chosen, as sheetKey() of domain/choice.ts; before, or when nobody knows the choice, their names */
  sheets: string[];
  /** v3.9: the rest of that choice. Only in the browser that started the session: the server keeps the sheets, not this */
  pick?: { n: number; weak: boolean };
  kind: AttemptKind;
  checked: string[];
  key: string;
  startedAt: number;
  lang?: string;
  strikes?: Record<string, string[]>;
  limit?: number;
  warned?: boolean;
  timeUp?: boolean;
}

/** One question of a patch; only the members that are there are applied (`null` removes the answer / the strikes) */
export interface QuestionPatch {
  a?: RawAnswer | null;
  f?: boolean;
  c?: true;
  s?: string[] | null;
}

export interface SavedPatch {
  idx: number;
  /** Left out (with `warned` and `timeUp`): the clock of the session stays as it is */
  elapsed?: number;
  lang?: string;
  warned?: boolean;
  timeUp?: boolean;
  q: Record<string, QuestionPatch>;
}

const KEY_RE = /^[0-9a-f]{32}$/;
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const whole = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.trunc(x)) : 0);
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
/** An own member of a record whose keys come from outside */
const own = <T>(o: Record<string, T> | undefined, id: string): T | undefined =>
  (o && Object.prototype.hasOwnProperty.call(o, id) ? o[id] : undefined);

export const isSessionKey = (x: unknown): x is string => typeof x === 'string' && KEY_RE.test(x);

/** The latest start time a record can have (unix seconds, the year 2100: the same bound as the server) */
const LAST_START = 4_102_444_800;

/**
 * The start time of a stored session. One ahead of this clock is fine and stays as it is: the session may have been started on a
 * device whose clock runs ahead, and it must have the same start on every device (the server knows a repeated result by it).
 * Not usable: the time now.
 */
export const startOf = (x: unknown, nowS: number): number =>
  (typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= LAST_START ? x : nowS);

/** Reads a stored state (localStorage, the server): the known members only, null when it names no session or no question */
export function cleanState(raw: unknown): SavedState | null {
  if (!isObj(raw) || !isSessionKey(raw.key) || typeof raw.startedAt !== 'number' || !Number.isInteger(raw.startedAt)) return null;
  const ids = strings(raw.ids);
  if (!ids.length) return null;
  const answers: Record<string, RawAnswer> = {};
  for (const [id, a] of Object.entries(isObj(raw.answers) ? raw.answers : {})) if (Array.isArray(a)) answers[id] = a as RawAnswer;
  const strikes: Record<string, string[]> = {};
  for (const [id, s] of Object.entries(isObj(raw.strikes) ? raw.strikes : {})) if (Array.isArray(s) && s.length) strikes[id] = strings(s);
  const kind: AttemptKind = raw.kind === 'practice' ? 'practice' : 'exam';
  const pick = isObj(raw.pick) && whole(raw.pick.n) > 0 ? { n: whole(raw.pick.n), weak: raw.pick.weak === true } : null;
  return {
    v: 1, ids, answers, flags: strings(raw.flags), idx: whole(raw.idx), elapsed: whole(raw.elapsed),
    mode: typeof raw.mode === 'string' ? raw.mode : 'all', sheets: strings(raw.sheets), kind, checked: strings(raw.checked),
    key: raw.key, startedAt: raw.startedAt,
    ...(pick ? { pick } : {}),
    ...(typeof raw.lang === 'string' ? { lang: raw.lang } : {}),
    ...(Object.keys(strikes).length ? { strikes } : {}),
    ...(kind === 'exam' ? writeTimedFields(readTimedFields(raw)) : {}),
  };
}

/** The time of a timed exam ran out, by its mark or by its clock */
export const ranOut = (s: SavedState): boolean => s.limit != null && (s.timeUp === true || isTimeUp(s.limit, s.elapsed));

/** `s` with the clock of `of` */
export const withClock = (s: SavedState, of: SavedState): SavedState =>
  ({ ...s, elapsed: of.elapsed, ...(of.limit != null ? { warned: of.warned === true, timeUp: of.timeUp === true } : {}) });

/** The numbers the server keeps beside the state (cards of older versions, reminders) */
export function countsOf(s: SavedState): { answered: number; total: number; timeLeft: number | null } {
  return {
    answered: s.ids.filter((id) => !isEmptyAnswer(own(s.answers, id))).length,
    total: s.ids.length,
    timeLeft: s.kind === 'exam' && s.limit != null ? remaining(s.limit, s.elapsed) : null,
  };
}

const answerSig = (a: unknown): string => (isEmptyAnswer(a) ? '-' : JSON.stringify(a));

function sig(s: SavedState, id: string, flags: ReadonlySet<string>, checked: ReadonlySet<string>): string {
  const st = own(s.strikes, id);
  return `${flags.has(id) ? 'f' : ''}${checked.has(id) ? 'c' : ''}|${answerSig(own(s.answers, id))}|${st?.length ? st.join(',') : ''}`;
}

/** Everything the person did on one question, as one comparable text */
export function questionSig(s: SavedState, id: string): string {
  return sig(s, id, new Set(s.flags), new Set(s.checked));
}

/** The signature function of a whole state (many questions: the sets are built once) */
export function sigsOf(s: SavedState): (id: string) => string {
  const flags = new Set(s.flags);
  const checked = new Set(s.checked);
  return (id) => sig(s, id, flags, checked);
}

/** Every question id something is noted about */
const touched = (s: SavedState): string[] => [...Object.keys(s.answers), ...s.flags, ...s.checked, ...Object.keys(s.strikes ?? {})];

/** The questions of `next` that differ from `prev` (no `prev`: everything that is noted), in no special order */
export function dirtyIds(prev: SavedState | null, next: SavedState): string[] {
  const inNext = new Set(next.ids);
  const ids = new Set([...(prev ? touched(prev) : []), ...touched(next)].filter((id) => inNext.has(id)));
  if (!prev) return [...ids];
  const a = sigsOf(prev);
  const b = sigsOf(next);
  return [...ids].filter((id) => a(id) !== b(id));
}

/**
 * The question `from` is at, as a position in `to`: two copies of one session can differ in their questions (one of them was
 * deleted meanwhile, and a page leaves those out). A question that `to` does not have: the same number, inside its bounds.
 */
export function placeIn(to: SavedState, from: SavedState): number {
  if (to.ids.length !== from.ids.length) {
    const at = to.ids.indexOf(from.ids[from.idx] ?? '');
    if (at >= 0) return at;
  }
  return Math.min(from.idx, to.ids.length - 1);
}

/** Where the person is: the question on screen and the language. Never the clock or its flags: those change without anybody there */
export const placeSig = (s: SavedState): string => `${s.idx}|${s.lang ?? ''}`;

/**
 * The patch for the changed questions. `known` = what the server is known to have: then only the members that differ are sent,
 * so a mark set here never takes back an answer given elsewhere. Checking a question always carries its answer. `sent` = what
 * earlier requests without an answer said (the server may have it by now): those members are said again even when they are back
 * to what is known.
 */
export function patchOf(
  session: SavedState, dirty: Iterable<string>, known: SavedState | null = null, sent?: ReadonlyMap<string, QuestionPatch>,
): SavedPatch {
  const flags = new Set(session.flags);
  const checked = new Set(session.checked);
  const kFlags = new Set(known?.flags);
  const kChecked = new Set(known?.checked);
  const inIds = new Set(session.ids);
  const q: Record<string, QuestionPatch> = {};
  for (const id of dirty) {
    if (!inIds.has(id)) continue;
    const a = own(session.answers, id);
    const s = own(session.strikes, id);
    const newCheck = checked.has(id) && !(known && kChecked.has(id));
    const p: QuestionPatch = {};
    const before = sent?.get(id) ?? {};
    if (!known || newCheck || 'a' in before || answerSig(a) !== answerSig(own(known.answers, id))) p.a = isEmptyAnswer(a) ? null : (a as RawAnswer);
    if (!known || 'f' in before || flags.has(id) !== kFlags.has(id)) p.f = flags.has(id);
    if (newCheck) p.c = true;
    if (!known || 's' in before || (s ?? []).join(',') !== (own(known.strikes, id) ?? []).join(',')) p.s = s?.length ? s : null;
    // Changed and changed back: the server has it like this already
    if (Object.keys(p).length) q[id] = p;
  }
  return {
    idx: known ? placeIn(known, session) : session.idx, elapsed: session.elapsed,
    ...(session.lang ? { lang: session.lang } : {}),
    ...(session.limit != null ? { warned: session.warned === true, timeUp: session.timeUp === true } : {}),
    q,
  };
}

/**
 * Two copies of one session become one: the server's `remote`, with the questions changed here (`dirty`) as they are in
 * `local`. A question that is already checked in `remote` keeps its answer there (a check is never undone), only its mark can
 * change. Questions, kind, limit and start never change. Something changed here: this device also decides the place and the
 * language. The clock is the longer one, but an exam that still has time in `remote` never runs out because of `local` (that
 * device was not the one in use): then the clock is the one of `remote`.
 */
export function overlay(remote: SavedState, local: SavedState, dirty: Iterable<string>): SavedState {
  const ids = [...dirty];
  const inIds = new Set(remote.ids);
  const answers = { ...remote.answers };
  const strikes: Record<string, string[]> = { ...remote.strikes };
  const flags = new Set(remote.flags);
  const checked = new Set(remote.checked);
  const lFlags = new Set(local.flags);
  const lChecked = new Set(local.checked);
  for (const id of ids) {
    if (!inIds.has(id)) continue;
    if (lFlags.has(id)) flags.add(id);
    else flags.delete(id);
    if (checked.has(id)) continue;
    const a = own(local.answers, id);
    if (isEmptyAnswer(a)) delete answers[id];
    else answers[id] = a as RawAnswer;
    const s = own(local.strikes, id);
    if (lChecked.has(id)) checked.add(id);
    if (s?.length && !lChecked.has(id)) strikes[id] = s;
    else delete strikes[id];
  }
  const mine = ids.length > 0;
  const lang = mine ? local.lang ?? remote.lang : remote.lang;
  const { strikes: _s, lang: _l, ...rest } = remote;
  const out: SavedState = {
    ...rest, answers, flags: [...flags], checked: [...checked],
    idx: mine ? placeIn(remote, local) : remote.idx,
    elapsed: Math.max(remote.elapsed, local.elapsed),
    ...(remote.pick ?? local.pick ? { pick: remote.pick ?? local.pick } : {}),
    ...(lang ? { lang } : {}),
    ...(Object.keys(strikes).length ? { strikes } : {}),
    ...(remote.limit != null ? { warned: remote.warned === true || local.warned === true, timeUp: remote.timeUp === true || local.timeUp === true } : {}),
  };
  return ranOut(out) && !ranOut(remote) ? withClock(out, remote) : out;
}

/** The same answers, marks, checks and strikes, and the same question on screen (the clock and the language aside) */
export const sameContent = (a: SavedState, b: SavedState): boolean => placeIn(a, b) === a.idx && dirtyIds(a, b).length === 0;
