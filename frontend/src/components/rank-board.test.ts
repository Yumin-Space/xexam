// v3.8: the leaderboard's label places are searched once per width and content, not on every redraw of Home.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { installFakeDom } from '../utils/fake-dom.ts';

registerHooks({
  load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)),
});
installFakeDom();
const { layoutOf } = await import('./rank-board.ts');

const board = (name: string) => [40, 30, 22].map((value, i) => ({ value, tag: String(i + 1), name: `${i + 1}  ${i ? 'Demo' : name}`, sub: `${value} correct`, self: false }));

test('the same board at the same width is laid out once; a name, a number or the width makes a new one', () => {
  const first = layoutOf(board('Ann'), 334, 200);
  assert.equal(layoutOf(board('Ann'), 334, 200), first);
  assert.notEqual(layoutOf(board('Bea'), 334, 200), first);
  assert.equal(layoutOf(board('Ann'), 334, 200), first, 'the guessed and the real width stay both');
  assert.notEqual(layoutOf(board('Ann'), 508, 200), first);
});
