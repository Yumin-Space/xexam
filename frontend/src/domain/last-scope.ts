// "Same as last time" on Exam & practice: what the newest record was drawn from, as far as it still exists. Pure: no DOM.
// A record knows its banks and the sheets its questions came from, not which sheets were ticked:
// - a sheet name is not tied to a bank, so it only counts inside the record's own banks;
// - a random draw (20 of 300) can miss a small sheet that was ticked. Such a sheet is ticked again when missing it was not
//   unlikely; without that the choice would shrink a little every day;
// - of a notebook round only the banks are kept: a sheet without a wrong question then may have one now.
import type { BankSummary, RecordSummary } from '../types/api.ts';

export interface LastScope {
  /** The banks that are left, in list order, and their sheets */
  banks: Array<{ id: number; name: string; sheets: string[] }>;
  /** It was drawn from the wrong-answer notebook */
  weak: boolean;
  /** How many questions it had */
  total: number;
}

/** A sheet that a random draw misses with at least this chance counts as ticked */
const MISS_CHANCE = 0.05;

/**
 * The chance that `total` questions drawn from `named` + `usable` (none twice) hold none of the `usable` ones. When every
 * question of the named sheets was asked, those sheets were the choice: 0.
 */
function missChance(named: number, usable: number, total: number): number {
  if (total >= named) return 0;
  let p = 1;
  for (let i = 0; i < usable; i++) p *= (named - total + usable - i) / (named + usable - i);
  return p;
}

/** Null when there is no such record, or nothing of it is left. Repeating the wrong answers of a result is not a choice of banks. */
export function lastScope(records: readonly RecordSummary[] | null, banks: readonly BankSummary[]): LastScope | null {
  const r = records?.find((x) => x.mode === 'all' || x.mode === 'weak');
  if (!r) return null;
  const weak = r.mode === 'weak';
  const ids = new Set(r.banks.map((b) => b.id));
  const own = banks.filter((b) => ids.has(b.id)).map((b) => ({ id: b.id, name: b.name, sheets: b.sheets.filter((s) => s.usable > 0) }));
  const named = own.flatMap((b) => b.sheets).filter((s) => r.sheets.includes(s.name));
  if (named.length === 0) return null;
  const drawnFrom = named.reduce((n, s) => n + s.usable, 0);
  const missed = (usable: number): boolean => missChance(drawnFrom, usable, r.total) >= MISS_CHANCE;
  const left = own
    .map((b) => ({ ...b, sheets: b.sheets.filter((s) => weak || r.sheets.includes(s.name) || missed(s.usable)).map((s) => s.name) }))
    .filter((b) => b.sheets.length > 0);
  return { banks: left, weak, total: r.total };
}
