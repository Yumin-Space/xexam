// Centralized API client: all network requests go out from here, errors are normalized to ApiError, and pages only handle ApiError.
// Uses relative URLs (same origin). An expired login (the Cloudflare Access login page) shows up as "not JSON"; it is recognized here.
// No user-facing text lives here: pages turn an ApiError into text in the current UI language with errorText() (src/i18n/errors.ts).
// Sign-in (v0.6): a 401 from any route but the sign-in itself means the session is gone, and a 403 with the "choose a new
// password first" message means the password must be replaced; both are reported to the handler set with setAuthHandler()
// (state/actions.ts shows the matching page), and the request still fails with its ApiError as usual.
// Rate limit (v0.7.5): Nginx answers 429 itself when too many requests arrive (from one address).
// That 429 has no JSON body with "retryAfter", which is how it differs from the sign-in lock (429 with JSON "retryAfter").
// A GET or HEAD refused that way is retried automatically (3 tries in all: wait Retry-After when given, else 1 s, then 2 s);
// other methods are never retried. Still refused, the request fails with kind 'tooMany', which pages show as "too many
// requests, wait a few seconds" instead of "cannot reach the service". The sign-in lock keeps its own handling ('http').
// Time limit (v0.7.5): a GET may give a time limit per try (the System log's poll reads do); a try that has not finished by
// then (no answer, or a body that stalls) is aborted and fails with kind 'network', like a lost connection.
// AI (v0.8): the AI service's error JSON carries a stable `code` (and `field` for a key error, `limit` for a limit that was
// reached) besides the Chinese text; the pages translate by code. A 5xx without JSON on /api/ai/* means the AI service is
// not there (code 'ai.unavailable'). postStream() reads the streamed answer (server-sent events over a POST) with no retry.
// AI call caps (v1.0): a 429 with code 'ai.callLimit' also carries `cap`, `limit` and `retryAt`; they are parsed into `quota`
// (ApiError.quota) so the pages can say which cap was reached and when it frees. Its JSON has `retryAfter`, so it is never
// taken for Nginx's rate limit and never retried.
import { createSseParser, SseTooLarge } from '../domain/sse.ts';
import { filenameFromDisposition } from '../domain/bank-download.ts';
import type { AiCallBlock } from '../types/api.ts';

export type ApiErrorKind =
  | 'http' // the service returned an error status code with a JSON body; `serverMessage` holds the backend's (Chinese) reason
  | 'status' // an error status code without a JSON body (proxy error page, login page, ...)
  | 'tooMany' // the proxy's own 429 (its rate limit, not the sign-in lock), still refused after the automatic retries
  | 'network' // cannot connect
  | 'unexpected'; // the response is not what was expected (common cause: login expired, redirected to the login page)

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  /** The `error` text from the backend's JSON body (kind 'http' only) */
  readonly serverMessage: string;
  /** Seconds to wait before trying again (a 429 of the login throttle: `"retryAfter"` in the body, else `Retry-After`) */
  readonly retryAfter: number | null;
  /** v0.8: the stable error code of the AI routes (`ai.busy`, `auth.signin`, …), when the answer has one */
  readonly code: string | undefined;
  /** v0.8: the form field an error is about (`apiKey`, `gatewayKey`, a safety-limit key), when the answer names one */
  readonly field: string | undefined;
  /** v0.8: the number of a limit that was reached (`ai.tooLong`, `ai.chatLimit`, …), when the answer gives it */
  readonly limit: number | undefined;
  /** v0.9: what is running now, on a 409 `ai.busy` (an object, or null when the server names nothing) */
  readonly running: unknown;
  /** v1.0: which AI request cap was reached and when it frees, on a 429 `ai.callLimit` (undefined otherwise or when malformed) */
  readonly quota: AiCallBlock | undefined;
  /** v1.1: the whole JSON body of the refusal (the AI bank routes read `need`, `have`, `what`, `ext`, `maxMb`, `job`, …) */
  readonly body: Record<string, unknown> | undefined;

  constructor(kind: ApiErrorKind, status = 0, serverMessage = '', retryAfter: number | null = null, extra: ApiErrorExtra = {}) {
    super(serverMessage || extra.code || `${kind} ${status}`);
    this.name = 'ApiError';
    this.kind = kind;
    this.status = status;
    this.serverMessage = serverMessage;
    this.retryAfter = retryAfter;
    this.code = extra.code;
    this.field = extra.field;
    this.limit = extra.limit;
    this.running = extra.running;
    this.quota = extra.quota;
    this.body = extra.body;
  }
}

export interface ApiErrorExtra {
  code?: string | undefined;
  field?: string | undefined;
  limit?: number | undefined;
  running?: unknown;
  quota?: AiCallBlock | undefined;
  body?: Record<string, unknown> | undefined;
}

/** The `cap` / `limit` / `retryAt` of an `ai.callLimit` body, when all three are valid */
function quotaOf(b: { cap?: unknown; limit?: unknown; retryAt?: unknown }): AiCallBlock | undefined {
  const { cap, limit, retryAt } = b;
  if (cap !== 'minute' && cap !== 'hour' && cap !== 'day') return undefined;
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 0) return undefined;
  if (typeof retryAt !== 'number' || !Number.isFinite(retryAt) || retryAt <= 0) return undefined;
  return { cap, limit, retryAt };
}

/** `code`, `field`, `limit`, `running` and (for `ai.callLimit`) `quota` of an error body (each only when it has the right type) */
function extraOf(body: unknown): ApiErrorExtra {
  if (typeof body !== 'object' || body === null) return {};
  const b = body as { code?: unknown; field?: unknown; limit?: unknown; running?: unknown; cap?: unknown; retryAt?: unknown };
  const running = typeof b.running === 'object' ? b.running : undefined;
  const quota = b.code === 'ai.callLimit' ? quotaOf(b) : undefined;
  return {
    ...(running !== undefined ? { running } : {}),
    ...(quota ? { quota } : {}),
    body: body as Record<string, unknown>,
    code: typeof b.code === 'string' && b.code ? b.code : undefined,
    field: typeof b.field === 'string' && b.field ? b.field : undefined,
    limit: typeof b.limit === 'number' && Number.isFinite(b.limit) ? b.limit : undefined,
  };
}

/** The AI routes (v0.8): answered by the AI service through Nginx (or the vite server) */
const AI_PREFIX = '/api/ai/';

/** Whole seconds from the body's `retryAfter` or the `Retry-After` header (seconds form only); null when neither is usable */
function retryAfterOf(header: string | null, body: unknown): number | null {
  const fromBody = typeof body === 'object' && body !== null ? (body as { retryAfter?: unknown }).retryAfter : undefined;
  if (typeof fromBody === 'number' && Number.isFinite(fromBody) && fromBody >= 0) return Math.ceil(fromBody);
  const h = header?.trim() ?? '';
  return /^\d{1,9}$/.test(h) ? Number(h) : null;
}

function isJson(r: Response): boolean {
  return /json/i.test(r.headers.get('Content-Type') ?? '');
}

async function parse<T>(r: Response, path = ''): Promise<T> {
  if (!isJson(r)) {
    // Not JSON: an HTML login page, a proxy error page... On the AI routes a 5xx without JSON means the AI service is not
    // there (Nginx and the vite server answer every other AI problem with JSON)
    if (!r.ok) throw new ApiError('status', r.status, '', null, r.status >= 500 && path.startsWith(AI_PREFIX) ? { code: 'ai.unavailable' } : {});
    throw new ApiError('unexpected', r.status);
  }
  let body: unknown;
  try {
    body = await r.json();
  } catch {
    if (!r.ok && r.status >= 500 && path.startsWith(AI_PREFIX)) throw new ApiError('status', r.status, '', null, { code: 'ai.unavailable' });
    throw new ApiError('unexpected', r.status);
  }
  if (!r.ok) {
    throw errorFromBody(r.status, body, r.headers.get('Retry-After'));
  }
  return body as T;
}

/** The ApiError of an error status with a parsed JSON body (`retryAfterHeader`: the Retry-After header, seconds form only) */
function errorFromBody(status: number, body: unknown, retryAfterHeader: string | null): ApiError {
  const msg = typeof body === 'object' && body !== null && 'error' in body && typeof (body as { error: unknown }).error === 'string'
    ? (body as { error: string }).error
    : '';
  const extra = extraOf(body);
  return msg || extra.code ? new ApiError('http', status, msg, retryAfterOf(retryAfterHeader, body), extra) : new ApiError('status', status);
}

/**
 * v1.1: the ApiError the fetch client builds for an error status, from the raw body text and Retry-After header (the XHR
 * upload of the AI import uses it, so both paths show the same errors). A body that is not JSON gives kind 'status'; a 5xx
 * without JSON on `/api/ai/*` is `ai.unavailable`.
 */
export function errorFromResponse(status: number, bodyText: string, retryAfter: string | null, path = ''): ApiError {
  let body: unknown;
  try {
    body = JSON.parse(bodyText);
  } catch {
    // Nginx's own 429 (an HTML page): its rate limit, never the sign-in lock
    if (status === 429) return new ApiError('tooMany', 429);
    return new ApiError('status', status, '', null, status >= 500 && path.startsWith(AI_PREFIX) ? { code: 'ai.unavailable' } : {});
  }
  if (status === 429 && !(typeof body === 'object' && body !== null && 'retryAfter' in body)) return new ApiError('tooMany', 429);
  return errorFromBody(status, body, retryAfter);
}

/** Runs the sign-in handling for an error of `path` that did not come through the fetch client (the XHR upload): a 401 or the password change */
export function reportAuthError(path: string, e: ApiError): void {
  const problem = authProblem(path, e);
  if (problem) authHandler(problem);
}

/** The backend's MSG_PASSWORD_CHANGE_REQUIRED (backend/src/api/response.rs), sent with 403 */
export const MSG_PASSWORD_CHANGE_REQUIRED = '请先设置新密码。';
/** v2.6: the backend's MSG_NAME_REQUIRED, sent with 403 while the user has no display name yet */
export const MSG_NAME_REQUIRED = '请先设置用户名。';
/** v2.6: the backend's MSG_NAME_EMPTY / MSG_NAME_BAD (400), used to point the focus at the name field */
export const MSG_NAME_EMPTY = '请输入用户名。';
export const MSG_NAME_BAD = '用户名最多 20 个字，不能包含 @ 或控制字符。';

/** The route of the sign-in itself: its 401 is a wrong username or password, not a lost session */
const LOGIN_PATH = '/api/auth/login';

/** `expired` (v1.3): a 401 with code `auth.expired` (the session ended by its time rule); handled like `signin`, but the page says so */
export type AuthProblem = 'signin' | 'password' | 'name' | 'expired';

let authHandler: (problem: AuthProblem) => void = () => {};

/** Registers what happens when a request shows that the user must sign in (again) or must choose a new password first. */
export function setAuthHandler(fn: (problem: AuthProblem) => void): void {
  authHandler = fn;
}

/** Whether an error means "not signed in" (the session expired, was deleted or the account was disabled) */
export function isSignInError(e: unknown): boolean {
  return e instanceof ApiError && e.status === 401;
}

function authProblem(path: string, e: ApiError): AuthProblem | null {
  if (e.status === 401 && path !== LOGIN_PATH) return e.code === 'auth.expired' ? 'expired' : 'signin';
  if (e.status === 403 && e.kind === 'http' && (e.serverMessage === MSG_PASSWORD_CHANGE_REQUIRED || e.code === 'auth.password')) return 'password';
  if (e.status === 403 && e.kind === 'http' && (e.serverMessage === MSG_NAME_REQUIRED || e.code === 'auth.name')) return 'name';
  return null;
}

/** Tries in all for a GET / HEAD that the proxy's rate limit refuses (the first request and two retries) */
export const RATE_LIMIT_TRIES = 3;
/** Seconds to wait before the 1st and the 2nd retry when the 429 has no usable Retry-After */
const RETRY_WAITS = [1, 2] as const;
/** A longer Retry-After is cut to this many seconds, so a page never sits still for long */
const RETRY_MAX_WAIT = 10;

let pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** For the unit tests: replaces the wait between automatic retries (milliseconds) */
export function setRetryPause(fn: (ms: number) => Promise<void>): void {
  pause = fn;
}

/** Whether an error is the proxy's rate limit (too many requests in a short time), after the automatic retries */
export function isTooManyRequests(e: unknown): boolean {
  return e instanceof ApiError && e.kind === 'tooMany';
}

/** Nginx's own 429: anything but the sign-in lock's JSON body with "retryAfter" */
async function isProxyLimit(r: Response): Promise<boolean> {
  if (r.status !== 429) return false;
  if (!isJson(r)) return true;
  try {
    const body: unknown = await r.clone().json();
    return !(typeof body === 'object' && body !== null && 'retryAfter' in body);
  } catch {
    return true;
  }
}

/** Seconds to wait before retry number `retry` (1 or 2): the 429's Retry-After (seconds form, at most RETRY_MAX_WAIT), else 1 s, then 2 s */
function retryWait(r: Response, retry: number): number {
  const header = r.headers.get('Retry-After')?.trim() ?? '';
  if (/^\d{1,9}$/.test(header)) return Math.min(Number(header), RETRY_MAX_WAIT);
  return RETRY_WAITS[Math.min(retry, RETRY_WAITS.length) - 1] ?? 1;
}

/**
 * v1.3 (A1 / A6): the automatic retries of a request that failed for a transient reason (no connection, a try that timed out,
 * 502 / 503 / 504). Every GET / HEAD: 3 tries, 1 s then 2 s. POST /api/attempt (the save is idempotent): 3 tries, 1 s then 3 s.
 * Every other POST: one try.
 */
export interface RetryPlan {
  tries: number;
  /** Seconds to wait before the 2nd and the 3rd try */
  waits: readonly number[];
}

export function retryPlan(method: string, path: string): RetryPlan {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD') return { tries: 3, waits: [1, 2] };
  if (m === 'POST' && path === '/api/attempt') return { tries: 3, waits: [1, 3] };
  return { tries: 1, waits: [] };
}

/** Whether a failure is worth another try: the connection or the time limit failed, or a gateway answered 502 / 503 / 504 */
export function isTransient(e: unknown): boolean {
  if (!(e instanceof ApiError)) return false;
  if (e.kind === 'network') return true;
  // A coded answer of the backend itself (a deliberate 503 such as `ai.serviceOff`) is final; the proxy's own are not
  if (e.code !== undefined && e.code !== 'net.backendDown' && e.code !== 'ai.unavailable') return false;
  return e.status === 502 || e.status === 503 || e.status === 504;
}

export interface GetOptions {
  /** Milliseconds one try may take, answer and body included; a try still running then fails with kind 'network' */
  timeoutMs?: number;
  /** v3.8: milliseconds until the answer begins (a large body on a slow line may take much longer than that) */
  headersMs?: number;
  /** v3.8: one try only, also where a lost connection is normally tried again */
  once?: boolean;
}

/** v3.8: one try of an ordinary read: a phone that changed its network leaves requests on a dead connection that never end by themselves */
export const READ_MS = 15_000;
/** One try of saving a result (it may be repeated: the server keeps one record per session key) */
export const SAVE_MS = 30_000;

/** How a 2xx body is read: parsed JSON, or a file (v1.6 download; an error status is always the usual JSON error) */
type ReadMode = 'json' | 'blob';

/** What one try gave: the parsed answer, or the wait in seconds before the next try (Nginx's 429 on a GET / HEAD) */
type Try<T> = { done: true; value: T } | { done: false; wait: number };

/** One event of a streamed answer: its name and its data (parsed JSON) */
export interface StreamEvent {
  event: string;
  data: unknown;
}

export interface StreamOptions {
  /** Aborting it ends the request; postStream then rejects with an AbortError (see isAbortError) */
  signal?: AbortSignal;
  /** Called for every event, in order */
  onEvent: (ev: StreamEvent) => void;
  /** Milliseconds without a single byte after which the connection counts as lost (for the tests; default STREAM_IDLE_MS) */
  idleMs?: number;
}

/** ai-service sends at least a keep-alive comment every 15 s: three missing ones mean that the connection is dead (a phone that
 *  changed its network, a dropped tunnel), even when the browser has not noticed */
const STREAM_IDLE_MS = 45_000;

/** `read`, or a lost connection when it takes longer than `ms` */
function within<T>(read: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ApiError('network')), ms);
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** The error postStream rejects with when its signal aborted the request: the caller ignores it */
function abortError(): Error {
  return Object.assign(new Error('The request was aborted.'), { name: 'AbortError' });
}

/** Whether `e` is the rejection of an aborted request (not a failure to show) */
export function isAbortError(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'AbortError';
}

const isEventStream = (r: Response): boolean => /^text\/event-stream/i.test(r.headers.get('Content-Type') ?? '');

/**
 * Reads a 200 `text/event-stream` body to its end, event by event. A read error that is not an abort, or a silence longer than
 * the idle limit, is a lost connection (kind 'network'); data that is not JSON, or an event over 1 MiB, is 'unexpected'.
 */
async function readEvents(r: Response, opts: StreamOptions): Promise<void> {
  const reader = r.body?.getReader();
  if (!reader) throw new ApiError('unexpected', r.status);
  const decoder = new TextDecoder('utf-8');
  const parser = createSseParser((ev) => {
    let data: unknown;
    try {
      data = JSON.parse(ev.data);
    } catch {
      throw new ApiError('unexpected', r.status);
    }
    opts.onEvent({ event: ev.event, data });
  });
  try {
    for (;;) {
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await within(reader.read(), opts.idleMs ?? STREAM_IDLE_MS);
      } catch (e) {
        if (opts.signal?.aborted || isAbortError(e)) throw abortError();
        throw new ApiError('network');
      }
      if (chunk.done) break;
      parser.push(decoder.decode(chunk.value, { stream: true }));
    }
    parser.push(decoder.decode());
    parser.end();
  } catch (e) {
    reader.cancel().catch(() => {});
    if (e instanceof SseTooLarge) throw new ApiError('unexpected', r.status);
    throw e;
  }
}

async function attemptOnce<T>(
  input: string, init: RequestInit | undefined, retry: number | null, signal: AbortSignal | undefined, stream?: StreamOptions,
  mode: ReadMode = 'json', onHeaders?: () => void,
): Promise<Try<T>> {
  let r: Response;
  try {
    // same-origin: the session cookie (HttpOnly, SameSite=Strict) goes along; never to another origin
    r = await fetch(input, { credentials: 'same-origin', ...init, ...(signal ? { signal } : {}) });
  } catch (e) {
    if (stream && (signal?.aborted || isAbortError(e))) throw abortError();
    throw new ApiError('network');
  }
  onHeaders?.();
  if (await isProxyLimit(r)) {
    if (retry != null) return { done: false, wait: retryWait(r, retry) };
    throw new ApiError('tooMany', 429);
  }
  const path = input.split('?')[0] ?? input;
  try {
    if (stream && r.ok) {
      if (!isEventStream(r)) throw new ApiError('unexpected', r.status);
      await readEvents(r, stream);
      return { done: true, value: undefined as T };
    }
    if (mode === 'blob' && r.ok) {
      const blob = await r.blob();
      return { done: true, value: { blob, name: filenameFromDisposition(r.headers.get('Content-Disposition')) } as T };
    }
    return { done: true, value: await parse<T>(r, path) };
  } catch (e) {
    if (stream && isAbortError(e)) throw e;
    // A body cut off by the time limit is a lost connection, not "unexpected" (which hints at an expired login)
    if (signal?.aborted) throw stream ? abortError() : new ApiError('network');
    const problem = e instanceof ApiError ? authProblem(path, e) : null;
    if (problem) authHandler(problem);
    throw e;
  }
}

async function send<T>(input: string, init: RequestInit, opts: GetOptions, mode: ReadMode = 'json'): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const retries = method === 'GET' || method === 'HEAD';
  const plan = retryPlan(method, input.split('?')[0] ?? input);
  // `attempt` counts the tries of the proxy's 429 (GET / HEAD only); `failures` the transient failures
  let failures = 0;
  for (let attempt = 1; ; attempt += 1) {
    const ctrl = opts.timeoutMs || opts.headersMs ? new AbortController() : null;
    const limit = (ms: number | undefined): ReturnType<typeof setTimeout> | undefined => (ctrl && ms ? setTimeout(() => ctrl.abort(), ms) : undefined);
    const whole = limit(opts.timeoutMs);
    const headers = limit(opts.headersMs);
    const stopTimers = (): void => {
      clearTimeout(whole);
      clearTimeout(headers);
    };
    let res: Try<T>;
    try {
      res = await attemptOnce<T>(input, init, retries && attempt < RATE_LIMIT_TRIES ? attempt : null, ctrl?.signal, undefined, mode, () => clearTimeout(headers));
    } catch (e) {
      stopTimers();
      if (!opts.once && failures + 1 < plan.tries && isTransient(e)) {
        const wait = plan.waits[failures] ?? 1;
        failures += 1;
        // the wait between tries is outside the time limit of a try
        await pause(wait * 1000);
        continue;
      }
      throw e;
    } finally {
      stopTimers();
    }
    if (res.done) return res.value;
    // the wait between tries is outside the time limit of a try
    await pause(res.wait * 1000);
  }
}

export function getJson<T>(path: string, opts: GetOptions = {}): Promise<T> {
  return send<T>(path, { method: 'GET' }, opts);
}

export interface FileDownload { blob: Blob; name: string | null }

/** GET a file (v1.6 bank download). Same cookie, retry, 429 and auth handling as getJson. A non-2xx answer is read as the
 *  usual JSON error and thrown as ApiError, exactly like getJson. `name` comes from Content-Disposition
 *  (filenameFromDisposition). */
export function getFile(path: string, opts: GetOptions = {}): Promise<FileDownload> {
  return send<FileDownload>(path, { method: 'GET' }, opts, 'blob');
}

/** `opts.timeoutMs` (v3.8): for a request that must not hold up the ones after it */
export function postJson<T>(path: string, body?: unknown, opts: GetOptions = {}): Promise<T> {
  return send<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  }, opts);
}

/**
 * v0.8: a POST whose answer is streamed as server-sent events (AI Chat's send and retry). Like postJson (credentials, JSON
 * body) but never retried: Nginx's own 429 fails at once with kind 'tooMany'; any other refusal (401, the password change,
 * an error JSON with code and field) fails like postJson; a 200 event stream calls `onEvent` for every event and resolves
 * at its end. Aborting the signal rejects with an AbortError (isAbortError); a read error is kind 'network'.
 */
export async function postStream(path: string, body: unknown, opts: StreamOptions): Promise<void> {
  await attemptOnce<void>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body ?? {}),
  }, null, opts.signal, opts);
}
