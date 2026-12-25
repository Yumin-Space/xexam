// v3.9: what the newest set was drawn from ("Same as last time", "Practise again"): the record, and what this browser noted when it
// saved it. A record names the banks its questions came from, so a bank that was ticked and gave none is known only by the note.
import { choiceOf, lastScope, type ChoiceNote, type LastScope } from '../domain/last-scope.ts';
import type { Choice } from '../domain/choice.ts';
import type { RecordSummary } from '../types/api.ts';
import { S, type ResultState } from './store.ts';
import { choiceKey, storageOwner } from './storage-keys.ts';

function readNote(): ChoiceNote | null {
  const id = storageOwner();
  try {
    const d = id == null ? null : (JSON.parse(localStorage.getItem(choiceKey(id)) ?? 'null') as ChoiceNote | null);
    return d && Array.isArray(d.sheets) && typeof d.record === 'number' && d.n >= 1 ? d : null;
  } catch {
    return null;
  }
}

/** The result has its record now. Earlier questions again are no choice: the note of the set before stays */
export function noteChoice(R: Pick<ResultState, 'recordId' | 'mode' | 'choice'>): void {
  const id = storageOwner();
  if (id == null || R.recordId == null || !R.choice || R.mode === 'retry') return;
  try {
    localStorage.setItem(choiceKey(id), JSON.stringify({ ...R.choice, record: R.recordId } satisfies ChoiceNote));
  } catch {
    /* full or blocked: the record tells what it can */
  }
}

/** What the newest set was drawn from, as far as it still exists */
export const lastRoundScope = (records: readonly RecordSummary[] | null = S.records): LastScope | null => lastScope(records, S.banks, readNote());

/** The choice behind a record, for a set made of its questions; null: it does not say */
export function choiceOfRecord(rec: RecordSummary): Choice | null {
  const s = lastRoundScope([rec]);
  return s && choiceOf(s);
}
