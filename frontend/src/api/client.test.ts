// The API client and Nginx's rate limit (v0.7.5): a GET refused with Nginx's own 429 is retried (3 tries in all, waiting
// Retry-After or 1 s, then 2 s), a POST never is, a request still refused shows "too many requests" (not "cannot reach the
// service" and without the sign-in hint), and the sign-in lock (429 with JSON "retryAfter") keeps its own handling.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { errorText } from '../i18n/errors.ts';
import { setUiLang, t } from '../i18n/index.ts';
import { waitText } from '../i18n/wait.ts';
import { askStudyStream, fetchStudySaved, fetchSummarySaved, studyTransport } from './ai.ts';
import {
  ApiError, getJson, isAbortError, isTooManyRequests, postJson, postStream, RATE_LIMIT_TRIES, setAuthHandler, setRetryPause, type AuthProblem,
  type StreamEvent,
} from './client.ts';

const MSG_TOO_MANY_LOGINS = '登录失败次数太多，请稍后再试。';

interface Call {
  url: string;
  method: string;
}

let calls: Call[] = [];
let pauses: number[] = [];
let replies: Array<() => Response> = [];
const realFetch = globalThis.fetch;

/** The next responses of the fake fetch, in order */
function reply(...rs: Array<() => Response>): void {
  replies = rs;
}

/** Nginx's own 429: an HTML error page, optionally with Retry-After */
const nginx429 = (retryAfter?: string) => (): Response =>
  new Response('<html><body><h1>429 Too Many Requests</h1></body></html>', {
    status: 429,
    headers: retryAfter == null ? { 'Content-Type': 'text/html' } : { 'Content-Type': 'text/html', 'Retry-After': retryAfter },
  });

const json = (status: number, body: unknown, headers: Record<string, string> = {}) => (): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

beforeEach(() => {
  calls = [];
  pauses = [];
  replies = [];
  setRetryPause(async (ms) => {
    pauses.push(ms);
  });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), method: init?.method ?? 'GET' });
    const next = replies.shift();
    if (!next) throw new TypeError('no more replies (network down)');
    return next();
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  setUiLang('en');
});

test("a GET refused by Nginx's 429 is retried after 1 s, then 2 s, and succeeds", async () => {
  reply(nginx429(), nginx429(), json(200, { version: '0.7.5' }));
  const info = await getJson<{ version: string }>('/api/info');
  assert.equal(info.version, '0.7.5');
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.method === 'GET' && c.url === '/api/info'));
  assert.deepEqual(pauses, [1000, 2000]);
});

test('Retry-After (seconds) sets the wait, cut to 10 s; an HTTP date falls back to the default', async () => {
  reply(nginx429('3'), json(200, {}));
  await getJson('/api/bank');
  assert.deepEqual(pauses, [3000]);

  pauses = [];
  reply(nginx429('120'), nginx429('0'), json(200, {}));
  await getJson('/api/bank');
  assert.deepEqual(pauses, [10_000, 0]);

  pauses = [];
  reply(nginx429('Wed, 11 Nov 2026 07:28:00 GMT'), json(200, {}));
  await getJson('/api/bank');
  assert.deepEqual(pauses, [1000]);
});

test('still refused after 3 tries: a "too many requests" error, without the sign-in hint', async () => {
  assert.equal(RATE_LIMIT_TRIES, 3);
  reply(nginx429(), nginx429(), nginx429(), json(200, {}));
  const e = await getJson('/api/progress').then(
    () => assert.fail('should fail'),
    (err: unknown) => err,
  );
  assert.equal(calls.length, 3, 'no fourth try');
  assert.deepEqual(pauses, [1000, 2000]);
  assert.ok(e instanceof ApiError);
  assert.equal(e.kind, 'tooMany');
  assert.equal(e.status, 429);
  assert.ok(isTooManyRequests(e));

  const texts: Record<'en' | 'zh' | 'ja', string> = {
    en: 'Too many requests in a short time. Wait a few seconds, then try again.',
    zh: '短时间内请求太多，请等几秒再试。',
    ja: '短時間にリクエストが多すぎました。数秒待ってから、もう一度お試しください。',
  };
  for (const lang of ['en', 'zh', 'ja'] as const) {
    setUiLang(lang);
    const text = errorText(e);
    assert.equal(text, texts[lang]);
    // Neither "cannot reach the service" nor "your sign-in may have expired"
    assert.notEqual(text, t('err.network'));
    assert.notEqual(text, t('err.status', { status: 429 }));
    assert.ok(!/sign-in|登录|ログイン/.test(text), text);
  }
  // The fatal page's own title and text
  setUiLang('zh');
  assert.equal(t('app.tooMany.title'), '请求太频繁');
  assert.equal(t('app.tooMany.body'), '短时间内请求太多，请等几秒再刷新页面。');
  setUiLang('en');
  assert.equal(t('app.tooMany.title'), 'Too many requests');
  assert.equal(t('app.tooMany.body'), 'Too many requests in a short time. Wait a few seconds, then reload the page.');
  setUiLang('ja');
  assert.equal(t('app.tooMany.title'), 'リクエストが多すぎます');
  assert.equal(t('app.tooMany.body'), '短時間にリクエストが多すぎました。数秒待ってから、ページを再読み込みしてください。');
});

test('a POST is never retried automatically', async () => {
  reply(nginx429(), json(200, { ok: true }));
  const e = await postJson('/api/attempt', { results: [] }).then(
    () => assert.fail('should fail'),
    (err: unknown) => err,
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'POST');
  assert.deepEqual(pauses, []);
  assert.ok(isTooManyRequests(e));
});

test('the sign-in lock (429 with JSON "retryAfter") keeps its own handling and is not retried', async () => {
  reply(json(429, { error: MSG_TOO_MANY_LOGINS, retryAfter: 300 }, { 'Retry-After': '300' }));
  const e = await postJson('/api/auth/login', { username: 'demo', password: 'x' }).then(
    () => assert.fail('should fail'),
    (err: unknown) => err,
  );
  assert.equal(calls.length, 1);
  assert.ok(e instanceof ApiError);
  assert.equal(e.kind, 'http');
  assert.equal(e.retryAfter, 300);
  assert.ok(!isTooManyRequests(e));
  assert.equal(errorText(e), t('auth.err.tooMany', { wait: waitText(300) }));

  // The same answer to a GET is not Nginx's limit either: no retry
  reply(json(429, { error: MSG_TOO_MANY_LOGINS, retryAfter: 60 }));
  const g = await getJson('/api/auth/state').then(
    () => assert.fail('should fail'),
    (err: unknown) => err,
  );
  assert.equal(calls.length, 2);
  assert.deepEqual(pauses, []);
  assert.ok(g instanceof ApiError && g.kind === 'http' && g.retryAfter === 60);
});

test('v1.3: a GET retries a 502 or a lost connection (3 tries, 1 s then 2 s) and then fails with the last error', async () => {
  const gone = json(502, { error: '后端暂时连不上，请稍后刷新页面再试。' });
  reply(gone, gone, gone);
  const bad = await getJson('/api/bank').then(
    () => assert.fail('should fail'),
    (err: unknown) => err,
  );
  assert.ok(bad instanceof ApiError && bad.kind === 'http' && bad.status === 502);
  assert.equal(calls.length, 3);
  assert.deepEqual(pauses, [1000, 2000]);

  calls = [];
  pauses = [];
  reply();
  const down = await getJson('/api/bank').then(
    () => assert.fail('should fail'),
    (err: unknown) => err,
  );
  assert.ok(down instanceof ApiError && down.kind === 'network');
  assert.equal(calls.length, 3);
  assert.deepEqual(pauses, [1000, 2000]);
});

// A time limit per try (v0.7.5, the System log's poll reads): a read that hangs fails like a lost connection, so the page
// shows the error and backs off instead of waiting for the network to give up.
const aborted = (): Error => Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' });

test('a GET with a time limit and no answer fails with kind "network"', async () => {
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), method: init?.method ?? 'GET' });
    return new Promise((_, reject) => {
      const signal = init?.signal;
      assert.ok(signal, 'the try carries an abort signal');
      signal.addEventListener('abort', () => reject(aborted()));
    });
  }) as typeof fetch;
  const started = Date.now();
  const e = await getJson('/api/logs?after=3', { timeoutMs: 30 }).then(
    () => assert.fail('should fail'),
    (err: unknown) => err,
  );
  assert.ok(e instanceof ApiError && e.kind === 'network', String(e));
  assert.ok(Date.now() - started < 5000);
  assert.equal(calls.length, 3, 'v1.3: a cut-off read is tried again (3 tries in all)');
  assert.deepEqual(pauses, [1000, 2000]);
});

test('a body that stalls past the time limit is a lost connection too, not "unexpected"', async () => {
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), method: init?.method ?? 'GET' });
    const signal = init?.signal;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('{"lines":['));
        signal?.addEventListener('abort', () => c.error(aborted()));
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  const e = await getJson('/api/logs', { timeoutMs: 30 }).then(
    () => assert.fail('should fail'),
    (err: unknown) => err,
  );
  assert.ok(e instanceof ApiError && e.kind === 'network', String(e));
});

test('the time limit is per try: the wait before a retry does not count, and a quick answer is not cut off', async () => {
  setRetryPause((ms) => {
    pauses.push(ms);
    return new Promise((resolve) => setTimeout(resolve, 60));
  });
  reply(nginx429(), json(200, { lines: [] }));
  const ok = await getJson<{ lines: unknown[] }>('/api/logs', { timeoutMs: 40 });
  assert.deepEqual(ok.lines, []);
  assert.equal(calls.length, 2);
  assert.deepEqual(pauses, [1000]);
});

test('without a time limit no abort signal is added', async () => {
  let signal: AbortSignal | null | undefined = null;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    signal = init?.signal;
    return json(200, {})();
  }) as typeof fetch;
  await getJson('/api/bank');
  assert.equal(signal, undefined);
});

/** A connection that is dead: nothing ever comes back, only the time limit ends a try */
function deadLine(): void {
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), method: init?.method ?? 'GET' });
    return new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(aborted())));
  }) as typeof fetch;
}
const turns = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };

test('v3.8: saving a result on a dead connection: three tries of 30 s, then it has failed; once = one try', async (ctx) => {
  const { submitAttempt } = await import('./progress.ts');
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  deadLine();
  for (const [once, tries] of [[false, 3], [true, 1]] as const) {
    calls.length = 0;
    let e: unknown = null;
    submitAttempt({ results: [], sheets: [], mode: 'all', seconds: 1 }, once).catch((x: unknown) => { e = x; });
    for (let i = 1; i <= tries; i++) {
      assert.deepEqual([calls.length, e], [i, null]);
      ctx.mock.timers.tick(30_000);
      await turns();
    }
    assert.ok(e instanceof ApiError && e.kind === 'network', String(e));
    assert.equal(calls.length, tries);
  }
});

test('v3.8: the question banks: the answer must begin within 15 s, its body may take longer on a slow line', async (ctx) => {
  const { fetchBank } = await import('./bank.ts');
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  deadLine();
  let e: unknown = null;
  fetchBank().catch((x: unknown) => { e = x; });
  for (let i = 0; i < 3; i++) {
    ctx.mock.timers.tick(15_000);
    await turns();
  }
  assert.ok(e instanceof ApiError && e.kind === 'network', String(e));
  let finish: () => void = () => {};
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => new Response(new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode('{"questions":['));
      init?.signal?.addEventListener('abort', () => c.error(aborted()));
      finish = () => {
        c.enqueue(new TextEncoder().encode(']}'));
        c.close();
      };
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  const slow = fetchBank();
  await turns();
  ctx.mock.timers.tick(90_000);
  await turns();
  finish();
  assert.deepEqual((await slow).questions, []);
});

// ---------------------------------------------------------------- v0.8: the AI routes and the streamed answer

/** A 200 event stream whose body arrives in the given chunks (bytes, so a character can be split) */
const sse = (...chunks: Array<string | Uint8Array>) => (): Response =>
  new Response(new ReadableStream<Uint8Array>({
    start(c) {
      for (const ch of chunks) c.enqueue(typeof ch === 'string' ? new TextEncoder().encode(ch) : ch);
      c.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });

async function collect(path: string, body: unknown, opts: { signal?: AbortSignal; idleMs?: number } = {}): Promise<{ events: StreamEvent[]; error: unknown }> {
  const events: StreamEvent[] = [];
  try {
    await postStream(path, body, { ...opts, onEvent: (ev) => events.push(ev) });
    return { events, error: null };
  } catch (e) {
    return { events, error: e };
  }
}

test('postStream delivers the events of a stream (JSON data, split chunks, a character split between chunks)', async () => {
  const text = new TextEncoder().encode('event: delta\ndata: {"text":"漢字"}\n\n');
  // (byte 29 is inside 漢: "event: delta\n" is 13 bytes, 'data: {"text":"' 15 more)
  reply(sse(
    'event: start\r\ndata: {"chatId":3,"assistantMessageId":8}\r\n\r\n: keep-alive\n\n',
    text.slice(0, 29), text.slice(29),
    'event: done\ndata: {"status":"done","truncated":false}\n\n',
  ));
  const { events, error } = await collect('/api/ai/send', { chatId: null, text: 'Hello' });
  assert.equal(error, null);
  assert.deepEqual(events, [
    { event: 'start', data: { chatId: 3, assistantMessageId: 8 } },
    { event: 'delta', data: { text: '漢字' } },
    { event: 'done', data: { status: 'done', truncated: false } },
  ]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, 'POST');
});

test("postStream: Nginx's 429 is 'tooMany' at once, never retried", async () => {
  reply(nginx429('1'), sse('data: {}\n\n'));
  const { error } = await collect('/api/ai/send', { chatId: null, text: 'x' });
  assert.ok(isTooManyRequests(error));
  assert.equal(calls.length, 1);
  assert.deepEqual(pauses, []);
});

test('postStream: an error JSON before the stream carries its code, field and limit; 401 goes to the auth handler', async () => {
  const problems: AuthProblem[] = [];
  setAuthHandler((p) => problems.push(p));
  try {
    reply(json(409, { error: '上一个回答还在生成，请等它结束或按停止。', code: 'ai.busy' }));
    let r = await collect('/api/ai/send', { chatId: 1, text: 'x' });
    assert.ok(r.error instanceof ApiError && r.error.status === 409 && r.error.code === 'ai.busy');
    assert.equal(errorText(r.error), 'An answer is still being written. Wait for it or press Stop.');

    reply(json(400, { error: '消息太长了（最多 20000 个字符）。', code: 'ai.tooLong', limit: 20000 }));
    r = await collect('/api/ai/send', { chatId: 1, text: 'x' });
    assert.ok(r.error instanceof ApiError && r.error.limit === 20000);
    assert.equal(errorText(r.error), 'The message is too long (at most 20,000 characters).');

    reply(json(401, { error: '请先登录。', code: 'auth.signin' }));
    r = await collect('/api/ai/send', { chatId: 1, text: 'x' });
    assert.ok(r.error instanceof ApiError && r.error.status === 401);
    assert.deepEqual(problems, ['signin']);

    // The password change: by code (the text alone was enough before; both work)
    reply(json(403, { error: 'something else', code: 'auth.password' }));
    r = await collect('/api/ai/send', { chatId: 1, text: 'x' });
    assert.deepEqual(problems, ['signin', 'password']);
  } finally {
    setAuthHandler(() => {});
  }
});

test('JSON errors of the AI routes: code and field; the guard and the texts in three languages', async () => {
  reply(json(400, { error: '密钥格式不对：只能是 1–400 个可见的英文字符，不能有空格。', code: 'ai.badKey', field: 'gatewayKey' }));
  const e = await postJson('/api/ai/admin/settings', { gatewayKey: 'a b' }).then(() => assert.fail('should fail'), (err: unknown) => err);
  assert.ok(e instanceof ApiError);
  assert.equal(e.code, 'ai.badKey');
  assert.equal(e.field, 'gatewayKey');
  assert.equal(errorText(e), 'The key format is invalid: 1–400 visible ASCII characters, no spaces.');
  setUiLang('zh');
  assert.equal(errorText(e), '密钥格式无效：1–400 个可见 ASCII 字符，不含空格。');
  setUiLang('ja');
  assert.equal(errorText(e), 'キーの形式が無効です（空白を含まない 1〜400 文字の表示可能な ASCII）。');
  setUiLang('en');

  reply(json(403, { error: '被拒绝：这个请求的 Host 或 Origin 不在允许的列表里，请检查 XEXAM_ALLOWED_HOSTS 和 XEXAM_ALLOWED_ORIGINS。', code: 'auth.guard' }));
  const g = await getJson('/api/ai/status').then(() => assert.fail('should fail'), (err: unknown) => err);
  assert.ok(g instanceof ApiError && g.code === 'auth.guard');
  assert.match(errorText(g), /XEXAM_ALLOWED_HOSTS/);
  assert.match(errorText(g), /^Refused/);

  // An upstream code and a code the catalog does not know
  reply(json(502, { error: 'AI 服务商拒绝了这个密钥。', code: 'ai.up.auth' }));
  const up = await postJson('/api/ai/admin/verify', {}).then(() => assert.fail('should fail'), (err: unknown) => err);
  assert.equal(errorText(up), 'The AI provider rejected the key.');
});

test('a 5xx without JSON on /api/ai/ is "ai.unavailable"; elsewhere it stays a plain status error', async () => {
  const bad502 = (): Response => new Response('<html>502 Bad Gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } });
  reply(bad502, bad502, bad502);
  const e = await getJson('/api/ai/status').then(() => assert.fail('should fail'), (err: unknown) => err);
  assert.ok(e instanceof ApiError && e.kind === 'status' && e.status === 502 && e.code === 'ai.unavailable');
  assert.equal(errorText(e), 'AI is not available right now. Try again later or ask an administrator.');

  reply(() => new Response('<html>502</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }));
  const s = await collect('/api/ai/send', { chatId: null, text: 'x' });
  assert.ok(s.error instanceof ApiError && s.error.code === 'ai.unavailable');

  reply(bad502, bad502, bad502);
  const other = await getJson('/api/bank').then(() => assert.fail('should fail'), (err: unknown) => err);
  assert.ok(other instanceof ApiError && other.code === undefined);
});

test('postStream: aborting rejects with an AbortError; a read error that is not an abort is "network"', async () => {
  const ctrl = new AbortController();
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const signal = init?.signal;
    return new Response(new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new TextEncoder().encode('event: start\ndata: {"chatId":1,"assistantMessageId":2}\n\n'));
        signal?.addEventListener('abort', () => c.error(aborted()));
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }) as typeof fetch;
  const run = collect('/api/ai/send', { chatId: null, text: 'x' }, { signal: ctrl.signal });
  await new Promise((r) => setTimeout(r, 20));
  ctrl.abort();
  const r = await run;
  assert.equal(r.events.length, 1);
  assert.ok(isAbortError(r.error), String(r.error));

  globalThis.fetch = (async (): Promise<Response> => new Response(new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode('event: delta\ndata: {"text":"a"}\n\n'));
      setTimeout(() => c.error(new TypeError('network connection lost')), 5);
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })) as typeof fetch;
  const lost = await collect('/api/ai/send', { chatId: null, text: 'x' });
  assert.equal(lost.events.length, 1);
  assert.ok(lost.error instanceof ApiError && lost.error.kind === 'network', String(lost.error));
});

test('v3.8: a stream that goes silent is a lost connection; keep-alive comments keep it open; an abort stays an abort', async () => {
  const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
  const streamOf = (feed: (c: ReadableStreamDefaultController<Uint8Array>) => void) => (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
    new Response(new ReadableStream<Uint8Array>({
      start(c) {
        init?.signal?.addEventListener('abort', () => c.error(aborted()));
        feed(c);
      },
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } })) as typeof fetch;

  globalThis.fetch = streamOf((c) => c.enqueue(bytes('event: delta\ndata: {"text":"a"}\n\n')));
  const silent = await collect('/api/ai/send', {}, { idleMs: 40 });
  assert.equal(silent.events.length, 1);
  assert.ok(silent.error instanceof ApiError && silent.error.kind === 'network', String(silent.error));

  globalThis.fetch = streamOf((c) => {
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      if (n < 8) {
        c.enqueue(bytes(': keep-alive\n\n'));
        return;
      }
      clearInterval(timer);
      c.enqueue(bytes('event: done\ndata: {}\n\n'));
      c.close();
    }, 50);
  });
  const slow = await collect('/api/ai/send', {}, { idleMs: 300 });
  assert.equal(slow.error, null, 'open for longer than the limit, but never silent for so long');
  assert.deepEqual(slow.events.map((e) => e.event), ['done']);

  const ctrl = new AbortController();
  globalThis.fetch = streamOf(() => {});
  setTimeout(() => ctrl.abort(), 20);
  assert.ok(isAbortError((await collect('/api/ai/send', {}, { signal: ctrl.signal, idleMs: 5000 })).error));
});

test('postStream: data that is not JSON, or a 200 that is not an event stream, is "unexpected"', async () => {
  reply(sse('event: delta\ndata: not json\n\n'));
  const bad = await collect('/api/ai/send', { chatId: null, text: 'x' });
  assert.ok(bad.error instanceof ApiError && bad.error.kind === 'unexpected');
  reply(json(200, { ok: true }));
  const plain = await collect('/api/ai/send', { chatId: null, text: 'x' });
  assert.ok(plain.error instanceof ApiError && plain.error.kind === 'unexpected');
});

test('postStream sends JSON and asks for an event stream', async () => {
  let seen: RequestInit | undefined;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    seen = init;
    return sse('event: done\ndata: {"status":"done"}\n\n')();
  }) as typeof fetch;
  await postStream('/api/ai/retry', { chatId: 4 }, { onEvent: () => {} });
  assert.equal(seen?.method, 'POST');
  assert.equal(seen?.credentials, 'same-origin');
  assert.equal(seen?.body, '{"chatId":4}');
  const headers = seen?.headers as Record<string, string>;
  assert.equal(headers['Content-Type'], 'application/json');
  assert.equal(headers.Accept, 'text/event-stream');
});

// ---------------------------------------------------------------- v0.9: study answers

const KEY32 = '0123456789abcdef0123456789abcdef';
const savedJson = { chatId: 3, latest: null, lastGood: null };

test('the saved study lookups ask the exact URL (this order, nothing percent-encoded)', async () => {
  reply(json(200, savedJson), json(200, savedJson), json(200, savedJson), json(200, savedJson));
  await fetchStudySaved({ mode: 'practice', key: KEY32, source: 'result', question: 'q_1-A', kind: 'explain' });
  await fetchStudySaved({ mode: 'exam', record: 7, source: 'result', question: 'q_1-A', kind: 'explain' });
  await fetchStudySaved({ mode: 'practice', key: KEY32, source: 'practice', question: 'q9', kind: 'hint' });
  const parsed = await fetchSummarySaved({ record: 42, at: '202611112158' });
  assert.deepEqual(calls.map((c) => c.url), [
    `/api/ai/study/saved?mode=practice&key=${KEY32}&source=result&question=q_1-A&kind=explain`,
    '/api/ai/study/saved?mode=exam&record=7&source=result&question=q_1-A&kind=explain',
    `/api/ai/study/saved?mode=practice&key=${KEY32}&source=practice&question=q9&kind=hint`,
    '/api/ai/summary/saved?record=42&at=202611112158',
  ]);
  for (const c of calls) assert.ok(!c.url.includes('%'), c.url);
  assert.deepEqual(parsed, { chatId: 3, chatTitle: null, latest: null, lastGood: null });
});

test('the study and summary asks are POSTs of JSON streamed as events; stopChat always names the chat', async () => {
  const seen: Array<{ url: string; body: unknown }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    seen.push({ url: String(input), body: init?.body ? JSON.parse(String(init.body)) : null });
    return String(input).endsWith('/stop')
      ? json(200, { ok: true, stopped: true })()
      : sse('event: done\ndata: {"status":"done"}\n\n')();
  }) as typeof fetch;
  const body = { kind: 'hint', mode: 'practice', questionId: 'q1', no: 2, qlang: 'en', lang: 'en', source: 'practice', key: KEY32, startedAt: 1700000000 } as const;
  await askStudyStream(body, { onEvent: () => {} });
  const events: StreamEvent[] = [];
  await studyTransport.askSummary({ recordId: 5, lang: 'zh-CN' }, new AbortController().signal, (ev) => events.push(ev));
  await studyTransport.stopChat(12);
  assert.deepEqual(seen.map((x) => x.url), ['/api/ai/study/ask', '/api/ai/summary/ask', '/api/ai/stop']);
  assert.deepEqual(seen[1]?.body, { recordId: 5, lang: 'zh-CN' });
  assert.deepEqual(seen[2]?.body, { chatId: 12 });
  assert.equal(events.length, 1);
});

test('a 409 ai.busy keeps the running answer (an object, or null) on the ApiError', async () => {
  const running = { chatId: 3, messageId: 9, chatKind: 'practice', kind: 'hint', questionId: 'q1', questionNo: 2, source: 'practice', recordId: null };
  reply(json(409, { error: 'busy', code: 'ai.busy', running }), json(409, { error: 'busy', code: 'ai.busy', running: null }), json(409, { error: 'busy', code: 'ai.busy' }), json(409, { error: 'busy', code: 'ai.busy', running: 'x' }));
  const errs: ApiError[] = [];
  for (let i = 0; i < 4; i += 1) {
    try {
      await postJson('/api/ai/study/ask', {});
    } catch (e) {
      errs.push(e as ApiError);
    }
  }
  assert.deepEqual(errs[0]?.running, running);
  assert.equal(errs[1]?.running, null);
  assert.equal(errs[2]?.running, undefined);
  assert.equal(errs[3]?.running, undefined);
});

// v1.0: the AI request caps. A 429 with code ai.callLimit and `retryAfter` is a server refusal (never retried, never "too many
// requests"); cap / limit / retryAt are parsed into ApiError.quota only when they are all valid.
test('a 429 ai.callLimit carries its quota, is not retried and is not Nginx\'s limit', async () => {
  const body = { error: '你的 AI 请求额度已用完（每小时 20 次）', code: 'ai.callLimit', cap: 'hour', limit: 20, retryAt: 1762950300, retryAfter: 712 };
  reply(json(429, body, { 'Retry-After': '712' }), json(200, {}));
  const g = await getJson('/api/ai/status').then(() => assert.fail('should fail'), (err: unknown) => err);
  assert.ok(g instanceof ApiError && g.kind === 'http' && g.status === 429 && g.code === 'ai.callLimit');
  assert.equal(g.retryAfter, 712);
  assert.deepEqual(g.quota, { cap: 'hour', limit: 20, retryAt: 1762950300 });
  assert.equal(calls.length, 1, 'no automatic retry');
  assert.equal(isTooManyRequests(g), false);
  assert.match(errorText(g), /\(20 per hour\)/);

  reply(json(429, body, { 'Retry-After': '712' }));
  const r = await collect('/api/ai/send', { chatId: 1, text: 'x' });
  assert.ok(r.error instanceof ApiError && r.error.quota?.cap === 'hour' && r.error.status === 429);
});

test('quota is only parsed for ai.callLimit and only when cap, limit and retryAt are valid', async () => {
  const cases: Array<[Record<string, unknown>, boolean]> = [
    [{ code: 'ai.callLimit', cap: 'day', limit: 100, retryAt: 1762950300, retryAfter: 5 }, true],
    [{ code: 'ai.callLimit', cap: 'week', limit: 100, retryAt: 1762950300, retryAfter: 5 }, false],
    [{ code: 'ai.callLimit', cap: 'day', limit: '100', retryAt: 1762950300, retryAfter: 5 }, false],
    [{ code: 'ai.callLimit', cap: 'day', limit: 100, retryAfter: 5 }, false],
    [{ code: 'ai.callLimit', cap: 'day', limit: 100, retryAt: -1, retryAfter: 5 }, false],
    [{ code: 'ai.busy', cap: 'day', limit: 100, retryAt: 1762950300, retryAfter: 5 }, false],
  ];
  for (const [b, ok] of cases) {
    reply(json(429, { error: 'x', ...b }));
    const e = await postJson('/api/ai/send', {}).then(() => assert.fail('should fail'), (err: unknown) => err);
    assert.ok(e instanceof ApiError);
    assert.equal(e.quota !== undefined, ok, JSON.stringify(b));
  }
});

// ---------------------------------------------------------------- v1.3: transient failures (IMPROVE A1 / A6)

import { isTransient, retryPlan } from './client.ts';
import { submitAttempt } from './progress.ts';

const gateway = (status: number, body?: unknown) => (): Response =>
  body === undefined
    ? new Response('<html>bad gateway</html>', { status, headers: { 'Content-Type': 'text/html' } })
    : new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const lost = () => (): Response => { throw new TypeError('Failed to fetch'); };

test('retryPlan: GET / HEAD 1 s then 2 s, POST /api/attempt 1 s then 3 s, any other POST once', () => {
  assert.deepEqual(retryPlan('GET', '/api/bank'), { tries: 3, waits: [1, 2] });
  assert.deepEqual(retryPlan('head', '/api/bank'), { tries: 3, waits: [1, 2] });
  assert.deepEqual(retryPlan('POST', '/api/attempt'), { tries: 3, waits: [1, 3] });
  assert.deepEqual(retryPlan('POST', '/api/ai/send'), { tries: 1, waits: [] });
  assert.deepEqual(retryPlan('POST', '/api/attempt/x'), { tries: 1, waits: [] });
});

test('isTransient: connection loss and 502 / 503 / 504 only; a coded backend answer is final', () => {
  assert.equal(isTransient(new ApiError('network')), true);
  assert.equal(isTransient(new ApiError('status', 502)), true);
  assert.equal(isTransient(new ApiError('status', 504)), true);
  assert.equal(isTransient(new ApiError('status', 500)), false);
  assert.equal(isTransient(new ApiError('status', 404)), false);
  assert.equal(isTransient(new ApiError('http', 503, 'x', null, { code: 'net.backendDown' })), true);
  assert.equal(isTransient(new ApiError('http', 503, 'x', null, { code: 'ai.serviceOff' })), false);
  assert.equal(isTransient(new Error('plain')), false);
});

test('a GET retries a lost connection and a 502 / 503 / 504 (waits 1 s, 2 s) and then succeeds', async () => {
  reply(lost(), gateway(502), json(200, { ok: 1 }));
  assert.deepEqual(await getJson('/api/bank'), { ok: 1 });
  assert.equal(calls.length, 3);
  assert.deepEqual(pauses, [1000, 2000]);
});

test('a GET that keeps failing gives up after 3 tries with the last error', async () => {
  reply(gateway(503), gateway(503), gateway(503), json(200, {}));
  await assert.rejects(() => getJson('/api/bank'), (e: unknown) => e instanceof ApiError && e.status === 503);
  assert.equal(calls.length, 3);
});

test('a GET does not retry a 500, a 404 or a 401', async () => {
  reply(gateway(500), json(200, {}));
  await assert.rejects(() => getJson('/api/bank'));
  assert.equal(calls.length, 1);
});

test('a POST is never retried, except /api/attempt (1 s, 3 s)', async () => {
  reply(lost(), json(200, {}));
  await assert.rejects(() => postJson('/api/records/delete', { id: 1 }));
  assert.equal(calls.length, 1);
  calls = [];
  pauses = [];
  reply(lost(), gateway(504), json(200, { history: [] }));
  await submitAttempt({ results: [], sheets: [], mode: 'all', seconds: 1 });
  assert.equal(calls.length, 3);
  assert.deepEqual(pauses, [1000, 3000]);
});

test('a 401 with code auth.expired reports "expired", any other 401 "signin"', async () => {
  const seen: AuthProblem[] = [];
  setAuthHandler((p) => seen.push(p));
  reply(json(401, { error: 'x', code: 'auth.expired' }));
  await assert.rejects(() => getJson('/api/progress'));
  reply(json(401, { error: 'x' }));
  await assert.rejects(() => getJson('/api/progress'));
  assert.deepEqual(seen, ['expired', 'signin']);
});
