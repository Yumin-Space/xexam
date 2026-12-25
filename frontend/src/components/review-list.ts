// A long list of review cards (v3.8): the result page and a record (v3.9: the notebook has folded rows of its own). Drawing hundreds of cards at once
// froze a phone for seconds, so every card first stands there as an empty box of about its height:
//   · the cards on the first screen are drawn at once, the others when they come near the screen, and all the rest in the browser's
//     idle time, starting beside the place being read - so find-in-page, the scroll bar and links to a question soon have all of them;
//   · a drawn card tells its real height (`contain-intrinsic-height`), so the browser can skip the ones outside the screen
//     (`content-visibility`, styles/review.css) without anything moving;
//   · the heights are remembered while the same list is on the page, those of the empty boxes too: a redraw (theme, language, AI status)
//     keeps the place, also while cards are still being drawn, and the cards that were on the screen are drawn at once;
//   · `reveal()` draws a card and its neighbours now, for a jump to it.
import { cardsAround, idleOrder } from '../domain/review-window.ts';
import { h, isAppScroll } from '../utils/dom.ts';

export interface ListCard {
  /** Tells the card apart within its list; the same card of a redrawn page has the same key */
  key: string;
  /** The element's id (links and jumps find the card by it, also while it is an empty box) */
  id?: string;
  render: () => HTMLElement;
}

export interface ReviewList {
  el: HTMLElement;
  /** Shows these cards (a filter); a card that was drawn before is kept */
  show: (cards: readonly ListCard[], empty?: () => HTMLElement) => void;
  /** Draws the card and what is around it, and returns it (null: it is not shown) */
  reveal: (key: string) => HTMLElement | null;
}

/** Cards drawn at once on a new page: a screen of them */
const FIRST = 3;
/** Cards this far outside the screen are drawn before they are seen (px) */
const NEAR = 1200;
/** A guess for a card that was never drawn (px) */
const GUESS = 640;
/** Cards of one idle step: each step makes the browser work out the styles once, whatever the number of cards */
const BATCH = 4;
/** Another batch in the same step only with this much of the idle time left (ms); without requestIdleCallback: the pause between steps */
const REST_MS = 20;
const PAUSE_MS = 25;
/** While the page glides to a card the idle work looks again after this long: nothing should change its height under way (ms) */
const GLIDE_MS = 100;

interface Live {
  el: HTMLElement;
  cards: readonly ListCard[];
  boxes: HTMLElement[];
  /** The height of the empty boxes whose card was never drawn (px) */
  px: number;
}
/** The list that is on the page: what a redraw of the same page needs */
let last: { scope: string; heights: Map<string, number>; live: Live } | null = null;

/** The browser keeps the reading place by itself when something above the screen changes its height (not every Safari does) */
const anchors = (): boolean => typeof CSS === 'undefined' || CSS.supports('overflow-anchor', 'auto');

/** The cards to draw first when the page is drawn again: those on the screen, and the ones with the focus or the open AI panel */
function onScreen(old: Live, heights: Map<string, number>): Set<string> {
  const keep = new Set<string>();
  if (!old.el.isConnected) return keep;
  const held = [document.activeElement, document.getElementById('aip-panel')];
  old.boxes.forEach((box, i) => {
    const card = old.cards[i];
    if (!card || box.dataset.wait !== undefined) return;
    const r = box.getBoundingClientRect();
    if (r.bottom < -innerHeight / 2 || r.top > innerHeight * 1.5) {
      if (held.some((x) => x && box.contains(x))) keep.add(card.key);
      return;
    }
    keep.add(card.key);
    heights.set(card.key, r.height);
  });
  return keep;
}

/** `scope`: which list this is (a redraw of the same one keeps the place); `after`: called when cards came onto the page */
export function reviewList(scope: string, after?: () => void): ReviewList {
  const el = h('div', { class: 'rvlist' });
  const same = last?.scope === scope ? last : null;
  const heights = same?.heights ?? new Map<string, number>();
  let first = same ? onScreen(same.live, heights) : new Set<string>();
  /** A redraw of the list on the page: its empty boxes keep their height, else everything below them would move */
  let keepPx = same?.live.el.isConnected ? same.live.px : 0;
  const live: Live = { el, cards: [], boxes: [], px: GUESS };
  last = { scope, heights, live };
  const drawn = new Map<string, HTMLElement>();
  let near: IntersectionObserver | null = null;
  /** The indexes that are still empty boxes, in the order in which idle time draws them */
  let waiting: number[] = [];
  /** Cards that were measured and are still marked as on screen: unmarked together with the next change, so the styles are worked out once */
  let marked: HTMLElement[] = [];
  /** Less than one pixel that the page still has to move (see draw) */
  let pushed = 0;
  let run = 0;

  const guess = (): number => {
    let sum = 0;
    for (const v of heights.values()) sum += v;
    return heights.size ? Math.round(sum / heights.size) : GUESS;
  };
  const isWaiting = (i: number): boolean => live.boxes[i]?.dataset.wait !== undefined;

  function cardAt(i: number): HTMLElement {
    const c = live.cards[i]!;
    let box = drawn.get(c.key);
    if (!box) {
      box = c.render();
      if (c.id) box.id = c.id;
      drawn.set(c.key, box);
    }
    const known = heights.get(c.key);
    if (known) box.style.setProperty('contain-intrinsic-height', `auto ${known}px`);
    return box;
  }

  function emptyBox(i: number): HTMLElement {
    const c = live.cards[i]!;
    const box = h('div', { class: 'rv rv-wait', id: c.id, 'aria-hidden': 'true', 'data-wait': '' });
    box.style.height = `${heights.get(c.key) ?? live.px}px`;
    return box;
  }

  /** Reads the real heights of cards that are on the page */
  function measure(list: readonly number[]): void {
    const boxes = list.map((i) => live.boxes[i]!);
    for (const b of boxes) b.style.setProperty('content-visibility', 'visible');
    const px = boxes.map((b) => b.getBoundingClientRect().height);
    boxes.forEach((b, k) => {
      if (px[k]) {
        heights.set(live.cards[list[k]!]!.key, px[k]!);
        b.style.setProperty('contain-intrinsic-height', `auto ${px[k]}px`);
      }
    });
    marked.push(...boxes);
  }

  function unmark(): void {
    for (const b of marked) b.style.removeProperty('content-visibility');
    marked = [];
  }

  /** Puts cards in the place of their empty boxes (the list is on the page) */
  function draw(list: readonly number[]): void {
    const todo = list.filter(isWaiting).sort((a, b) => a - b);
    if (!todo.length) return;
    // Where the browser does not hold the place itself: the first card on the screen shows how far it is pushed
    let fixed: HTMLElement | undefined;
    if (!anchors() && live.boxes[todo[0]!]!.getBoundingClientRect().bottom < 0) fixed = live.boxes.find((b, i) => !todo.includes(i) && b.getBoundingClientRect().bottom > 0);
    const before = fixed?.getBoundingClientRect().top ?? 0;
    unmark();
    for (const i of todo) {
      const box = live.boxes[i]!;
      near?.unobserve(box);
      const card = cardAt(i);
      box.replaceWith(card);
      live.boxes[i] = card;
    }
    after?.();
    measure(todo);
    if (fixed) {
      pushed += fixed.getBoundingClientRect().top - before;
      if (Math.abs(pushed) >= 1) {
        window.scrollBy(0, pushed);
        pushed = 0;
      }
    }
  }

  function idle(id: number): void {
    const go = (left: () => number): void => {
      if (id !== run || !el.isConnected) return;
      if (isAppScroll()) {
        window.setTimeout(() => idle(id), GLIDE_MS);
        return;
      }
      do {
        const next: number[] = [];
        while (waiting.length && next.length < BATCH) {
          const i = waiting.shift()!;
          if (isWaiting(i)) next.push(i);
        }
        if (!next.length) {
          unmark();
          return;
        }
        draw(next);
      } while (left() > REST_MS);
      idle(id);
    };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback((d) => go(() => d.timeRemaining()), { timeout: 400 });
    else window.setTimeout(() => go(() => 0), PAUSE_MS);
  }

  /** Once the list is on the page: the first cards are measured, the empty boxes watched, and the idle work starts */
  function start(id: number, tries = 5): void {
    if (id !== run) return;
    if (!el.isConnected) {
      if (tries > 0) window.setTimeout(() => start(id, tries - 1), 0);
      return;
    }
    const all = live.cards.map((_, i) => i);
    measure(all.filter((i) => !isWaiting(i)));
    unmark();
    if (!waiting.length) return;
    // Chrome chose what holds the reading place while the new page was not laid out yet: this makes it choose again
    el.style.setProperty('overflow-anchor', 'none');
    el.getBoundingClientRect();
    el.style.removeProperty('overflow-anchor');
    if (typeof IntersectionObserver !== 'undefined') {
      near = new IntersectionObserver((entries) => {
        if (id !== run || !el.isConnected) return;
        const hit = new Set(entries.filter((e) => e.isIntersecting).map((e) => e.target));
        draw(all.filter((i) => hit.has(live.boxes[i]!)));
      }, { rootMargin: `${NEAR}px 0px` });
      for (const i of waiting) near.observe(live.boxes[i]!);
    }
    idle(id);
  }

  const show = (cards: readonly ListCard[], empty?: () => HTMLElement): void => {
    run += 1;
    near?.disconnect();
    near = null;
    live.cards = cards;
    live.px = keepPx || guess();
    keepPx = 0;
    const at = cards.findIndex((c) => first.has(c.key));
    const now = new Set(at < 0 ? cards.slice(0, FIRST).map((_, i) => i) : cards.flatMap((c, i) => (first.has(c.key) ? [i] : [])));
    first = new Set();
    // (a filter: the card with the open AI panel stays drawn, else the panel would close)
    const panel = document.getElementById('aip-panel');
    if (panel) cards.forEach((c, i) => { if (drawn.get(c.key)?.contains(panel)) now.add(i); });
    live.boxes = cards.map((_, i) => (now.has(i) ? cardAt(i) : emptyBox(i)));
    waiting = idleOrder(cards.length, Math.max(0, at)).filter((i) => !now.has(i));
    el.replaceChildren(...(cards.length ? live.boxes : empty ? [empty()] : []));
    const id = run;
    // The page is put in place right after it was built: before the next paint everything here is measured
    if (el.isConnected) {
      after?.();
      start(id);
    } else queueMicrotask(() => start(id));
  };

  const reveal = (key: string): HTMLElement | null => {
    const i = live.cards.findIndex((c) => c.key === key);
    if (i < 0) return null;
    const boxes = live.cards.map((c) => heights.get(c.key) ?? live.px);
    draw(cardsAround(boxes, i, live.boxes[i]!.getBoundingClientRect().top, innerHeight));
    waiting = idleOrder(live.cards.length, i).filter(isWaiting);
    return live.boxes[i]!;
  };

  return { el, show, reveal };
}
