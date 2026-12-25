import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLICK_WAIT_MS, MAX_HOLD_MS, createPointerHold, isInputEvent } from './pointer-hold.ts';

/** A clock by hand: `go(ms)` runs what is due */
function setup(): { hold: ReturnType<typeof createPointerHold>; go: (ms: number) => void; released: () => number } {
  let now = 0;
  let released = 0;
  let seq = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  const hold = createPointerHold(() => { released += 1; }, {
    set: (fn, ms) => {
      seq += 1;
      due.set(seq, { at: now + ms, fn });
      return seq;
    },
    clear: (id) => { due.delete(id as number); },
  });
  const go = (ms: number): void => {
    now += ms;
    for (const [id, d] of [...due]) if (d.at <= now && due.delete(id)) d.fn();
  };
  return { hold, go, released: () => released };
}

test('held from down to click; the click handlers may draw at once, the waiting draw follows them', () => {
  const s = setup();
  s.hold.down();
  s.go(300);
  assert.equal(s.hold.held(), true);
  s.hold.up();
  assert.equal(s.hold.held(), true, 'the click is still to come');
  s.hold.click();
  assert.equal(s.hold.held(), false);
  assert.equal(s.released(), 0, 'not before the handlers of the click');
  s.go(0);
  assert.equal(s.released(), 1);
  s.go(5000);
  assert.equal(s.released(), 1, 'only once');
});

test('no click after the pointer went up, a cancelled pointer and a lost "up" all end the hold', () => {
  const a = setup();
  a.hold.down();
  a.hold.up();
  a.go(CLICK_WAIT_MS);
  assert.deepEqual([a.hold.held(), a.released()], [false, 1]);

  const b = setup();
  b.hold.down();
  b.hold.cancel();
  assert.deepEqual([b.hold.held(), b.released()], [false, 1]);
  b.hold.cancel();
  assert.equal(b.released(), 1);

  const c = setup();
  c.hold.down();
  c.go(MAX_HOLD_MS);
  assert.deepEqual([c.hold.held(), c.released()], [false, 1]);
});

test('a click by keyboard (no pointer) releases nothing; input events are the person\'s own redraws', () => {
  const s = setup();
  s.hold.click();
  s.go(10);
  assert.equal(s.released(), 0);
  assert.equal(isInputEvent('keydown'), true);
  assert.equal(isInputEvent('mouseup'), true);
  assert.equal(isInputEvent('change'), true);
  assert.equal(isInputEvent('focus'), false);
  assert.equal(isInputEvent(undefined), false);
});

test('a draw asked for during the hold runs once after it, after the page itself; without a hold it runs at once', () => {
  const s = setup();
  const drawn: number[] = [];
  const draw = (): void => { drawn.push(s.released()); };
  s.hold.after(draw);
  assert.deepEqual(drawn, [0]);
  s.hold.down();
  s.hold.after(draw);
  s.hold.after(draw);
  s.hold.up();
  s.hold.click();
  assert.deepEqual(drawn, [0], 'not before the handlers of the click');
  s.go(0);
  assert.deepEqual(drawn, [0, 1]);
  s.hold.down();
  s.hold.cancel();
  assert.deepEqual(drawn, [0, 1], 'nothing waits any more');
});
