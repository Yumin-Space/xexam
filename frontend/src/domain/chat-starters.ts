// v3.9: the three opening notes of an empty AI chat: which ones, and the facts of the first one. Pure: no DOM, no texts
// (components/chat-starters.ts words them). A tap only fills the message box; nothing is sent.
import type { RecordSummary } from '../types/api.ts';

/** What the user practises now, as the newest records say it */
export interface PracticeNow {
  /** The name of the bank of the newest record over one bank that still exists */
  bank: string;
  /** Correct answers in percent over the newest records of this bank alone */
  pct: number;
}

export type StarterId = 'plan' | 'firstWeek' | 'similar' | 'mnemonic';

/** "Lately": as many records of the bank as the percentage looks back on */
export const LATELY = 5;

/** The questions of a record that count: a practice question that was not checked is no mistake (null: a record from before v0.5) */
const countedOf = (r: RecordSummary): number => r.answered ?? r.total;

/**
 * null: no record that says how one bank goes. `records` newest first, as the server lists them. A round over several banks (the
 * wrong-answer notebook mixes them) says nothing about one of them, and one without an answer says nothing at all.
 */
export function practiceNow(records: readonly RecordSummary[] | null): PracticeNow | null {
  const single = (records ?? []).filter((r) => r.banks.length === 1 && countedOf(r) > 0);
  const bank = single.find((r) => !r.banks[0]!.deleted)?.banks[0];
  if (!bank) return null;
  const recent = single.filter((r) => r.banks[0]!.id === bank.id).slice(0, LATELY);
  const sum = (of: (r: RecordSummary) => number): number => recent.reduce((n, r) => n + of(r), 0);
  return { bank: bank.name, pct: Math.round((100 * sum((r) => r.correct)) / sum(countedOf)) };
}

/** The notes in their order: a review plan for somebody who has practised, how to begin for somebody new */
export const starterIds = (now: PracticeNow | null): readonly StarterId[] => [now ? 'plan' : 'firstWeek', 'similar', 'mnemonic'];
