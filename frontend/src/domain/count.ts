// The count field of Exam & practice: how many questions a start asks. `wish` is what the person typed (null = all of them); it
// outlives a scope that is smaller for a while. Pure: no DOM.
import { MAX_QUIZ } from './grading.ts';

/** How many of the `n` questions in scope are asked (0 only when there are none) */
export const effectiveCount = (wish: number | null, n: number): number => Math.min(Math.max(1, wish ?? n), n, MAX_QUIZ);

/** The wish behind a typed text: empty, no positive number, or as many as there are = all of them */
export function wishOf(raw: string, n: number): number | null {
  const v = parseInt(raw, 10);
  return Number.isFinite(v) && v >= 1 && v < Math.min(n, MAX_QUIZ) ? v : null;
}
