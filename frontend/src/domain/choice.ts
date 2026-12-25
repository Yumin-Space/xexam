// v3.9: what a person chose for a set of questions. It goes along from the start of a set to its result and into the next set, because
// the questions do not tell it: those never answered come first, so a set can leave out a whole sheet or bank that was ticked.
// Pure: no DOM, no network.
import type { BankSummary, Mode, Question } from '../types/api.ts';

const SEP = '\u0001';

/** Selection key of one sheet of one bank (sheet names repeat across banks) */
export const sheetKey = (bankId: number, sheet: string): string => `${bankId}${SEP}${sheet}`;
export const isSheetKey = (x: string): boolean => /^\d+$/.test(x.slice(0, Math.max(0, x.indexOf(SEP))));
export const bankOfKey = (key: string): number => Number(key.slice(0, key.indexOf(SEP)));
const sheetOfKey = (key: string): string => key.slice(key.indexOf(SEP) + 1);

export interface Choice {
  /** The ticked sheets, as sheetKey(); for a round of the whole wrong-answer notebook every sheet */
  sheets: readonly string[];
  /** How many questions were wanted; a set has fewer when there are not so many */
  n: number;
  /** Drawn from the wrong-answer notebook */
  weak: boolean;
}

const usableKeys = (banks: readonly BankSummary[]): string[] => banks.flatMap((b) => b.sheets.filter((s) => s.usable > 0).map((s) => sheetKey(b.id, s.name)));

/** The whole wrong-answer notebook of these banks, `n` questions of it */
export const wholeNotebook = (banks: readonly BankSummary[], n: number): Choice => ({ sheets: usableKeys(banks), n, weak: true });

/** The choice without the sheets that are gone or have no question left; null when none is left */
export function stillThere(choice: Choice, banks: readonly BankSummary[]): Choice | null {
  const there = new Set(usableKeys(banks));
  const sheets = choice.sheets.filter((k) => there.has(k));
  return sheets.length ? { ...choice, sheets } : null;
}

/**
 * The sheet names that a record keeps: those it was drawn from, so far as they are in a bank its questions came from (the record page
 * names the banks of the questions). A round of the notebook or of earlier questions names the sheets of its questions.
 */
export function recordSheets(mode: Mode, qs: ReadonlyArray<Pick<Question, 'bank' | 'sheet'>>, choice: Choice | null | undefined): string[] {
  const banks = new Set(qs.map((q) => q.bank));
  const chosen = mode === 'all' ? (choice?.sheets ?? []).filter((k) => banks.has(bankOfKey(k))).map(sheetOfKey) : [];
  return [...new Set([...chosen, ...qs.map((q) => q.sheet)])];
}
