// The questions of an unfinished exam / practice against the question banks as they are now. Pure: used when a saved session is
// read (state/session-storage.ts) and, v3.8, when the banks are read again while a quiz is open (state/actions.ts).
import type { Question } from '../types/api.ts';
import { stateOf, type Answer } from './grading.ts';
import { readStrikes, type Strikes } from './strike.ts';

/** What is left of a stored answer: only options / choices the question has now, at most one for a single choice; undefined = nothing */
export function cleanAnswer(q: Question, raw: unknown): Answer | undefined {
  if (!Array.isArray(raw)) return undefined;
  if (q.kind === 'hotspot') {
    const norm = q.items.map((it, i) => {
      const v: unknown = raw[i];
      return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < it.choices.length ? v : null;
    });
    return norm.some((x) => x != null) ? norm : undefined;
  }
  // Keep only options that actually exist in the question; dedupe; at most one for single choice
  const have = new Set(q.options.map((o) => o.key));
  let keys = [...new Set(raw.filter((k): k is string => typeof k === 'string' && have.has(k)))];
  if (q.kind === 'single') keys = keys.slice(0, 1);
  return keys.length ? keys : undefined;
}

export interface QuizParts {
  qs: Question[];
  answers: Record<string, Answer>;
  checked: Set<string>;
  strikes: Strikes;
}

const same = (a: Question, b: Question): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The open quiz after the banks were read again: a question that was changed (a corrected answer key, another text) takes its new
 * content, and an answer that no longer fits is dropped (a checked question is then open again). A question that is gone stays as it
 * was: the server says at the end which ones do not count. `changed`: the ids; null = nothing to do.
 */
export function renewQuiz(quiz: QuizParts, bank: readonly Question[]): (QuizParts & { changed: Set<string> }) | null {
  const byId = new Map(bank.map((q) => [q.id, q] as const));
  const changed = new Set<string>();
  const qs = quiz.qs.map((old) => {
    const now = byId.get(old.id);
    if (!now || same(old, now)) return old;
    changed.add(old.id);
    return now;
  });
  if (!changed.size) return null;
  const answers = { ...quiz.answers };
  const checked = new Set(quiz.checked);
  for (const q of qs) {
    if (!changed.has(q.id)) continue;
    const a = cleanAnswer(q, answers[q.id]);
    if (a === undefined) delete answers[q.id];
    else answers[q.id] = a;
    if (stateOf(q, a) === 0) checked.delete(q.id);
  }
  return { qs, answers, checked, strikes: readStrikes(quiz.strikes, qs, answers, checked), changed };
}
