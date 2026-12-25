// v3.9: the way on from a result: the sentence beside the score, and "another set": as many questions again from the same choice of
// banks and sheets, those never answered before first. Pure: no DOM, no network (pages/result.ts draws and starts).
import type { BankSummary, Mode, Progress, Question, RecordSummary } from '../types/api.ts';
import { bankOfKey, sheetKey, stillThere, type Choice } from './choice.ts';
import { poolOf, shuffle } from './grading.ts';
import { choiceOf, lastScope } from './last-scope.ts';

export interface NextSet {
  qs: Question[];
  mode: Mode;
  /** How many of them were never answered before */
  fresh: number;
  /** Handed on with the set */
  choice: Choice;
}

export interface DoneSet {
  /** The questions of the result */
  qs: readonly Question[];
  mode: Mode;
  exam: boolean;
  /** What it was drawn from; missing for a session that was started by an older version or came from another device */
  choice?: Choice | null;
}

export interface NextSources {
  /** Every question of the banks as they are now */
  questions: Question[];
  banks: readonly BankSummary[];
  /** The study records, newest first: where a round of earlier questions finds the choice it came from when it does not know it */
  records: readonly RecordSummary[] | null;
  progress: Progress | null | undefined;
}

/** What lastScope() reads of a record, taken from the result itself: the list of records may not have it yet */
function asRecord(done: DoneSet): RecordSummary {
  const ids = [...new Set(done.qs.map((q) => q.bank))];
  return {
    id: 0, at: '', banks: ids.map((id) => ({ id, name: '', deleted: false })), sheets: [...new Set(done.qs.map((q) => q.sheet))], mode: done.mode,
    total: done.qs.length, correct: 0, percent: 0, seconds: 0, answered: null, detail: false,
  };
}

/** The choice is not known: as good as the questions tell it, or (earlier questions again) the newest record with a bank of theirs */
function guess(done: DoneSet, src: NextSources): Choice | null {
  const own = done.mode === 'all' || done.mode === 'weak';
  const ids = new Set(done.qs.map((q) => q.bank));
  const last = lastScope(own ? [asRecord(done)] : src.records?.filter((r) => r.banks.some((b) => ids.has(b.id))) ?? null, src.banks);
  return last && choiceOf(last);
}

/**
 * Another set after this one, or null when there is nothing else to ask. The choice stays as it was: the same sheets (or the notebook
 * again), as many questions as were wanted. First come those never answered, then those answered before, and only to keep the number
 * those that were just asked. An exam is never drawn from more than one bank.
 */
export function nextSet(done: DoneSet, src: NextSources, random: () => number = Math.random): NextSet | null {
  const known = done.choice ?? guess(done, src);
  const choice = known && stillThere(known, src.banks);
  if (!choice || (done.exam && new Set(choice.sheets.map(bankOfKey)).size > 1)) return null;
  const mode: Mode = choice.weak ? 'weak' : 'all';
  const asked = new Set(done.qs.map((q) => q.id));
  const pool = poolOf(src.questions, new Set(choice.sheets), mode, src.progress, (q) => sheetKey(q.bank, q.sheet));
  const turn = (q: Question): number => (asked.has(q.id) ? 2 : src.progress?.questions?.[q.id]?.attempts ? 1 : 0);
  if (!pool.some((q) => turn(q) < 2)) return null;
  const qs = shuffle(pool, random).sort((a, b) => turn(a) - turn(b)).slice(0, Math.max(1, choice.n));
  return { qs: shuffle(qs, random), mode, fresh: qs.filter((q) => turn(q) === 0).length, choice };
}

/** The sentence beside the score: all right; right as far as it goes; nothing done; 80 % and more; 60 % and more; below */
export type ScoreSay = 'perfect' | 'rest' | 'none' | 'strong' | 'half' | 'start';

/** `open`: questions without an answer. They are not wrong, so a result without a wrong answer never speaks of mistakes */
export function scoreSay(x: { pct: number; good: number; wrong: number; open: number }): ScoreSay {
  if (x.wrong === 0) return x.open === 0 ? 'perfect' : x.good > 0 ? 'rest' : 'none';
  return x.pct >= 80 ? 'strong' : x.pct >= 60 ? 'half' : 'start';
}
