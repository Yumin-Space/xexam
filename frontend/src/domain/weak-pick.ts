// v3.9: a short round out of the wrong-answer notebook. All of its questions at once is a session nobody finishes on the way
// to work, so a few are drawn: first those one right answer away from leaving the notebook, then the ones missed most often.
// Pure: no DOM, no network.
import type { Progress, QuestionStat } from '../types/api.ts';
import { masterStreakOf, shuffle } from './grading.ts';

/** Questions of one short round */
export const WEAK_ROUND = 10;

/** Right answers in a row that are still missing until the question leaves the notebook (at least 1) */
export const leftOf = (stat: QuestionStat | undefined, masterStreak: number): number => Math.max(1, masterStreak - (stat?.streak ?? 0));

/** How many questions this set has just taken out of the notebook: the right answer that was still missing was given in it (read from
 *  the progress of its own save, before any other round) */
export function outNow(results: ReadonlyArray<{ q: { id: string }; correct: boolean }>, progress: Progress | null | undefined): number {
  const ms = masterStreakOf(progress);
  return results.filter((r) => {
    const st = progress?.questions?.[r.q.id];
    return r.correct && !!st && st.wrong > 0 && st.streak === ms;
  }).length;
}

/** `n` of the questions, in random order; equals are drawn at random, so the next round is not the same one */
export function pickWeak<T extends { id: string }>(
  qs: readonly T[], progress: Progress | null | undefined, n: number = WEAK_ROUND, random: () => number = Math.random,
): T[] {
  const ms = masterStreakOf(progress);
  const stat = (q: T): QuestionStat | undefined => progress?.questions?.[q.id];
  const near = (q: T): number => (leftOf(stat(q), ms) === 1 ? 0 : 1);
  const ranked = shuffle(qs, random).sort((a, b) => near(a) - near(b) || (stat(b)?.wrong ?? 0) - (stat(a)?.wrong ?? 0));
  return shuffle(ranked.slice(0, Math.max(0, Math.floor(n))), random);
}

/** The order of the notebook: missed most often first, then what was answered last; without either the order stays */
export function byMisses<T extends { id: string }>(qs: readonly T[], progress: Progress | null | undefined): T[] {
  const stat = (q: T): QuestionStat | undefined => progress?.questions?.[q.id];
  return qs.slice().sort((a, b) => (stat(b)?.wrong ?? 0) - (stat(a)?.wrong ?? 0) || (stat(b)?.at ?? '').localeCompare(stat(a)?.at ?? ''));
}
