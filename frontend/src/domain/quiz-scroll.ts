// Where the page goes after "Check answer" when the verdict stands behind the action bar (v3.8). Pure arithmetic in client coordinates (px); pages/quiz.ts measures.

export interface VerdictBoxes {
  /** The verdict ("Correct" / "Wrong") */
  top: number;
  bottom: number;
  /** The top of the first marked option (chosen or right), null when there is none */
  marked: number | null;
  /** The top of the pinned action bar, and how much is pinned at the top of the screen */
  bar: number;
  topH: number;
}

/** Air between the verdict and the bar, room for the answer line under the verdict, and air under the top row */
const GAP = 12;
const LINE = 80;
const HEAD = 8;

/**
 * How far the page moves up so that the verdict is read without scrolling: 0 when it stands above the bar already. It goes on far
 * enough to show the answer line too, as long as the marked option stays on screen; the verdict itself never goes under the top row.
 */
export function verdictScroll(b: VerdictBoxes): number {
  const need = b.bottom + GAP - b.bar;
  if (need <= 0) return 0;
  const room = b.marked == null ? Infinity : b.marked - b.topH - HEAD;
  const by = Math.max(need, Math.min(need + LINE, room));
  return Math.max(0, Math.round(Math.min(by, b.top - b.topH - HEAD)));
}
