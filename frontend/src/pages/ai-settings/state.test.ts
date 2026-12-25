// AI settings: signing out forgets every half-done choice of the page. Made-up names only.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({
  load: (url, ctx, next) => (url.endsWith('/state/actions.ts')
    ? { format: 'module', source: 'export const render = () => {};', shortCircuit: true }
    : next(url, ctx)),
});

const { A, connTurns, resetState } = await import('./state.ts');

test('signed out while a picked model waits for its test: nothing of the pick is left for the next sign-in', async () => {
  const ref = { connectionId: 1, model: 'demo-chat-small' };
  let end = (): void => {};
  const first = connTurns.run(1, () => new Promise<void>((r) => { end = r; }));
  A.slotBusy.hint = true;
  A.picking.hint = ref;
  A.enableChoice = '1|demo-chat-small';
  A.enableByHand = true;
  const waiting = connTurns.run(1, async () => 'tested');
  resetState();
  end();
  await first;
  assert.equal(await waiting, null, 'the test never runs');
  assert.deepEqual([A.slotBusy, A.picking, A.enableChoice, A.enableByHand], [{}, {}, '', false]);
});
