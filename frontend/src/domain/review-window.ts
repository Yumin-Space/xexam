// Which cards of a long review list are drawn when (components/review-list.ts). Pure.

/** Every index, starting at `from` and going outwards: the cards after it first, one before it for every two after it */
export function idleOrder(n: number, from: number): number[] {
  const out: number[] = [];
  let up = Math.min(Math.max(0, from), Math.max(0, n - 1));
  let down = up - 1;
  while (out.length < n) {
    for (let k = 0; k < 2 && up < n; k++) out.push(up++);
    if (down >= 0) out.push(down--);
  }
  return out;
}

/**
 * The cards to draw before a jump to card `i`: that one, about a screen before it and two after it (px heights); and when it is near
 * enough to glide there (`top`: its place now, client coordinates), all cards on the way, so nothing changes its height under way.
 */
export function cardsAround(heights: readonly number[], i: number, top: number, screen: number): number[] {
  const back = top > 0 && top <= FAR * screen ? top : 0;
  const on = top < 0 && -top <= FAR * screen ? -top : 0;
  let a = i;
  for (let px = 0; a > 0 && px < Math.max(screen, back); a--) px += heights[a - 1] ?? 0;
  let b = i;
  for (let px = 0; b < heights.length - 1 && px < Math.max(2 * screen, on + screen); b++) px += heights[b] ?? 0;
  return Array.from({ length: b - a + 1 }, (_, k) => a + k);
}

/** A jump of more than this many screens does not glide */
export const FAR = 2;
export const isFar = (distance: number, screen: number): boolean => Math.abs(distance) > FAR * screen;
