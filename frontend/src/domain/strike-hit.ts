// v3.4 revision (owner, 2026-12-03): the cross-out control is a small "ab" link at the end of each option's text. The visible
// mark is tiny, so the real control (button.strike-btn) is a transparent box of at least 40 x 40 CSS px laid over it. This
// file is the pure geometry: where that box goes inside its option row (components/strike-mark.ts measures and applies it).

/** A rectangle in the option row's own coordinates (0, 0 = the row's top-left corner), CSS px */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The smallest hit area (a mouse); `HIT_TOUCH` on phones and touch screens when the row is tall enough */
export const HIT_MIN = 40;
export const HIT_TOUCH = 44;
/** Space kept between the hit area and the letter bubble */
export const BUBBLE_GAP = 2;

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));

const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The hit box of the "ab" link: a square centred on the mark, at least `HIT_MIN` (the `want` size when the row is that tall),
 * moved inside the row and off the bubble (grown by `BUBBLE_GAP`). When it has to leave the bubble it takes the smaller
 * move that fits in the row: to the right of the bubble or below it (the phone layout wraps text under the bubble).
 */
export function strikeHitBox(row: { w: number; h: number }, mark: Box, bubble: Box | null, want: number = HIT_MIN): Box {
  const s = Math.max(HIT_MIN, Math.min(want, row.h, row.w));
  const cx = mark.x + mark.w / 2;
  const cy = mark.y + mark.h / 2;
  let x = clamp(cx - s / 2, 0, row.w - s);
  let y = clamp(cy - s / 2, 0, row.h - s);
  if (bubble) {
    const keep: Box = { x: bubble.x - BUBBLE_GAP, y: bubble.y - BUBBLE_GAP, w: bubble.w + 2 * BUBBLE_GAP, h: bubble.h + 2 * BUBBLE_GAP };
    if (overlaps({ x, y, w: s, h: s }, keep)) {
      const right = keep.x + keep.w;
      const below = keep.y + keep.h;
      const moves: Array<{ x: number; y: number; d: number }> = [];
      if (right + s <= row.w) moves.push({ x: right, y, d: right - x });
      if (below + s <= row.h) moves.push({ x, y: below, d: below - y });
      moves.sort((a, b) => a.d - b.d);
      const m = moves[0];
      if (m) {
        x = m.x;
        y = m.y;
      } else {
        x = clamp(right, 0, row.w - s); // a row too small for both: right of the bubble wins
      }
    }
  }
  return { x: round(x), y: round(y), w: s, h: s };
}

/** The mark's box inside the hit box (the focus ring is drawn around the mark only, through CSS variables) */
export function markInHit(hit: Box, mark: Box): Box {
  return { x: round(mark.x - hit.x), y: round(mark.y - hit.y), w: round(mark.w), h: round(mark.h) };
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** The left margin of the "ab" mark in em of its own 13 px font (mirrors .strike-mark in styles/quiz.css) */
export const MARK_GAP_EM = 1.6;

/** What `wrapIndent` needs of one option, all x positions in one coordinate system (CSS px) */
export interface WrapInput {
  /** the row carries the indent now (the mark is at a line start) */
  indented: boolean;
  /** seen on the page while not indented: the mark sits on a line below the last text character */
  wrapped: boolean;
  /** right edge of the last text character before the mark */
  lastRight: number;
  /** left / right edge of the text's content box */
  textLeft: number;
  textRight: number;
  /** the mark's own width and its natural left margin */
  markW: number;
  gap: number;
  /** right edge of the letter bubble plus its right margin (where the first line's text starts), null without a bubble */
  bubbleEnd: number | null;
}

/**
 * The phone layout floats the letter bubble and lets the text wrap under it, so an "ab" that wrapped to a new line would
 * start under the bubble's column, where its hit box can neither be centred on it (it would cover the bubble) nor be moved
 * off the bubble with the mark still inside it. Such a mark is indented to where the first line's text starts (the left
 * margin returned, px); null keeps the natural margin. Indenting never changes the line the mark is on, and it is only
 * dropped when the mark clearly fits after the text again (0.5 px to spare), so placing again never flips it back and forth.
 */
export function wrapIndent(p: WrapInput): number | null {
  if (p.bubbleEnd === null || p.textLeft + p.gap >= p.bubbleEnd) return null; // the line start is clear of the bubble
  const onNewLine = p.indented ? p.lastRight + p.gap + p.markW > p.textRight - 0.5 : p.wrapped;
  return onNewLine ? round(p.bubbleEnd - p.textLeft) : null;
}
