// The Excel import routes: the upload (api/upload-xhr.ts, over a fake XHR), the slim confirm and the cancel of one preview.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { ApiError, setAuthHandler, type AuthProblem } from './client.ts';
import { cancelImport, confirmImport, uploadWorkbook } from './import.ts';
import type { XhrLike } from './upload-xhr.ts';

class FakeXhr implements XhrLike {
  sent: { method: string; url: string; headers: Record<string, string>; body: unknown } = { method: '', url: '', headers: {}, body: undefined };
  aborted = false;
  status = 0;
  responseText = '';
  upload: XhrLike['upload'] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  open(m: string, u: string): void { this.sent.method = m; this.sent.url = u; }
  setRequestHeader(n: string, v: string): void { this.sent.headers[n] = v; }
  send(b: unknown): void { this.sent.body = b; }
  abort(): void { this.aborted = true; }
  getResponseHeader(): string | null { return null; }
  answer(status: number, body: string): void {
    this.status = status;
    this.responseText = body;
    this.onload?.();
  }
}

const file = { name: 'Kitchen basics 2.xlsx', size: 3 } as unknown as File;
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  setAuthHandler(() => {});
});

function run(target: 'new' | number = 'new') {
  const x = new FakeXhr();
  const ctrl = new AbortController();
  const progress: number[] = [];
  return { x, ctrl, progress, p: uploadWorkbook(file, target, (a, b) => progress.push(a / b), ctrl.signal, () => x) };
}

test('the workbook goes out as raw bytes with its name and target; the preview comes back', async () => {
  const { x, p, progress } = run(7);
  assert.deepEqual(x.sent, {
    method: 'POST', url: '/api/upload', body: file,
    headers: { 'Content-Type': 'application/octet-stream', 'X-Filename': 'Kitchen%20basics%202.xlsx', 'X-Bank-Target': '7' },
  });
  x.upload.onprogress?.({ loaded: 1, total: 4, lengthComputable: true });
  x.upload.onprogress?.({ loaded: 9, total: 0, lengthComputable: false });
  assert.deepEqual(progress, [0.25]);
  x.answer(200, JSON.stringify({ filename: file.name, token: 'abc', sheets: [] }));
  assert.equal((await p).token, 'abc');
});

test('stopping aborts the request; refusals, a lost connection and a foreign page keep their kinds', async () => {
  const a = run();
  a.ctrl.abort();
  await assert.rejects(a.p, (e: Error) => e.name === 'AbortError');
  assert.equal(a.x.aborted, true);

  const b = run();
  b.x.answer(413, JSON.stringify({ error: '文件太大了' }));
  await assert.rejects(b.p, (e: unknown) => e instanceof ApiError && e.kind === 'http' && e.status === 413 && e.serverMessage === '文件太大了');

  const c = run();
  c.x.onerror?.();
  await assert.rejects(c.p, (e: unknown) => e instanceof ApiError && e.kind === 'network');

  const seen: AuthProblem[] = [];
  setAuthHandler((x) => seen.push(x));
  const d = run();
  d.x.answer(401, JSON.stringify({ error: '请先登录。' }));
  await assert.rejects(d.p, (e: unknown) => e instanceof ApiError && e.status === 401);
  assert.deepEqual(seen, ['signin']);

  for (const body of ['<html>', '{"filename":"x"}', 'null']) {
    const f = run();
    f.x.answer(200, body);
    await assert.rejects(f.p, (e: unknown) => e instanceof ApiError && e.kind === 'unexpected', body);
  }
});

test('the confirm asks for the slim answer; a cancel names its preview', async () => {
  const sent: Array<[string, unknown]> = [];
  globalThis.fetch = (async (path: string, init: RequestInit) => {
    sent.push([path, JSON.parse(String(init.body))]);
    return new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  await confirmImport('t1');
  await confirmImport('t2', 5);
  await cancelImport('t3');
  assert.deepEqual(sent, [
    ['/api/import/confirm', { token: 't1', slim: true }],
    ['/api/import/confirm', { token: 't2', categoryId: 5, slim: true }],
    ['/api/import/cancel', { token: 't3' }],
  ]);
});
