// The folding list of the notebook. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import type { Question } from '../types/api.ts';
import { type FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });
installFakeDom();
/** What the browser says after its layout */
let say: (seen: Array<{ target: FakeEl; contentRect: { height: number } }>) => void = () => {};
Object.assign(globalThis, {
  matchMedia: () => ({ matches: false }), requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
  ResizeObserver: class { constructor(fn: typeof say) { if (String(fn).includes('dataset.q')) say = fn; } observe(): void {} disconnect(): void {} },
});
const { notebookList } = await import('./notebook-list.ts');

const q = (id: string): Question => ({
  id, bank: 1, sheet: 'S', kind: 'single', stem: `Question ${id}\nand its second line`, options: [{ key: 'A', text: 'one' }, { key: 'B', text: 'two' }], items: [], answer: ['A'],
} as unknown as Question);
const QS = ['a', 'b', 'c'].map(q);
function draw(qs: readonly Question[] = QS): FakeEl[] {
  const list = notebookList(2);
  list.show(qs);
  page.body.replaceChildren(list.el as unknown as FakeEl);
  return page.body.querySelectorAll('.nb-item');
}
const high = (row: FakeEl, height: number): void => say([{ target: row, contentRect: { height } }]);
const known = (row: FakeEl): string => String(row.style.containIntrinsicHeight ?? '');

test('a redraw tells the new rows how high the old ones were, so the page stays where it is read', () => {
  const old = draw();
  assert.deepEqual(old.map(known), ['', '', ''], 'the first time nothing is known');
  high(old[0]!, 88.4);
  high(old[1]!, 900.75);
  high(old[2]!, 72);
  for (const x of old) x.getBoundingClientRect = () => assert.fail('nothing is measured while the page is built');
  const now = draw([QS[1]!, QS[0]!]);
  assert.deepEqual(now.map(known), ['auto 900.75px', 'auto 88.4px'], 'by the question');
  // the old rows have left the page
  high(old[1]!, 0);
  assert.equal(known(draw()[1]!), 'auto 900.75px');
});

test('the opened question stands under the button, not in it', () => {
  const row = draw()[0]!, btn = row.querySelector('.nb-row')!;
  assert.equal(row.querySelector('.stem'), null);
  fire(btn, 'click');
  const stem = row.querySelector('.nb-body .stem')!;
  assert.deepEqual(stem.querySelectorAll('p').map((p) => p.textContent), ['Question a', 'and its second line']);
  assert.equal(btn.querySelector('.stem'), null);
  assert.match(btn.textContent, /Question a/, 'the button is still named by it');
});
