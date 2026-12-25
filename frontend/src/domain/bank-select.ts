// The checked banks and sheets of Bank management (v1.1, BL-3): what a deletion of the selection means. Pure: no DOM.
// A bank whose every listed sheet is checked goes whole (the bank route); a partly checked bank loses only its checked sheets (the
// sheet route, which the server refuses for AI banks and for "all sheets"); an AI bank has only its one sheet, so it can only
// go whole.

export interface SelBank {
  id: number;
  /** An AI bank: its one sheet is only part of the bank */
  ai: boolean;
  /** The sheets that can be ticked (pickableSheets) */
  sheets: readonly string[];
}

/**
 * The sheets of a bank that its card lists and that can be ticked: those with usable questions. A sheet that is retired as a
 * whole is not shown, so it must not decide whether "everything" is ticked. A bank with nothing usable keeps all its names, so
 * it can still be selected and deleted.
 */
export function pickableSheets(sheets: ReadonlyArray<{ name: string; usable: number }>): string[] {
  const shown = sheets.filter((s) => s.usable > 0);
  return (shown.length > 0 ? shown : sheets).map((s) => s.name);
}

export type ImportMode = 'new' | 'update';

/**
 * Keeps the choice of the Excel import valid when banks come and go. `banks` are the ones an Excel file can update (no AI banks).
 * A vanished target never silently becomes another bank: the choice goes back to "new bank".
 */
export function importChoice(banks: ReadonlyArray<{ id: number }>, mode: ImportMode, updateId: number | null): { mode: ImportMode; updateId: number | null } {
  const lost = updateId != null && !banks.some((b) => b.id === updateId);
  return { mode: lost || banks.length === 0 ? 'new' : mode, updateId: (lost ? null : updateId) ?? banks[0]?.id ?? null };
}

/** The key of one checked sheet */
export const sheetSelKey = (bank: number, sheet: string): string => `${bank}\u0000${sheet}`;

export interface DeletionPlan {
  /** Banks that go whole, in list order */
  banks: number[];
  /** Banks that lose only the named sheets, in list order (the sheet names in the bank's own order) */
  parts: Array<{ id: number; sheets: string[] }>;
}

/** What deleting the checked sheets does */
export function deletionPlan(keys: Iterable<string>, banks: readonly SelBank[]): DeletionPlan {
  const set = new Set(keys);
  const plan: DeletionPlan = { banks: [], parts: [] };
  for (const b of banks) {
    const picked = b.sheets.filter((s) => set.has(sheetSelKey(b.id, s)));
    if (picked.length === 0) continue;
    if (picked.length === b.sheets.length || b.ai) plan.banks.push(b.id);
    else plan.parts.push({ id: b.id, sheets: picked });
  }
  return plan;
}

/** How many sheets (of the listed banks) are checked */
export function selectionCount(keys: Iterable<string>, banks: readonly SelBank[]): number {
  const set = new Set(keys);
  let n = 0;
  for (const b of banks) for (const s of b.sheets) if (set.has(sheetSelKey(b.id, s))) n += 1;
  return n;
}

/** Some but not all sheets of a bank are checked (the bank box shows the dash) */
export function partlySelected(keys: Iterable<string>, bank: SelBank): boolean {
  const set = new Set(keys);
  const n = bank.sheets.filter((s) => set.has(sheetSelKey(bank.id, s))).length;
  return n > 0 && n < bank.sheets.length;
}
