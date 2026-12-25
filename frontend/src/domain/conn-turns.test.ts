// The tests of one connection wait for each other (AI settings), other connections do not, and a sign-out drops the waiting ones.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTurns } from './conn-turns.ts';

/** A promise ended by hand */
function gate(): { wait: Promise<void>; open: () => void; fail: () => void } {
  let open = (): void => {};
  let fail = (): void => {};
  const wait = new Promise<void>((res, rej) => {
    open = res;
    fail = () => rej(new Error('failed'));
  });
  return { wait, open, fail };
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

test('a second test of the same connection starts when the first one ended, also when that failed', async () => {
  const turns = createTurns();
  const log: string[] = [];
  const g = gate();
  const a = turns.run(1, async () => {
    log.push('a');
    await g.wait;
  });
  const b = turns.run(1, async () => {
    log.push('b');
    return 7;
  });
  const other = turns.run(2, async () => {
    log.push('other');
  });
  await other;
  assert.deepEqual(log, ['a', 'other'], 'another connection does not wait');
  g.fail();
  await assert.rejects(a);
  assert.equal(await b, 7);
  assert.deepEqual(log, ['a', 'other', 'b']);
});

test('after a sign-out a waiting test never runs', async () => {
  const turns = createTurns();
  const g = gate();
  let ran = false;
  const a = turns.run(1, () => g.wait);
  const b = turns.run(1, async () => {
    ran = true;
  });
  await settle();
  turns.clear();
  g.open();
  await a;
  assert.equal(await b, null);
  assert.equal(ran, false);
  assert.equal(await turns.run(1, async () => 3), 3, 'the next account starts fresh');
});
