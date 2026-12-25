// v3.8: which button of a question Enter presses, what a screen reader is told, and a toast that shows above an open dialog.
import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { FakeEl, fire, installFakeDom, page } from './fake-dom.ts';

installFakeDom();
let touch = false;
(globalThis as unknown as Record<string, unknown>).matchMedia = () => ({ matches: touch });
/** What a <dialog> adds to an element */
const create = page.createElement.bind(page);
page.createElement = (tag: string): FakeEl => {
  const el = create(tag);
  if (tag !== 'dialog') return el;
  return Object.assign(el, {
    returnValue: '',
    showModal: () => el.setAttribute('open', ''),
    close(v = '') {
      Object.assign(el, { returnValue: v });
      el.removeAttribute('open');
      fire(el, 'close');
    },
  });
};
const bar = page.createElement('div');
bar.id = 'toast';
page.body.append(bar);

const { ask, askBack, askCheck, askChoice } = await import('./dialog.ts');
const { toast } = await import('./toast.ts');
type Dlg = FakeEl & { close(v?: string): void };
const top = (): Dlg => page.querySelectorAll('dialog').at(-1) as Dlg;
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

afterEach(() => { touch = false; });
after(() => { page.createElement = create; });

test('with a mouse Enter presses the confirm button; Cancel for a deletion or what cannot be undone; a touch screen starts at the title', async () => {
  const focused = async (o: object): Promise<string> => {
    const p = ask({ title: 'T', body: 'B', ok: 'Yes', cancel: 'No', ...o });
    const at = page.activeElement;
    top().close('cancel');
    assert.equal(await p, false);
    return at.textContent;
  };
  assert.equal(await focused({}), 'Yes');
  assert.equal(await focused({ danger: true }), 'No');
  assert.equal(await focused({ safe: true }), 'No');
  touch = true;
  assert.equal(await focused({}), 'T');
});

test('a held Enter key does not confirm', async () => {
  const p = ask({ title: 'T', body: 'B' });
  let stopped = 0;
  fire(page.activeElement, 'keydown', { key: 'Enter', repeat: true, preventDefault: () => { stopped += 1; } });
  assert.equal(stopped, 1);
  fire(page.activeElement, 'keydown', { key: 'Enter', repeat: false, preventDefault: () => { stopped += 1; } });
  assert.equal(stopped, 1);
  top().close();
  await p;
});

test('the choice between two answers starts at the safe one', async () => {
  const p = askChoice({ title: 'T', body: 'B', keep: 'Keep', discard: 'Discard', back: 'Back' });
  assert.equal(page.activeElement.textContent, 'Keep');
  top().close('keep');
  assert.equal(await p, 'keep');
});

test('a dialog is described by its text, a tick box by its hint', async () => {
  const p = askBack({ title: 'T', body: ['One', 'Two'] });
  const said = (el: FakeEl): string[] => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => page.getElementById(id)?.textContent ?? `? ${id}`);
  assert.deepEqual(said(top()), ['One', 'Two']);
  top().close();
  assert.equal(await p, 'dismiss');
  const c = askCheck({ title: 'T', body: 'B', check: { label: 'Also the records', hint: 'For good' } });
  assert.deepEqual(said(top()), ['B']);
  const box = top().querySelector('input')!;
  assert.deepEqual(said(box), ['For good']);
  assert.equal(page.getElementById(box.getAttribute('aria-labelledby') ?? '')?.textContent, 'Also the records');
  top().close();
  await c;
});

test('a toast stands in the topmost open dialog, survives its closing and is back on the page at the end', async () => {
  toast('plain', 40);
  assert.equal(bar.parentElement, page.body);
  assert.equal(bar.textContent, 'plain', 'at once when it does not move');
  const lower = ask({ title: 'lower', body: '' });
  const under = top();
  const upper = ask({ title: 'upper', body: '' });
  toast('done', 200);
  assert.equal(bar.parentElement, top());
  assert.equal(bar.textContent, '', 'a screen reader reads what changes afterwards');
  await wait(70);
  assert.equal(bar.textContent, 'done');
  assert.ok(bar.classList.contains('show'));
  // the dialog above closes and removes itself: the toast goes on in the one under it
  top().close();
  await upper;
  assert.equal(bar.parentElement, under);
  assert.ok(bar.classList.contains('show'));
  await wait(200);
  assert.equal(bar.parentElement, page.body);
  assert.ok(!bar.classList.contains('show'));
  under.close();
  await lower;
  assert.ok(bar.isConnected);
});

test('two toasts right after each other in a dialog: the newer one stays', async () => {
  const p = ask({ title: 'T', body: '' });
  toast('first', 200);
  await wait(10);
  toast('second', 200);
  await wait(100);
  assert.equal(bar.textContent, 'second');
  assert.ok(bar.classList.contains('show'));
  await wait(150);
  top().close();
  await p;
});
