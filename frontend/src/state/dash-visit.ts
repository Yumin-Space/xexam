// v2.5: what one visit of the Home dashboard reads: the dashboard data and, beside it, the study records. The records are
// read again on every visit because the greeting's "last studied" and the AI study assessment's newest-record time come
// from them: a record saved on another device or tab since the list was loaded would otherwise give a stale time, and the
// saved assessment (stored with the server's newest time) would never be found again. v3.8: a server that tells when the records
// changed (state/digests.ts) makes that second read needless. Pure, so it runs under node --test.

/** v3.5: how long the records read by the app's start count as just read */
const JUST_READ_MS = 5000;
let recordsReadAt: number | null = null;

/** The app's start has just read the records: the first dashboard visit right after it need not read them again */
export function noteRecordsRead(now = Date.now()): void {
  recordsReadAt = now;
}

/** Whether the records were read a moment ago by the app's start; answers true once, so every later visit reads them */
export function takeRecordsRead(now = Date.now()): boolean {
  const at = recordsReadAt;
  recordsReadAt = null;
  return at != null && now >= at && now - at <= JUST_READ_MS;
}

/** v3.8: how old what Home shows may be when the person comes back to a page that stayed open there */
export const HOME_STALE_MS = 60_000;

/** Whether Home reads its data again when it comes back into view: `readAt` = when it asked last (null = never) */
export function homeStale(o: { page: string | null; hidden: boolean; readAt: number | null; now: number }): boolean {
  // (a clock that was set back counts as old)
  return o.page === 'home' && !o.hidden && o.readAt != null && (o.now - o.readAt >= HOME_STALE_MS || o.now < o.readAt);
}

export interface VisitFetchers<D, R> {
  dashboard: () => Promise<D>;
  records: () => Promise<R>;
}

export interface VisitResult<D, R> {
  /** The dashboard data, null when its request failed */
  data: D | null;
  /** The fresh records, null when their request failed (the page keeps the list it has) */
  records: R | null;
}

/** Both requests at once; never rejects, and a failed records request never fails the dashboard */
export async function loadVisit<D, R>(f: VisitFetchers<D, R>): Promise<VisitResult<D, R>> {
  const [d, r] = await Promise.allSettled([f.dashboard(), f.records()]);
  return {
    data: d.status === 'fulfilled' ? d.value : null,
    records: r.status === 'fulfilled' ? r.value : null,
  };
}
