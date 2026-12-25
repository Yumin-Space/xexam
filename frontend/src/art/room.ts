// v3.9, the hand-written look: a drawing only stands where the page has room for it in both looks, so nothing moves when Aa is pressed: it is laid
// absolutely, at the first of its places where no text, key or picture of the page is, and it is not shown where none is free.
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The first place (left, top) where `w` x `h` keeps `gap` px away from everything that is taken; null: none */
export function freePlace(places: Iterable<readonly [number, number]>, w: number, h: number, taken: readonly Rect[], gap = 8): readonly [number, number] | null {
  for (const at of places) {
    const [x, y] = at;
    if (!taken.some((r) => r.left < x + w + gap && r.right > x - gap && r.top < y + h + gap && r.bottom > y - gap)) return at;
  }
  return null;
}

/** Heights from the middle of `from`..`to` outwards, for a drawing `h` high */
export function fromMiddle(from: number, to: number, h: number, step = 6): number[] {
  const mid = (from + to - h) / 2, out: number[] = [];
  for (let d = 0; mid - d >= from; d += step) out.push(...(d ? [mid - d, mid + d] : [mid]));
  return out;
}

/** What may not be covered inside `host`: every line of text, every key, field and picture (`own`: the drawing itself) */
function takenIn(host: Element, own: Element): Rect[] {
  const out: Rect[] = [];
  const range = document.createRange(), walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.textContent?.trim() || own.contains(n)) continue;
    range.selectNodeContents(n);
    out.push(...range.getClientRects());
  }
  for (const el of host.querySelectorAll('button, a, input, select, svg, img, .score')) if (!own.contains(el) && !el.contains(own)) out.push(el.getBoundingClientRect());
  return out.filter((r) => r.right > r.left && r.bottom > r.top);
}

/** The drawings that look for room on the page now, each with its check */
const placed = new Map<Element, () => void>();
const checkAll = (): void => placed.forEach((check, el) => { if (el.isConnected) check(); });

/**
 * Calls `check` before the first paint and whenever there may be more or less room: the element around `el` or the page changes its size, or
 * the window does (a window that only gets lower changes the size of no element)
 */
export function onResize(el: Element, check: () => void): void {
  if (typeof ResizeObserver === 'undefined') return;
  // (one listener for all of them: adding the same function again does nothing)
  window.addEventListener('resize', checkAll);
  placed.set(el, check);
  const ro = new ResizeObserver(() => {
    if (el.isConnected) { check(); return; }
    ro.disconnect();
    placed.delete(el);
  });
  // the caller puts the drawing into its place right after this
  queueMicrotask(() => {
    if (el.parentElement) ro.observe(el.parentElement);
    const page = document.getElementById('app');
    if (page) ro.observe(page);
  });
}

/**
 * Keeps an absolutely laid drawing at the first free one of its places, or hidden (`.a-out`). `host`: the element around it in which
 * nothing may be covered. `places` gets the size of the drawing, of the box it is laid in and the host's edges, all in the coordinates
 * of that box
 */
export function placeFree(el: HTMLElement | SVGSVGElement, host: string, places: (w: number, h: number, box: { w: number; h: number }, host: Rect) => Iterable<readonly [number, number]>): void {
  el.classList.add('a-free', 'a-out');
  onResize(el, () => {
    const box = el.parentElement!.getBoundingClientRect(), me = el.getBoundingClientRect(), around = el.closest(host);
    if (!around || !me.width || !box.width) return;
    const inBox = (r: Rect): Rect => ({ left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top });
    const spots = places(me.width, me.height, { w: box.width, h: box.height }, inBox(around.getBoundingClientRect()));
    const at = freePlace(spots, me.width, me.height, takenIn(around, el).map(inBox));
    el.classList.toggle('a-out', !at);
    // (without a place: into the corner of its box, where it cannot make the page wider than the screen)
    el.style.left = `${at?.[0] ?? 0}px`;
    el.style.top = `${at?.[1] ?? 0}px`;
  });
}
