// v3.9: the minutes that Exam & practice proposes for a timed exam, and the steps of the two buttons beside the field. Pure: no DOM.
import { LIMIT_MAX_MINUTES, LIMIT_MIN_MINUTES, parseLimitMinutes } from './exam-timer.ts';

/** A comfortable pace: a minute and a half for each question */
const MINUTES_EACH = 1.5;
/** One press of − / + */
export const LIMIT_STEP = 5;

const clamp = (n: number): number => Math.min(LIMIT_MAX_MINUTES, Math.max(LIMIT_MIN_MINUTES, n));

/** The proposal for `n` questions: rounded up to the next five minutes (5 questions: 10, 20 questions: 30) */
export const suggestMinutes = (n: number): number => clamp(Math.max(1, Math.ceil((Math.max(0, n) * MINUTES_EACH) / LIMIT_STEP)) * LIMIT_STEP);

/**
 * What the field holds after − (dir -1) or + (dir 1): the next multiple of five on that side (33 → 30 or 35), never above the
 * limit; − ends at five, and a shorter time that was typed stays. A text that is no valid time starts again from the proposal.
 */
export function stepMinutes(raw: string, dir: -1 | 1, n: number): number {
  const p = parseLimitMinutes(raw);
  if (!p.ok) return suggestMinutes(n);
  if (dir > 0) return Math.min(LIMIT_MAX_MINUTES, (Math.floor(p.minutes / LIMIT_STEP) + 1) * LIMIT_STEP);
  return Math.min(p.minutes, Math.max(LIMIT_STEP, (Math.ceil(p.minutes / LIMIT_STEP) - 1) * LIMIT_STEP));
}

/** The time for one question with one decimal ("1.5"), null while the text is no valid time or there is no question */
export function minutesEach(raw: string, n: number): string | null {
  const p = parseLimitMinutes(raw);
  return p.ok && n > 0 ? String(Math.max(0.1, Math.round((p.minutes / n) * 10) / 10)) : null;
}
