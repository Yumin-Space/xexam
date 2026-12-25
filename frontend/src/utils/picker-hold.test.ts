// A background redraw waits while a list or a calendar of the page may be open (v3.8).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PICK_MS, afterPicker, installPickerHold } from './picker-hold.ts';

const on = new Map<string, (e: unknown) => void>();
(globalThis as Record<string, unknown>).document = { addEventListener: (type: string, fn: (e: unknown) => void) => void on.set(type, fn) };
const field = (tagName: string, picker = true) => {
  const el: Record<string, unknown> = { tagName, isConnected: true };
  el.closest = () => (picker ? el : null);
  return el;
};

test('a draw waits from the press on a list until something is chosen or the focus leaves, a date until the focus leaves', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  installPickerHold();
  let drawn = 0;
  const draw = (): void => { drawn++; };
  const fire = (type: string, target: unknown): void => { on.get(type)!({ target }); ctx.mock.timers.tick(1); };
  afterPicker(draw);
  assert.equal(drawn, 1, 'nothing is open');
  const list = field('SELECT');
  fire('pointerdown', list);
  afterPicker(draw);
  afterPicker(draw);
  assert.equal(drawn, 1);
  fire('change', list);
  assert.equal(drawn, 2, 'once');
  const date = field('INPUT');
  fire('keydown', date);
  afterPicker(draw);
  fire('change', date);
  assert.equal(drawn, 2);
  fire('focusout', date);
  assert.equal(drawn, 3);
  fire('pointerdown', field('BUTTON', false));
  afterPicker(draw);
  assert.equal(drawn, 4);
});

test('it never waits for good: after a while, or when the field is gone from the page', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  let drawn = 0;
  const draw = (): void => { drawn++; };
  const list = field('SELECT');
  on.get('pointerdown')!({ target: list });
  afterPicker(draw);
  ctx.mock.timers.tick(PICK_MS);
  assert.equal(drawn, 1);
  on.get('pointerdown')!({ target: list });
  list.isConnected = false;
  afterPicker(draw);
  assert.equal(drawn, 2);
});
