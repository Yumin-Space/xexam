// keepFocus finds a redrawn icon button by its data-focus key. A few plain stand-ins for the page are enough.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

class FakeEl {
  id = '';
  tagName = 'BUTTON';
  isConnected = true;
  attrs: Record<string, string>;
  constructor(attrs: Record<string, string> = {}) { this.attrs = attrs; }
  getAttribute(n: string): string | null { return this.attrs[n] ?? null; }
  hasAttribute(n: string): boolean { return n in this.attrs; }
  matches(sel: string): boolean { return this.tagName === 'H1' && sel.includes('h1'); }
  focus(): void { doc.activeElement = this; }
}
class FakeInput extends FakeEl {}
const body = new FakeEl();
const doc = {
  body,
  activeElement: body as FakeEl,
  els: [] as FakeEl[],
  querySelector(sel: string): FakeEl | null {
    if (sel.includes('h1')) return this.els.find((e) => e.tagName === 'H1') ?? null;
    const m = /^\[([\w-]+)="(.*)"\]$/.exec(sel);
    return (m && this.els.find((e) => e.attrs[m[1] as string] === m[2])) || null;
  },
  getElementById(id: string): FakeEl | null { return this.els.find((e) => e.id === id) ?? null; },
};
const g = globalThis as Record<string, unknown>;
const old = { document: g.document, HTMLElement: g.HTMLElement, HTMLInputElement: g.HTMLInputElement, HTMLTextAreaElement: g.HTMLTextAreaElement };
Object.assign(g, { HTMLElement: FakeEl, HTMLInputElement: FakeInput, HTMLTextAreaElement: FakeInput });
const { focusPageTitle, keepFocus } = await import('./dom.ts');
g.document = doc;
after(() => { Object.assign(g, old); });

test('keepFocus: the button with the same data-focus key gets the focus back', () => {
  const before = new FakeEl({ 'data-focus': 'model-refresh' });
  const again = new FakeEl({ 'data-focus': 'model-refresh' });
  doc.els = [before];
  doc.activeElement = before;
  keepFocus(() => {
    before.isConnected = false;
    doc.els = [new FakeEl({ 'data-focus': 'other' }), again];
    doc.activeElement = body;
  });
  assert.equal(doc.activeElement, again);
});

test('after a page change the heading gets the focus, a redraw keeps it there, and nothing takes it from a control', () => {
  const heading = (): FakeEl => Object.assign(new FakeEl(), { tagName: 'H1' });
  const w = g.window;
  g.window = { requestAnimationFrame: (fn: () => void) => fn() };
  try {
    const first = heading();
    doc.els = [first];
    doc.activeElement = body;
    focusPageTitle();
    assert.equal(doc.activeElement, first);
    const second = heading();
    keepFocus(() => {
      first.isConnected = false;
      doc.els = [second];
      doc.activeElement = body;
    });
    assert.equal(doc.activeElement, second);
    const field = new FakeInput();
    doc.activeElement = field;
    focusPageTitle();
    assert.equal(doc.activeElement, field);
  } finally {
    g.window = w;
  }
});
