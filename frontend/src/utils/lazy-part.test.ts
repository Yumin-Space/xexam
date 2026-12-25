// A part of the app that is fetched when it is needed (utils/lazy-part.ts).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { lazyPart } from './lazy-part.ts';

const soon = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

/** A loader whose answers the test gives, one after the other */
function fake(): { load: () => Promise<string>; calls: () => number; ok: () => Promise<void>; fail: () => Promise<void> } {
  let calls = 0;
  let end: { ok: (v: string) => void; fail: (e: Error) => void } | null = null;
  return {
    load: () => new Promise((ok, fail) => { calls += 1; end = { ok, fail }; }),
    calls: () => calls,
    ok: () => { end?.ok('page'); return soon(); },
    fail: () => { end?.fail(new Error('gone')); return soon(); },
  };
}

test('the first use fetches it once, says when it is there, and then it stays', async () => {
  const f = fake();
  let drawn = 0;
  const p = lazyPart(f.load, () => { drawn += 1; });
  assert.equal(p.get(), null);
  assert.equal(p.get(), null);
  assert.equal(f.calls(), 1);
  await f.ok();
  assert.equal(drawn, 1);
  assert.equal(p.get(), 'page');
  p.prefetch();
  p.retry();
  assert.equal(f.calls(), 1);
  assert.equal(drawn, 1);
});

test('a failure stays until "try again" or until the page is opened anew', async () => {
  const f = fake();
  let drawn = 0;
  const p = lazyPart(f.load, () => { drawn += 1; });
  p.get();
  await f.fail();
  assert.equal(drawn, 1);
  assert.equal(p.failed(), true);
  assert.equal(p.get(), null, 'a redraw does not ask again');
  assert.equal(f.calls(), 1);
  p.retry();
  assert.equal(p.failed(), false);
  await f.fail();
  assert.equal(p.failed(), true);
  p.forget();
  assert.equal(p.get(), null);
  assert.equal(f.calls(), 3);
  await f.ok();
  assert.equal(p.get(), 'page');
});

test('fetched ahead: no redraw, a failure says nothing; a page opened meanwhile waits for the same request', async () => {
  const f = fake();
  let drawn = 0;
  const p = lazyPart(f.load, () => { drawn += 1; });
  p.prefetch();
  await f.fail();
  assert.equal(p.failed(), false);
  assert.equal(drawn, 0);
  p.prefetch();
  assert.equal(p.get(), null);
  assert.equal(f.calls(), 2);
  await f.ok();
  assert.equal(drawn, 1);
  assert.equal(p.get(), 'page');
});

test('the build makes one stylesheet: a part that is tried again could come without styles of its own', () => {
  const config = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
  assert.match(config, /^\s*cssCodeSplit: false,/m);
});
