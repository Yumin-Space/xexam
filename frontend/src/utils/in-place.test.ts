// v3.9: a redraw leaves the page, and what is scrolled inside it, where they were. Run with `node --experimental-strip-types --test`.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeEl, installFakeDom, page } from './fake-dom.ts';

installFakeDom();
const G = globalThis as unknown as { scrollY: number; scrollTo: (x: number, y: number) => void };
G.scrollTo = (_x, y) => { G.scrollY = y; };
const { inPlace, notePlace } = await import('./in-place.ts');
const { applyHandMode } = await import('../components/hand-mode.ts');

const box = (id: string): FakeEl => Object.assign(new FakeEl('div'), { id, scrollLeft: 0 });
/** The page as a redraw builds it: every box at its start, the window moved by some pixels */
function draw(...ids: string[]): void {
  page.body.replaceChildren(...ids.map(box));
  G.scrollY += 25;
}
const top = (id: string): number => page.getElementById(id)!.scrollTop;

test('the window and the open chat stay where they were', () => {
  draw('ai-list-body', 'ai-scroll');
  G.scrollY = 400;
  page.getElementById('ai-scroll')!.scrollTop = 62;
  inPlace(() => draw('ai-list-body', 'ai-scroll'));
  assert.equal(G.scrollY, 400);
  assert.deepEqual([top('ai-list-body'), top('ai-scroll')], [0, 62]);
});

test('another page begins at the start of its boxes', () => {
  draw('ai-scroll');
  page.getElementById('ai-scroll')!.scrollTop = 62;
  inPlace(() => draw('ai-list-body', 'ai-scroll'));
  assert.equal(top('ai-scroll'), 0);
});

test('the message that is being read keeps its place when the ones above it need more lines', () => {
  /** An open chat with three messages, `high` px each */
  const chat = (high: number): void => {
    const el = box('ai-scroll');
    el.append(...[0, 1, 2].map((i) => Object.assign(new FakeEl('li'), {
      className: 'ai-msg', getBoundingClientRect: () => ({ top: i * high - el.scrollTop, bottom: (i + 1) * high - el.scrollTop }),
    })));
    page.body.replaceChildren(el);
  };
  chat(300);
  page.getElementById('ai-scroll')!.scrollTop = 350;
  inPlace(() => chat(324));
  assert.equal(top('ai-scroll'), 374, 'the first message grew by a line');
});

test('the notebook: the row that is being read stays though the ones above the screen have only a guessed height again', () => {
  const by = G as unknown as { scrollBy: (x: number, y: number) => void };
  by.scrollBy = (_x, y) => { G.scrollY += y; };
  /** Ten rows, `high` px each */
  const list = (high: number): void => page.body.replaceChildren(...Array.from({ length: 10 }, (_, i) => Object.assign(new FakeEl('li'), {
    className: 'nb-item', getBoundingClientRect: () => ({ top: i * high - G.scrollY, bottom: (i + 1) * high - G.scrollY }),
  })));
  list(65);
  G.scrollY = 330;
  inPlace(() => list(88));
  assert.equal(G.scrollY, 445, 'the sixth row began 5 px above the screen, and so it does now');
  // at the top of the page nothing is above
  G.scrollY = 0;
  inPlace(() => list(65));
  assert.equal(G.scrollY, 0);
});

test('the key Aa: what counts is where the page stood before the new look moved it', async () => {
  applyHandMode(true);
  await new Promise((r) => setTimeout(r, 5));
  G.scrollY = 380;
  applyHandMode(false);
  G.scrollY = 845;
  inPlace(() => draw());
  assert.equal(G.scrollY, 380);
  // ... and only for the redraw that follows at once
  notePlace();
  await new Promise((r) => setTimeout(r, 5));
  G.scrollY = 500;
  inPlace(() => draw());
  assert.equal(G.scrollY, 500);
});
