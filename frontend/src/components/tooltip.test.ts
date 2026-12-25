// The hold tip of a text field: a tap into it shows nothing (the tip would cover the page while one types), the mouse and the
// keyboard still get it. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

registerHooks({
  load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)),
});
installFakeDom();
const { holdTip } = await import('./tooltip.ts');

/** A focused text field always matches :focus-visible, whatever brought the focus */
class Field extends FakeEl {
  override matches(sel: string): boolean {
    return sel === ':focus-visible' ? page.activeElement === this : super.matches(sel);
  }
}
const field = new Field('input');
const other = new FakeEl('button');
page.body.append(field, other);
holdTip(field as unknown as HTMLElement, 'What it means');
const shown = (): boolean => page.querySelector('.hold-tip')?.classList.contains('hold-tip-on') === true;
const focus = (): void => { field.focus(); fire(field, 'focus'); };
const leave = (): void => { other.focus(); fire(field, 'blur'); };

test('a tap into the field, and the focus the page gives it after a tap on a button, show no tip', () => {
  fire(field, 'pointerdown', { pointerType: 'touch', clientX: 0, clientY: 0 });
  focus();
  assert.equal(shown(), false);
  fire(field, 'pointerup', { pointerType: 'touch' });
  leave();
  fire(other, 'pointerdown', { pointerType: 'touch' });
  focus();
  assert.equal(shown(), false);
  leave();
});

test('Tab into the field shows it, leaving hides it; so does the mouse over it', () => {
  fire(other, 'keydown', { key: 'Tab' });
  focus();
  assert.equal(shown(), true);
  leave();
  assert.equal(shown(), false);
  fire(field, 'pointerenter', { pointerType: 'mouse' });
  assert.equal(shown(), true);
  fire(field, 'pointerleave', { pointerType: 'mouse' });
  assert.equal(shown(), false);
});

test('typing on the on-screen keyboard is not a move to the keyboard: a redraw that gives the new field the focus shows no tip', () => {
  fire(field, 'pointerdown', { pointerType: 'touch', clientX: 0, clientY: 0 });
  focus();
  fire(field, 'pointerup', { pointerType: 'touch' });
  fire(field, 'keydown', { key: '4' });
  const redrawn = new Field('input');
  page.body.append(redrawn);
  holdTip(redrawn as unknown as HTMLElement, 'What it means');
  redrawn.focus();
  fire(redrawn, 'focus');
  assert.equal(shown(), false);
  // Tab out and back in: now it is the keyboard
  fire(redrawn, 'keydown', { key: 'Tab' });
  other.focus();
  fire(redrawn, 'blur');
  redrawn.focus();
  fire(redrawn, 'focus');
  assert.equal(shown(), true);
});

test('a key press hides the tip under a resting mouse, also when the page draws the control anew there; moving the mouse shows it again', () => {
  const rest = { pointerType: 'mouse', screenX: 50, screenY: 60 };
  const draw = (): FakeEl => {
    const b = new FakeEl('button');
    page.body.append(b);
    holdTip(b as unknown as HTMLElement, 'Previous');
    return b;
  };
  const prev = draw();
  fire(prev, 'pointerenter', rest);
  fire(prev, 'pointermove', rest);
  assert.equal(shown(), true);
  fire(page.body, 'keydown', { key: 'ArrowRight' });
  assert.equal(shown(), false);
  prev.remove();
  const anew = draw();
  fire(anew, 'pointerenter', rest);
  assert.equal(shown(), false);
  fire(anew, 'pointerleave', rest);
  fire(page.body, 'pointermove', { ...rest, screenY: 200 });
  fire(anew, 'pointerenter', rest);
  assert.equal(shown(), true);
  // drawn anew without a key: the tip of the control that is gone does not stay
  anew.remove();
  fire(page.body, 'pointerover', rest);
  assert.equal(shown(), false);
});
