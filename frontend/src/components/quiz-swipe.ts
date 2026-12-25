// v3.9: on a touch screen the question card follows a sideways swipe: to the left the next question, to the right the one before.
// Only a clearly horizontal move counts (a scroll stays a scroll), never one that starts at the screen's edge (the browser's or the
// app's own back gesture), in something that scrolls sideways itself, in a text field or with two fingers. On an enlarged page one finger
// moves the view (html[data-zoomed], utils/dom.ts). A swipe never submits: at both ends the card only gives a little and comes back.

import { isZoomed } from '../domain/viewport.ts';
import { matches } from '../utils/media.ts';

/** From here the edge belongs to the system's own gestures */
const EDGE = 26;
/** Sideways this far, and clearly more than up or down, a move is a swipe */
const CLAIM = 12;

export interface SwipeEnds {
  prev: boolean;
  next: boolean;
}

/** What the finger did when it left: -1 the question before, 1 the next one, 0 nothing. `v`: px per ms, `w`: the card's width */
export function swipeResult(dx: number, v: number, w: number, can: SwipeEnds): -1 | 0 | 1 {
  const far = Math.abs(dx) > Math.min(110, w * 0.28);
  const quick = Math.abs(dx) > 36 && Math.abs(v) > 0.45 && Math.sign(v) === Math.sign(dx);
  if (!far && !quick) return 0;
  if (dx < 0) return can.next ? 1 : 0;
  return can.prev ? -1 : 0;
}

const scrollsSideways = (el: Element | null, stop: Element): boolean => {
  for (let e = el; e && e !== stop; e = e.parentElement) {
    if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true;
  }
  return false;
};

export function installQuizSwipe(card: HTMLElement, can: SwipeEnds, go: (step: -1 | 1) => void): void {
  let id: number | null = null;
  let x0 = 0, y0 = 0, x1 = 0, t1 = 0, v = 0;
  let mine = false;
  const rest = (animate: boolean): void => {
    card.style.transition = animate && !matches('(prefers-reduced-motion: reduce)') ? 'transform .2s cubic-bezier(.2,.8,.2,1), opacity .2s ease' : '';
    card.style.transform = '';
    card.style.opacity = '';
    mine = false;
    id = null;
  };
  card.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { if (mine) rest(true); id = null; return; }
    const t = e.touches[0]!;
    if (isZoomed(window.visualViewport?.scale ?? 1)) return;
    if (t.clientX < EDGE || t.clientX > window.innerWidth - EDGE) return;
    const el = e.target as Element;
    if (el.closest('input, textarea, select, .fig-view') || scrollsSideways(el, card)) return;
    id = t.identifier;
    x0 = x1 = t.clientX;
    y0 = t.clientY;
    t1 = e.timeStamp;
    v = 0;
    mine = false;
    card.style.transition = '';
  }, { passive: true });
  card.addEventListener('touchmove', (e) => {
    const t = Array.from(e.changedTouches).find((x) => x.identifier === id);
    if (!t) return;
    const dx = t.clientX - x0, dy = t.clientY - y0;
    if (!mine) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { id = null; return; }
      if (Math.abs(dx) < CLAIM || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      if (!window.getSelection()?.isCollapsed) { id = null; return; }
      mine = true;
    }
    if (e.cancelable) e.preventDefault();
    const dt = e.timeStamp - t1;
    if (dt > 0) v = 0.6 * ((t.clientX - x1) / dt) + 0.4 * v;
    x1 = t.clientX;
    t1 = e.timeStamp;
    const open = dx < 0 ? can.next : can.prev;
    card.style.transform = `translateX(${(open ? dx * 0.9 : Math.sign(dx) * Math.min(26, Math.abs(dx) * 0.22)).toFixed(1)}px)`;
    // (on its way out it fades a little: letting go now brings the other question)
    card.style.opacity = open ? String(Math.max(0.55, 1 - Math.abs(dx) / (card.offsetWidth * 1.4))) : '';
  }, { passive: false });
  const end = (e: TouchEvent): void => {
    const t = Array.from(e.changedTouches).find((x) => x.identifier === id);
    if (!t) return;
    if (!mine) { id = null; return; }
    const step = e.type === 'touchcancel' ? 0 : swipeResult(t.clientX - x0, e.timeStamp - t1 > 80 ? 0 : v, card.offsetWidth, can);
    if (!step) { rest(true); return; }
    rest(false);
    go(step);
  };
  card.addEventListener('touchend', end);
  card.addEventListener('touchcancel', end);
}
