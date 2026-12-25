// What the signed-in user may do with AI (v0.8): the answer of GET /api/ai/status, kept here for the menu, the header
// badge and the AI Chat page. No DOM (it runs under `node --test`). Round 2: `enabled` is false also while ai-service has not
// reached the main service for 60 s, and `suspended` says that an administrator suspended the user's AI+ function.
//   · 'loading' after sign-in and on a reload, until the first answer (so AI Chat never flashes "Not allowed");
//   · 'unavailable' when the AI service cannot be reached (Nginx's 502, a 503, no JSON, offline), silently: the menu
//     then has no AI Chat and nothing else changes; also while a new password must be chosen (it is not asked then);
//     A 'ready' status survives one read that fails for a moment (a phone waking up, a proxy's 502); see refreshAiStatus;
//   · 'ready' with the answer.
// It is read after signing in, again at most every 60 s when the session is checked (on page changes, a tab coming back),
// and at once after an administrator changes AI settings or someone's AI+.
// v1.0 per-user AI request caps: `status.calls` is the server's view; `callBlock()` is what the controls follow. It is set from
// `status.calls.blocked` and from any refusal with code `ai.callLimit` (noteCallBlock), and clears by itself at `retryAt`.
import { fetchAiStatus } from '../api/ai.ts';
import { ApiError, isTransient } from '../api/client.ts';
import type { AiCallBlock, AiCalls, AiCallCounts, AiStatusJson, GenJob, GenPhase, GenSource, GenState, GenStatus, ImportFileType } from '../types/api.ts';
import { readFeatures, sameFeatures } from '../domain/ai-features.ts';

export type AiStatus =
  | { state: 'loading' }
  | { state: 'unavailable' }
  | ({ state: 'ready' } & AiStatusJson);

/** A ready status is read again after this long (when the session is checked) */
export const AI_STATUS_MAX_AGE_MS = 60_000;
/** ... and an 'unavailable' one already after this long */
export const AI_DOWN_MAX_AGE_MS = 10_000;
/** A read that failed for a moment is repeated after this long; only when it fails again AI counts as 'unavailable' */
export const AI_RETRY_MS = 5_000;
/** While 'unavailable' the status is read again by itself: after 30 s, then each time after twice as long, up to 5 minutes */
const DOWN_RETRY_MS = 30_000;
const DOWN_RETRY_MAX_MS = 300_000;

let status: AiStatus = { state: 'loading' };
let readAt = 0;
/** Changes when the person at the page may change (sign-out): an answer for the previous user is dropped */
let generation = 0;
let inflight: Promise<boolean> | null = null;

export const aiStatus = (): AiStatus => status;

/** When the reads began to fail (ms); null = the last one worked */
let missedAt: number | null = null;
/** How often it was read again by itself since AI is 'unavailable' */
let downRounds = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
/** Reads the status and draws the page again (installAiRecheck) */
let recheck: (() => void) | null = null;

function clearRetry(): void {
  if (retryTimer != null) clearTimeout(retryTimer);
  retryTimer = null;
}

/** One timer at most, counted from the newest failed read: an older one could fire right after another read, when refreshAiStatus
 *  asks nothing, and nobody would try again */
function armRetry(ms: number): void {
  if (!recheck) return;
  clearRetry();
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (status.state === 'unavailable') downRounds += 1;
    recheck?.();
  }, ms);
  (retryTimer as { unref?: () => void }).unref?.();
}

/** The reads worked again, or they are about another person: nothing is waiting any more */
function forgetMisses(): void {
  missedAt = null;
  downRounds = 0;
  clearRetry();
}

/** Called once by main.ts: `read` reads the status (`refreshAi` of state/actions.ts) some time after a failed read */
export function installAiRecheck(read: () => void): void {
  recheck = read;
}

/** The last read of the status failed */
export const aiStatusMissed = (): boolean => missedAt !== null;

const statusListeners = new Set<() => void>();

/** v1.1: registers a function called whenever the kept status is replaced (a read, a job answer, a sign-out); returns the remover */
export function onAiStatusChange(fn: () => void): () => void {
  statusListeners.add(fn);
  return () => {
    statusListeners.delete(fn);
  };
}

function statusChanged(): void {
  for (const fn of [...statusListeners]) fn();
}

/** Signing out (or another user): back to 'loading' for the next user */
export function resetAiStatus(): void {
  status = { state: 'loading' };
  readAt = 0;
  generation += 1;
  inflight = null;
  forgetMisses();
  lastNoteAt = 0;
  lastRecheckAt = -Infinity;
  setBlock(null);
  statusChanged();
}

/** For the tests: sets the status directly */
export function setAiStatusForTest(s: AiStatus, at = 0): void {
  status = s;
  readAt = at;
}

/** The block the controls follow (null = none); changes only through setBlock() */
let block: AiCallBlock | null = null;
/** When the last refusal was noted (ms): a status read that started before it cannot clear the block */
let lastNoteAt = 0;
let blockTimer: ReturnType<typeof setTimeout> | null = null;
const blockListeners = new Set<() => void>();
/** When recheckCallBlock last asked the server (ms) */
let lastRecheckAt = -Infinity;
/** recheckCallBlock asks the server at most this often; in between it answers from the local state */
export const RECHECK_MIN_MS = 5000;

const sameBlock = (a: AiCallBlock | null, b: AiCallBlock | null): boolean =>
  a === b || (a != null && b != null && a.cap === b.cap && a.limit === b.limit && a.retryAt === b.retryAt);

/** The block that would refuse a new AI call now, or null (also null once `retryAt` has passed) */
export function callBlock(nowMs: number = Date.now()): AiCallBlock | null {
  return block && block.retryAt * 1000 > nowMs ? block : null;
}

/** v3.6: the block that would refuse a new AI Chat message or answer now: none in free mode, whose chat the caps do not limit
 *  (hints, analyses, summaries and memory suggestions keep following callBlock()) */
export const chatCallBlock = (nowMs: number = Date.now()): AiCallBlock | null => (aiChatExempt() ? null : callBlock(nowMs));

/** Registers a function called on every change of the block (set, replaced, cleared by a status or by the timer); returns the remover */
export function onCallBlockChange(fn: () => void): () => void {
  blockListeners.add(fn);
  return () => {
    blockListeners.delete(fn);
  };
}

function setBlock(next: AiCallBlock | null): void {
  if (blockTimer != null) {
    clearTimeout(blockTimer);
    blockTimer = null;
  }
  const changed = !sameBlock(block, next);
  block = next;
  if (next) {
    // one timer at `retryAt` (setTimeout cannot wait longer than 2^31 - 1 ms; the caps never wait that long)
    const wait = Math.min(Math.max(next.retryAt * 1000 - Date.now(), 0), 2_147_483_647);
    blockTimer = setTimeout(() => {
      blockTimer = null;
      if (block === next) setBlock(null);
    }, wait);
    (blockTimer as { unref?: () => void }).unref?.();
  }
  if (changed) for (const fn of [...blockListeners]) fn();
}

/** A refusal with code `ai.callLimit` (chat send / retry / suggest, study ask, summary ask) arrived: follow it at once */
export function noteCallBlock(q: AiCallBlock, atMs: number = Date.now()): void {
  lastNoteAt = Math.max(lastNoteAt, atMs);
  setBlock(q);
}

const bool = (v: unknown): boolean => v === true;
const count = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback);

const counts = (v: unknown): AiCallCounts | null => {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  return ok(o.minute) && ok(o.hour) && ok(o.day) ? { minute: o.minute, hour: o.hour, day: o.day } : null;
};

/** A block object, null (also for a missing field), or undefined when malformed */
function blockOf(v: unknown): AiCallBlock | null | undefined {
  if (v == null) return null;
  if (typeof v !== 'object') return undefined;
  const o = v as Record<string, unknown>;
  const cap = o.cap;
  if (cap !== 'minute' && cap !== 'hour' && cap !== 'day') return undefined;
  if (typeof o.limit !== 'number' || !Number.isFinite(o.limit) || o.limit < 0) return undefined;
  if (typeof o.retryAt !== 'number' || !Number.isFinite(o.retryAt) || o.retryAt <= 0) return undefined;
  return { cap, limit: o.limit, retryAt: o.retryAt };
}

/** `calls` of the status answer; malformed in any field = undefined, so the caller treats it as absent */
function callsOf(v: unknown): AiCalls | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const used = counts(o.used);
  const caps = counts(o.caps);
  const exempt = o.exempt === true;
  // An exempt administrator is never refused: whatever "blocked" says, it counts as no block
  const blocked = exempt ? (blockOf(o.blocked) === undefined ? undefined : null) : blockOf(o.blocked);
  return used && caps && blocked !== undefined ? { used, caps, blocked, ...(exempt ? { exempt: true as const } : {}), ...(o.chatExempt === true ? { chatExempt: true as const } : {}) } : undefined;
}

const GEN_STATES: readonly string[] = ['queued', 'running', 'done', 'failed', 'cancelled'];
const GEN_PHASES: readonly string[] = ['planning', 'reading', 'confirm', 'writing', 'saving'];
const GEN_SOURCES: readonly string[] = ['bank', 'scope', 'wrong', 'file'];
const FILE_TYPES: readonly string[] = ['pdf', 'docx', 'xlsx', 'pptx', 'md', 'txt', 'csv'];

const numOr = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * One Job object of API-U1 (status, job, cancel, start, confirm). Fallbacks (an older ai-service, P-30): the six file keys
 * default to null; unknown states / sources make the whole job unusable (null).
 */
function usageOf(v: unknown): { calls: number; tokensIn: number; tokensOut: number; tokensCached?: number; tokensCacheWrite?: number } {
  const u = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  const cached = numOr(u.tokensCached, 0);
  const written = numOr(u.tokensCacheWrite, 0);
  return { calls: numOr(u.calls, 0), tokensIn: numOr(u.tokensIn, 0), tokensOut: numOr(u.tokensOut, 0), ...(cached > 0 ? { tokensCached: cached } : {}), ...(written > 0 ? { tokensCacheWrite: written } : {}) };
}

export function jobOf(v: unknown): GenJob | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== 'number' || typeof o.state !== 'string' || !GEN_STATES.includes(o.state)) return null;
  if (typeof o.source !== 'string' || !GEN_SOURCES.includes(o.source)) return null;
  const f = typeof o.file === 'object' && o.file !== null ? (o.file as Record<string, unknown>) : null;
  const file = f && typeof f.name === 'string' && typeof f.type === 'string' && FILE_TYPES.includes(f.type)
    ? { name: f.name, type: f.type as ImportFileType, size: numOr(f.size, 0) }
    : null;
  const r = typeof o.read === 'object' && o.read !== null ? (o.read as Record<string, unknown>) : null;
  const from = Array.isArray(o.from)
    ? o.from.flatMap((x): Array<{ id: number; name: string }> => {
        const e = x as Record<string, unknown> | null;
        return e && typeof e.id === 'number' && typeof e.name === 'string' ? [{ id: e.id, name: e.name }] : [];
      })
    : [];
  const tooLong = Array.isArray(o.tooLong) ? o.tooLong.filter((n): n is number => typeof n === 'number') : [];
  return {
    id: o.id,
    state: o.state as GenState,
    phase: typeof o.phase === 'string' && GEN_PHASES.includes(o.phase) ? (o.phase as GenPhase) : null,
    source: o.source as GenSource,
    name: typeof o.name === 'string' ? o.name : '',
    from,
    fromCount: numOr(o.fromCount, from.length),
    file,
    mode: o.mode === 'questions' || o.mode === 'material' ? o.mode : null,
    // A-OWNER-70: the service sends the questions found in the file (`total`) and how many the import takes (`taken`)
    total: numOrNull(o.total),
    taken: numOrNull(o.taken),
    ...(o.approx === true || o.uncertain === true ? { approx: true } : {}),
    read: r ? { done: numOr(r.done, 0), total: numOr(r.total, 0) } : null,
    confirmBy: numOrNull(o.confirmBy),
    errorArg: numOrNull(o.errorArg),
    skipped: Array.isArray(o.skipped) ? o.skipped.filter((n): n is number => typeof n === 'number') : null,
    made: numOr(o.made, 0),
    goal: numOr(o.goal, 0),
    calls: numOr(o.calls, 0),
    createdAt: numOr(o.createdAt, 0),
    startedAt: numOrNull(o.startedAt),
    finishedAt: numOrNull(o.finishedAt),
    bankId: numOrNull(o.bankId),
    error: typeof o.error === 'string' && o.error ? o.error : null,
    charged: o.charged === true,
    usage: usageOf(o.usage),
    ...(o.waiting === true ? { waiting: true } : {}),
    ...(typeof o.stop === 'string' && o.stop ? { stop: o.stop } : {}),
    ...(tooLong.length > 0 ? { tooLong } : {}),
    ...(numOr(o.aiAnswers, 0) > 0 ? { aiAnswers: numOr(o.aiAnswers, 0) } : {}),
    ...(numOr(o.unreadable, 0) > 0 ? { unreadable: numOr(o.unreadable, 0), pages: numOr(o.pages, 0) } : {}),
    ...(typeof o.chunks === 'number' ? { chunks: o.chunks } : {}),
    ...(typeof o.prefixTokens === 'number' ? { prefixTokens: o.prefixTokens } : {}),
  };
}

const compOf = (v: unknown, d: { single: number; multi: number }): { single: number; multi: number } => {
  const o = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  return { single: numOr(o.single, d.single), multi: numOr(o.multi, d.multi) };
};

/** `gen` of the status; undefined when absent or not an object */
export function genStatusOf(v: unknown): GenStatus | undefined {
  if (typeof v !== 'object' || v === null) return undefined;
  const o = v as Record<string, unknown>;
  const imp = typeof o.import === 'object' && o.import !== null ? (o.import as Record<string, unknown>) : null;
  const unlimited = o.unlimited === true;
  return {
    perDay: unlimited ? null : numOrNull(o.perDay),
    used: numOr(o.used, 0),
    left: unlimited ? null : numOrNull(o.left),
    unlimited,
    resetAt: numOr(o.resetAt, 0),
    minSource: numOr(o.minSource, 30),
    minWrong: numOr(o.minWrong, 10),
    bank: compOf(o.bank, { single: 14, multi: 6 }),
    wrong: compOf(o.wrong, { single: 14, multi: 6 }),
    ...(imp
      ? {
          import: {
            maxMb: numOr(imp.maxMb, 20),
            maxQuestions: numOr(imp.maxQuestions, 50),
            types: Array.isArray(imp.types) ? imp.types.filter((x): x is string => typeof x === 'string') : [...FILE_TYPES],
          },
        }
      : {}),
    job: jobOf(o.job),
    unseen: Array.isArray(o.unseen) ? o.unseen.flatMap((x) => { const j = jobOf(x); return j ? [j] : []; }) : [],
  };
}

/** The status for an answer of GET /api/ai/status: 'ready' when it has the expected shape, else 'unavailable' */
export function statusOf(json: unknown): AiStatus {
  if (typeof json !== 'object' || json === null) return { state: 'unavailable' };
  const j = json as Record<string, unknown>;
  if (typeof j.enabled !== 'boolean' || typeof j.allowed !== 'boolean') return { state: 'unavailable' };
  const r = typeof j.running === 'object' && j.running !== null ? (j.running as Record<string, unknown>) : null;
  const running = r && typeof r.chatId === 'number' && typeof r.messageId === 'number' ? { chatId: r.chatId, messageId: r.messageId } : null;
  const messageChars = count(j.messageChars ?? j.maxMessageChars, 16000);
  const memoryTokens = count(j.memoryTokens ?? j.memoryMaxTokens, 1000);
  const calls = callsOf(j.calls);
  const gen = genStatusOf(j.gen);
  // v1.3, administrators: the default model the AI Chat model menu names (dropped before, so the menu said "Default ()")
  const cd = j.chatDefault as { connectionId?: unknown; connectionName?: unknown; model?: unknown } | null | undefined;
  const chatDefault = cd && typeof cd.model === 'string' && cd.model
    ? { connectionId: typeof cd.connectionId === 'number' ? cd.connectionId : 0, connectionName: typeof cd.connectionName === 'string' ? cd.connectionName : '', model: cd.model }
    : null;
  return {
    state: 'ready',
    enabled: j.enabled,
    allowed: j.allowed,
    suspended: bool(j.suspended),
    hasData: bool(j.hasData),
    running,
    retentionDays: count(j.retentionDays, 90),
    memoryLimit: count(j.memoryLimit, 50),
    memoryMaxTokens: memoryTokens,
    maxMessageChars: messageChars,
    messageChars,
    memoryTokens,
    keyProblem: bool(j.keyProblem),
    configured: bool(j.configured),
    freeMode: bool(j.freeMode),
    ...(calls ? { calls } : {}),
    why: j.why === 'off' || j.why === 'link' ? j.why : null,
    ...(typeof j.features === 'object' && j.features !== null ? { features: readFeatures(j.features) } : {}),
    ...(gen ? { gen } : {}),
    ...(chatDefault ? { chatDefault } : {}),
  };
}

/** Whether the page must be drawn again for a new status: the state, enabled, allowed, suspended, hasData, the free mode or the
 *  cap block changed */
export function aiNeedsRender(prev: AiStatus, next: AiStatus): boolean {
  if (prev.state !== next.state) return true;
  if (prev.state !== 'ready' || next.state !== 'ready') return false;
  return prev.enabled !== next.enabled || prev.allowed !== next.allowed || prev.suspended !== next.suspended || prev.hasData !== next.hasData
    || prev.why !== next.why || prev.freeMode !== next.freeMode || aiChatExempt(prev) !== aiChatExempt(next)
    || !sameFeatures(readFeatures(prev.features), readFeatures(next.features))
    || !sameBlock(prev.calls?.blocked ?? null, next.calls?.blocked ?? null);
}

/** v1.1: the status of the AI bank jobs (`gen`), when the user has the AI+ feature */
export const aiGenStatus = (s: AiStatus = status): GenStatus | null => (s.state === 'ready' && s.gen ? s.gen : null);

/**
 * v1.1: a job answer (start, confirm, cancel, an upload) is put into the kept status at once, so the controls follow before
 * the next read. `gen` (the answer's GenStatus) replaces the kept one when given.
 */
export function setAiGenJob(job: GenJob | null, gen?: GenStatus): void {
  if (status.state !== 'ready') return;
  const base = gen ?? status.gen;
  if (!base) return;
  // A finished job is never the active one: a done / failed job goes to the front of `unseen` (until the next read of the
  // status says which ones the user has dismissed), a cancelled one is simply gone (cancel marks it seen)
  const finished = job != null && (job.state === 'done' || job.state === 'failed');
  const active = job != null && (job.state === 'queued' || job.state === 'running') ? job : null;
  const unseen = finished && job ? [job, ...base.unseen.filter((j) => j.id !== job.id)].slice(0, 3) : base.unseen;
  status = { ...status, gen: { ...base, job: active, unseen } };
  statusChanged();
}

/** The header badge (and the account areas): the user can use AI right now */
export const aiBadgeOn = (s: AiStatus = status): boolean => s.state === 'ready' && s.allowed;

/** AI Chat in the menu: usable now, or the user has chats or memories to read and delete */
export const aiChatVisible = (s: AiStatus = status): boolean => s.state === 'ready' && (s.allowed || s.hasData);

/** The user's AI Chat is in free mode (v3.6: an administrator's, or a normal user's an administrator gave it to) */
export const aiFreeMode = (s: AiStatus = status): boolean => s.state === 'ready' && s.freeMode;

/** v3.6: the request caps do not apply to the user's AI Chat (free mode) */
export const aiChatExempt = (s: AiStatus = status): boolean => s.state === 'ready' && s.calls?.chatExempt === true;

/** An administrator switched the own free mode: the kept status follows at once */
export function setAiFreeMode(on: boolean): void {
  if (status.state !== 'ready') return;
  status = { ...status, freeMode: on };
  if (!status.calls) return;
  const { chatExempt: _, ...calls } = status.calls;
  status = { ...status, calls: on ? { ...calls, chatExempt: true } : calls };
}

/** Settings > AI chat mode: administrators only, and only while AI can be used (the service is on) */
export const aiModeShown = (admin: boolean, s: AiStatus = status): boolean => admin && s.state === 'ready' && s.enabled;

/** AI is enabled (the badges of other users are shown in colour) */
export const aiEnabled = (s: AiStatus = status): boolean => s.state === 'ready' && s.enabled;

/** v0.8 round 2: an administrator suspended the user's AI+ function (the badge is dark; AI Chat is read only) */
export const aiSuspended = (s: AiStatus = status): boolean => s.state === 'ready' && s.suspended;

export interface RefreshOptions {
  /** Read now even when the last answer is recent */
  force?: boolean;
  /** The user must finish setup first (a new password, v2.6: or a display name): the status is not asked (it stays 'unavailable') */
  mustChangePassword: boolean;
  /** For the tests */
  now?: number;
  fetcher?: () => Promise<unknown>;
}

/**
 * Reads the status (at most every 60 s unless forced; one request at a time). Resolves true when the page must be drawn
 * again (aiNeedsRender). Never rejects: a failure is 'unavailable'. Only a ready status is kept once when the read failed for
 * a moment (no connection, a proxy's 502 / 503 / 504, too many requests): it is read again after AI_RETRY_MS, and further
 * reads until then belong to the same failure.
 */
export function refreshAiStatus(o: RefreshOptions): Promise<boolean> {
  const now = o.now ?? Date.now();
  if (o.mustChangePassword) {
    const prev = status;
    status = { state: 'unavailable' };
    readAt = now;
    forgetMisses();
    return Promise.resolve(aiNeedsRender(prev, status));
  }
  if (inflight) {
    // A forced read after a change must not take the answer of a request that started before it
    if (!o.force) return inflight;
    const before = inflight;
    return before.then((a) => refreshAiStatus({ ...o, now: undefined }).then((b) => a || b));
  }
  if (!o.force && status.state !== 'loading' && now - readAt < (status.state === 'ready' ? AI_STATUS_MAX_AGE_MS : AI_DOWN_MAX_AGE_MS)) return Promise.resolve(false);
  const mine = generation;
  const startedAt = o.now ?? Date.now();
  const fetcher = o.fetcher ?? fetchAiStatus;
  const run = (async (): Promise<boolean> => {
    let next: AiStatus;
    try {
      next = statusOf(await fetcher());
      if (mine === generation) forgetMisses();
    } catch (e) {
      next = { state: 'unavailable' };
      if (mine === generation) {
        const at = o.now ?? Date.now();
        const passing = isTransient(e) || (e instanceof ApiError && e.kind === 'tooMany');
        const first = missedAt === null || startedAt - missedAt < AI_RETRY_MS;
        missedAt ??= at;
        if (status.state === 'ready' && passing && first) {
          readAt = at - AI_STATUS_MAX_AGE_MS + AI_RETRY_MS;
          armRetry(AI_RETRY_MS + 100);
          return false;
        }
        armRetry(Math.min(DOWN_RETRY_MS * 2 ** downRounds, DOWN_RETRY_MAX_MS));
      }
    }
    if (mine !== generation) return false;
    const prev = status;
    status = next;
    readAt = o.now ?? Date.now();
    statusChanged();
    if (next.state === 'ready') {
      const blocked = next.calls?.exempt ? null : next.calls?.blocked ?? null;
      // The server's block wins at once; "no block" only counts when the read started after the last refusal we noted
      // (an answer that was already on its way when a refusal came in must not undo it)
      if (blocked) setBlock(blocked);
      else if (next.calls?.exempt || startedAt > lastNoteAt) setBlock(null); // an exempt administrator never has a stale block
    }
    return aiNeedsRender(prev, next);
  })();
  inflight = run;
  void run.finally(() => {
    if (inflight === run) inflight = null;
  });
  return run;
}

/**
 * A cap-disabled control was tapped: reads the status again (forced, at most once per RECHECK_MIN_MS; in between it answers
 * from the local state) in case an administrator raised the caps meanwhile. Resolves true while a block still holds; false =
 * the control may re-enable and the tapped action runs once.
 */
export async function recheckCallBlock(o: { now?: number; fetcher?: () => Promise<unknown> } = {}): Promise<boolean> {
  const now = o.now ?? Date.now();
  if (now - lastRecheckAt >= RECHECK_MIN_MS) {
    lastRecheckAt = now;
    await refreshAiStatus({
      force: true, mustChangePassword: false, ...(o.now != null ? { now: o.now } : {}), ...(o.fetcher ? { fetcher: o.fetcher } : {}),
    });
  }
  return callBlock(o.now) != null;
}
