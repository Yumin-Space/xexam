// v3.8: the unfinished exams / practices the pages show: this browser's own copy, copies that wait for the server, and what the
// other devices left (S.unfinished). Normally that is one session; two devices that both started something offline give two.
import { cleanState } from '../domain/saved-merge.ts';
import { loadSaved, readCopy, readExtras, readState, type SavedSession } from './session-storage.ts';
import { S } from './store.ts';
import { unsentResults } from './unsent-results.ts';

export interface Unfinished {
  sv: SavedSession;
  /** Another device wrote last: which one and when (unix seconds); null = this browser */
  last: { ua: string | null; app: boolean; at: number } | null;
}

/** Newest first; only sessions of which the question bank still has a question */
export function unfinishedList(): Unfinished[] {
  const out: Array<Unfinished & { at: number }> = [];
  // A finished one whose result is still on its way is not unfinished
  const seen = new Set(unsentResults().map((b) => b.key));
  const add = (sv: SavedSession | null, last: Unfinished['last'], at: number): void => {
    if (!sv || seen.has(sv.key)) return;
    seen.add(sv.key);
    out.push({ sv, last, at });
  };
  const own = loadSaved(S.bank);
  const copy = own ? readCopy() : null;
  if (own) {
    const row = S.unfinished.find((r) => r.key === own.key);
    // Something changed here that the server does not have yet: this browser is the newest
    const waits = !copy || copy.rev === 0 || copy.dirty.length > 0 || !row || row.rev < copy.rev;
    add(own, waits || row.here ? null : { ua: row.ua, app: row.app, at: row.savedAt }, waits ? Number.MAX_SAFE_INTEGER : row.savedAt);
  }
  for (const p of readExtras().parked) add(readState(p.state, S.bank), null, S.unfinished.find((r) => r.key === p.state.key)?.savedAt ?? Number.MAX_SAFE_INTEGER);
  for (const r of S.unfinished) add(readState(cleanState(r.state), S.bank), r.here ? null : { ua: r.ua, app: r.app, at: r.savedAt }, r.savedAt);
  return out.sort((a, b) => b.at - a.at).map(({ sv, last }) => ({ sv, last }));
}

/** What the cards show (with the line about the results that wait), as one text */
const sigOf = (list: readonly Unfinished[]): string =>
  JSON.stringify([unsentResults().length, ...list.map(({ sv, last }) => [sv.key, sv.idx, sv.answered, sv.timed.timeUp, sv.timed.limit != null ? sv.elapsed : 0, last?.ua, last?.app, last?.at])]);

let drawn = '';

/** The list for the cards that are drawn now */
export function drawUnfinished(): Unfinished[] {
  const list = unfinishedList();
  drawn = sigOf(list);
  return list;
}

/** The cards on the page no longer say what is unfinished (a page is not drawn again for nothing) */
export const cardsStale = (): boolean => sigOf(unfinishedList()) !== drawn;
