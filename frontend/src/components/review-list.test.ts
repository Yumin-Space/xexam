// v3.8: the long review list on a small stand-in for the page: every card is 300 px high, one that is not drawn yet is an empty box.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });

class El {
  tag: string;
  kids: El[] = [];
  parent: El | null = null;
  attrs = new Map<string, string>();
  className = '';
  id = '';
  style = { height: '', setProperty: (): void => {}, removeProperty: (): void => {} };
  constructor(tag: string) { this.tag = tag; }
  get dataset(): { wait?: string } { return { wait: this.attrs.get('data-wait') }; }
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  addEventListener(): void {}
  append(...k: El[]): void { for (const x of k) { x.parent = this; this.kids.push(x); } }
  replaceChildren(...k: El[]): void { for (const x of this.kids) x.parent = null; this.kids = []; this.append(...k); }
  replaceWith(x: El): void { const p = this.parent!; p.kids[p.kids.indexOf(this)] = x; x.parent = p; this.parent = null; }
  contains(x: unknown): boolean { return x === this || this.kids.some((k) => k.contains(x)); }
  get isConnected(): boolean { return this === body || !!this.parent?.isConnected; }
  get px(): number { return this.attrs.has('data-wait') ? Number.parseFloat(this.style.height) : 300; }
  getBoundingClientRect(): { top: number; bottom: number; height: number } {
    const all = this.parent?.kids ?? [];
    const top = all.slice(0, all.indexOf(this)).reduce((n, x) => n + x.px, 0) - page.y;
    return { top, bottom: top + this.px, height: this.px };
  }
}
const body = new El('body');
const page = { y: 0 };
let timers: Array<{ f: () => void; ms: number }> = [];
const G = globalThis as unknown as Record<string, unknown>;
G.innerHeight = 800;
G.document = { createElement: (t: string) => new El(t), createTextNode: () => new El('#text'), getElementById: () => null, activeElement: null };
G.window = {
  setTimeout: (f: () => void, ms: number) => timers.push({ f, ms }), clearTimeout: () => {}, addEventListener: () => {}, removeEventListener: () => {},
  scrollTo: ({ top }: { top: number }) => { page.y = top; },
};

const { reviewList } = await import('./review-list.ts');
const { scrollToY } = await import('../utils/dom.ts');

const cards = Array.from({ length: 60 }, (_, i) => ({ key: String(i), render: () => new El('article') as unknown as HTMLElement }));
/** One step of the idle work (the list's own timers; not the one that ends a scroll of the app) */
function step(): void {
  const now = timers.filter((x) => x.ms !== 700);
  timers = timers.filter((x) => x.ms === 700);
  for (const x of now) x.f();
}
/** Builds the list as the page does: a new page takes the place of the old one */
async function open(scope: string): Promise<{ list: ReturnType<typeof reviewList>; el: El }> {
  const list = reviewList(scope);
  list.show(cards);
  const el = list.el as unknown as El;
  body.replaceChildren(el);
  await Promise.resolve();
  return { list, el };
}
const drawn = (el: El): number => el.kids.filter((x) => !x.attrs.has('data-wait')).length;

test('a redraw while cards are still being drawn leaves the card that is read where it is', async () => {
  const a = await open('record 1');
  a.list.reveal('40');
  page.y = a.el.kids[40]!.getBoundingClientRect().top;
  step();
  step();
  const before = a.el.kids[40]!.getBoundingClientRect().top;
  const n = drawn(a.el);
  assert.ok(n > 5 && n < 40, String(n));
  const b = await open('record 1');
  assert.equal(b.el.kids[40]!.getBoundingClientRect().top, before);
  // and once more
  const c = await open('record 1');
  assert.equal(c.el.kids[40]!.getBoundingClientRect().top, before);
});

test('another list, or the same one opened again later, takes its own guess', async () => {
  const a = await open('record 2');
  assert.equal(a.el.kids[50]!.px, 640);
  for (let i = 0; i < 3; i++) step();
  body.replaceChildren();
  const b = await open('record 2');
  assert.equal(b.el.kids[50]!.px, 300);
});

test('nothing is drawn in idle time while the page glides to a card', async () => {
  const a = await open('record 3');
  const n = drawn(a.el);
  scrollToY(500, true);
  for (let i = 0; i < 3; i++) step();
  assert.equal(drawn(a.el), n);
  timers.filter((x) => x.ms === 700).forEach((x) => x.f());
  timers = timers.filter((x) => x.ms !== 700);
  step();
  step();
  assert.ok(drawn(a.el) > n);
});
