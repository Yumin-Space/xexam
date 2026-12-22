import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createLatest, createPoller } from './ai-reads.ts';

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

describe('createLatest', () => {
  it('only the newest read counts, and none after cancel', () => {
    const l = createLatest();
    const a = l.begin();
    assert.equal(a(), true);
    const b = l.begin();
    assert.deepEqual([a(), b()], [false, true]);
    l.cancel();
    assert.equal(b(), false);
  });
});

/** A page showing chat `shown`; reads are answered by hand */
function page() {
  const st = { shown: 1, gone: [] as number[], got: [] as string[], again: true };
  const reads: Array<{ id: number; ok: (v: string) => void; fail: (e: unknown) => void }> = [];
  const timers = new Map<number, () => void>();
  let next = 1;
  const poller = createPoller<string>({
    setTimer: (fn) => { timers.set(next, fn); return next++; },
    clearTimer: (h) => { timers.delete(h as number); },
    ms: 2000,
    read: (id) => new Promise((ok, fail) => { reads.push({ id, ok, fail }); }),
    wanted: (id) => st.shown === id,
    got: (id, d) => { st.got.push(`${id}:${d}`); return st.again; },
    failed: (id, e) => {
      if (e !== 404) return true;
      st.gone.push(id);
      return false;
    },
  });
  const fire = (): void => {
    const [id, fn] = [...timers.entries()][0]!;
    timers.delete(id);
    fn();
  };
  return { st, reads, timers, poller, fire };
}

describe('createPoller', () => {
  it('reads at once, then after every answer, until the answer says it is over', async () => {
    const p = page();
    p.poller.start(1);
    p.poller.start(1);
    assert.equal(p.reads.length, 1);
    p.reads[0]!.ok('a');
    await tick();
    assert.equal(p.timers.size, 1);
    p.fire();
    p.st.again = false;
    p.reads[1]!.ok('b');
    await tick();
    assert.deepEqual([p.st.got, p.timers.size, p.poller.active()], [['1:a', '1:b'], 0, false]);
  });
  it('a late 404 of the chat before does not touch the open one, which is still polled', async () => {
    const p = page();
    p.poller.start(1);
    p.poller.stop();
    p.st.shown = 2;
    p.poller.start(2);
    p.reads[0]!.fail(404);
    await tick();
    assert.deepEqual([p.st.gone, p.poller.active()], [[], true]);
    p.reads[1]!.ok('x');
    await tick();
    assert.deepEqual([p.st.got, p.timers.size], [['2:x'], 1]);
  });
  it('a late network error, or a late answer, starts no second loop', async () => {
    for (const late of ['error', 'answer', 'sameChat']) {
      const p = page();
      p.poller.start(1);
      p.poller.stop();
      const now = late === 'sameChat' ? 1 : 2;
      p.st.shown = now;
      p.poller.start(now);
      if (late === 'error') p.reads[0]!.fail(new Error('offline'));
      else p.reads[0]!.ok('old');
      await tick();
      assert.deepEqual([p.timers.size, p.st.got], [0, []], late);
      p.reads[1]!.ok('new');
      await tick();
      assert.equal(p.timers.size, 1, late);
    }
  });
  it('an error of the open chat is tried again; a 404 ends the loop', async () => {
    const p = page();
    p.poller.start(1);
    p.reads[0]!.fail(new Error('offline'));
    await tick();
    assert.equal(p.timers.size, 1);
    p.fire();
    p.reads[1]!.fail(404);
    await tick();
    assert.deepEqual([p.st.gone, p.timers.size, p.poller.active()], [[1], 0, false]);
  });
  it('a chat that is no longer shown ends the loop, and the next start works', async () => {
    const p = page();
    p.poller.start(1);
    p.st.shown = 2;
    p.reads[0]!.ok('late');
    await tick();
    assert.deepEqual([p.st.got, p.poller.active()], [[], false]);
    p.poller.start(2);
    assert.equal(p.reads[1]!.id, 2);
  });
});
