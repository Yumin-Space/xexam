// v3.4 revision (owner, 2026-12-03): the cross-out control of an option is a small "ab" link at the end of its text
// (span.strike-mark inside span.t, purely visual). The real control, button.strike-btn, is a transparent sibling of the option
// button, absolutely placed in div.opt-row so that its centre sits on the mark: at least 40 x 40 (44 on phones and touch
// screens when the row is that tall), inside the row and off the letter bubble (geometry: domain/strike-hit.ts).
//
// It is placed again whenever the mark can have moved: when the card is first laid out and whenever the options container,
// an option or its text changes size (ResizeObserver; this is also how a window resize or a phone turned sideways arrives),
// when the web fonts are ready or another font loads, when the hand-written mode (html[data-hand]) or the theme / language
// flips, on a window resize, and after every refresh of the card (the page calls the returned function from onRefresh).
// Reads all boxes first, then writes the buttons' styles; the buttons are out of flow, so moving them never resizes anything
// that is observed (no loop). On the phone layout an "ab" that wrapped under the floated letter bubble is first indented to
// the first line's text start (one extra read / write pass; it only moves the mark sideways on its own line).
// One card at a time: a new card stops the previous watcher, and a card that left the page stops its own watcher the next
// time anything fires.
import { HIT_MIN, HIT_TOUCH, MARK_GAP_EM, markInHit, strikeHitBox, wrapIndent, type Box } from '../domain/strike-hit.ts';
import { PHONE_MQ, TOUCH_MQ, matches } from '../utils/media.ts';

let stopCurrent: (() => void) | null = null;

const px = (v: string): number => parseFloat(v) || 0;

/** The right / bottom edge of the last visible character of the option text before the mark, or null */
function lastChar(t: HTMLElement, mark: HTMLElement): { right: number; bottom: number } | null {
  const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
  let last: Text | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n as Text;
    if (!mark.contains(text) && /\S/.test(text.data)) last = text;
  }
  if (!last) return null;
  let i = last.data.length - 1;
  while (i > 0 && /\s/.test(last.data.charAt(i))) i--;
  const end = i + 1;
  const code = last.data.charCodeAt(i);
  if (i > 0 && code >= 0xdc00 && code <= 0xdfff) i--; // the low half of a surrogate pair
  const range = document.createRange();
  range.setStart(last, i);
  range.setEnd(last, end);
  const rects = [...range.getClientRects()].filter((x) => x.width > 0 || x.height > 0);
  const r = rects[rects.length - 1];
  return r ? { right: r.right, bottom: r.bottom } : null;
}

/**
 * On the phone layout (bubble floated, text wrapping under it) an "ab" that wrapped to a new line is indented to where the
 * first line's text starts (row class .ab-indent with --ab-in), so that its hit box fits beside the bubble with the mark
 * inside it (domain/strike-hit.ts wrapIndent). Reads every row first, then writes.
 */
function indentWrappedMarks(rows: HTMLElement[]): void {
  const plans: Array<{ row: HTMLElement; indent: number | null }> = [];
  for (const row of rows) {
    const t = row.querySelector<HTMLElement>(':scope > .opt .t');
    const mark = t?.querySelector<HTMLElement>('.strike-mark');
    if (!t || !mark) continue;
    const mb = mark.getBoundingClientRect();
    const lc = mb.width > 0 ? lastChar(t, mark) : null;
    if (!lc) continue;
    const tb = t.getBoundingClientRect();
    const ts = getComputedStyle(t);
    const bubble = row.querySelector<HTMLElement>(':scope > .opt .bubble');
    const bb = bubble?.getBoundingClientRect();
    const indent = wrapIndent({
      indented: row.classList.contains('ab-indent'),
      wrapped: mb.top + mb.height / 2 > lc.bottom,
      lastRight: lc.right,
      textLeft: tb.left + px(ts.borderLeftWidth) + px(ts.paddingLeft),
      textRight: tb.right - px(ts.borderRightWidth) - px(ts.paddingRight),
      markW: mb.width,
      gap: MARK_GAP_EM * px(getComputedStyle(mark).fontSize),
      bubbleEnd: bubble && bb && bb.width > 0 ? bb.right + px(getComputedStyle(bubble).marginRight) : null,
    });
    plans.push({ row, indent });
  }
  for (const { row, indent } of plans) {
    const value = indent === null ? '' : `${indent}px`;
    if (row.classList.contains('ab-indent') === (indent !== null) && row.style.getPropertyValue('--ab-in') === value) continue;
    row.classList.toggle('ab-indent', indent !== null);
    if (indent === null) row.style.removeProperty('--ab-in');
    else row.style.setProperty('--ab-in', value);
  }
}

/** Places every row's button.strike-btn over its span.strike-mark (rows with a zero-size box, e.g. not on the page, are skipped) */
export function placeStrikeButtons(opts: HTMLElement): void {
  const want = matches(PHONE_MQ) || matches(TOUCH_MQ) ? HIT_TOUCH : HIT_MIN;
  indentWrappedMarks([...opts.querySelectorAll<HTMLElement>(':scope > .opt-row')]);
  const plans: Array<{ btn: HTMLElement; hit: Box; mark: Box }> = [];
  for (const row of opts.querySelectorAll<HTMLElement>(':scope > .opt-row')) {
    const btn = row.querySelector<HTMLElement>(':scope > .strike-btn');
    const mark = row.querySelector<HTMLElement>(':scope > .opt .strike-mark');
    if (!btn || !mark) continue;
    const r = row.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const rel = (el: Element): Box => {
      const b = el.getBoundingClientRect();
      return { x: b.left - r.left, y: b.top - r.top, w: b.width, h: b.height };
    };
    const m = rel(mark);
    const bubble = row.querySelector(':scope > .opt .bubble');
    const hit = strikeHitBox({ w: r.width, h: r.height }, m, bubble ? rel(bubble) : null, want);
    plans.push({ btn, hit, mark: markInHit(hit, m) });
  }
  for (const { btn, hit, mark } of plans) {
    const s = btn.style;
    s.left = `${hit.x}px`;
    s.top = `${hit.y}px`;
    s.right = 'auto';
    s.width = `${hit.w}px`;
    s.height = `${hit.h}px`;
    s.setProperty('--mx', `${mark.x}px`);
    s.setProperty('--my', `${mark.y}px`);
    s.setProperty('--mw', `${mark.w}px`);
    s.setProperty('--mh', `${mark.h}px`);
  }
}

/**
 * Keeps the strike buttons of one options container (div.opts of the open card) on their marks; see the file header.
 * Returns the "place again soon" function (one animation frame, coalesced) for the page's refreshers.
 */
export function watchStrikeMarks(opts: HTMLElement): () => void {
  stopCurrent?.();
  let frame = 0;
  let stopped = false;
  let seen = false; // the card has been on the page
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    ro?.disconnect();
    mo?.disconnect();
    window.removeEventListener('resize', schedule);
    document.fonts?.removeEventListener('loadingdone', schedule);
    if (stopCurrent === stop) stopCurrent = null;
  };
  const run = (): void => {
    frame = 0;
    if (stopped) return;
    if (!opts.isConnected) {
      // built but not on the page yet (the first refresh runs before the page is attached): the observer places it
      // later; a card that was on the page and left it is gone for good
      if (seen) stop();
      return;
    }
    seen = true;
    placeStrikeButtons(opts);
  };
  function schedule(): void {
    if (stopped || frame) return;
    frame = window.requestAnimationFrame(run);
  }
  const ro = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
      // called after layout and before paint: place now, so the first frame already has the buttons on their marks
      if (frame) window.cancelAnimationFrame(frame);
      run();
    })
    : null;
  if (ro) {
    ro.observe(opts);
    for (const el of opts.querySelectorAll(':scope > .opt-row > .opt, :scope > .opt-row > .opt .t')) ro.observe(el);
  }
  const mo = typeof MutationObserver === 'function'
    ? new MutationObserver(schedule)
    : null;
  mo?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-hand', 'data-theme', 'lang'] });
  window.addEventListener('resize', schedule);
  document.fonts?.addEventListener('loadingdone', schedule);
  void document.fonts?.ready.then(schedule);
  stopCurrent = stop;
  return schedule;
}
