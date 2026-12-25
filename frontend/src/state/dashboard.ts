// v2.5: the Home dashboard's data. The last result is kept in memory, so the page paints at once and refreshes in the
// background on each visit; it never polls and is forgotten on sign-out. Nothing is written to the browser's storage.
// v3.8: coming back to a Home that stayed open for a minute or longer reads it again too (the app of a phone mostly sits there).
// The study records follow the server's digest (state/digests.ts). Only an older server that sends none makes each visit read them
// again (state/dash-visit.ts), except the visit right after the app's start, which has just read them.
import { fetchDashboard, type Dashboard } from '../api/dashboard.ts';
import { fetchRecords } from '../api/progress.ts';
import { onRouteChange, render, renderSoon } from './actions.ts';
import { refreshAssess } from './dash-assess.ts';
import { homeStale, loadVisit, takeRecordsRead } from './dash-visit.ts';
import { onStudyChanged, studyKnown } from './digests.ts';
import { onClearUserData, S } from './store.ts';

let last: Dashboard | null = null;
let failed = false;
let inflight = false;
/** The current visit already asked (a re-render of the page must not ask again) */
let asked = false;
/** When the data was asked for last (ms) */
let readAt: number | null = null;
/** Bumped on sign-out: an answer that arrives after it belongs to the previous user and is dropped */
let epoch = 0;

export interface DashView {
  data: Dashboard | null;
  /** Nothing to show yet and the request failed */
  error: boolean;
  /** Nothing to show yet and the request is running */
  loading: boolean;
}

export const dashView = (): DashView => ({ data: last, error: failed && !last, loading: !last && !failed });

function load(): void {
  if (inflight) return;
  inflight = true;
  asked = true;
  readAt = Date.now();
  const mine = epoch;
  const records = takeRecordsRead() || studyKnown() ? async () => null : fetchRecords;
  let changed = true;
  void loadVisit({ dashboard: fetchDashboard, records })
    .then(({ data, records }) => {
      if (mine !== epoch) return;
      if (records) {
        S.records = records.records;
        S.recordsRetention = records.retention;
      }
      changed = records != null || !last || JSON.stringify(data ?? last) !== JSON.stringify(last);
      // A failed refresh keeps what is already on screen
      if (data) last = data;
      failed = !data;
    })
    .finally(() => {
      inflight = false;
      // (the page is not drawn again for the same numbers, unless it shall ask once more: the records changed meanwhile)
      if (mine === epoch && (changed || !asked) && S.route.name === 'home') renderSoon();
    });
}

/** Called by every paint of the page: one request per visit */
export function ensureDashboard(): void {
  if (!asked) load();
}

/** The person is back on a Home that stayed open: numbers that are old by now, and the day's assessments, are read again */
function back(): void {
  const page = S.phase === 'ready' && S.user && !S.authView ? S.route.name : null;
  if (!homeStale({ page, hidden: document.visibilityState === 'hidden', readAt, now: Date.now() })) return;
  load();
  refreshAssess();
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', back);
  window.addEventListener('focus', back);
}

/** The quiet retry button of a failed block */
export function retryDashboard(): void {
  failed = false;
  load();
  render();
}

onRouteChange((from) => {
  takeRecordsRead();
  if (from.name === 'home') asked = false;
});
// v3.8: something was studied on another device (or just saved here): the next paint of the page asks again; what is there stays
// on screen until the answer is here
onStudyChanged(() => {
  asked = false;
});
onClearUserData(() => {
  takeRecordsRead();
  epoch++;
  last = null;
  failed = false;
  inflight = false;
  asked = false;
  readAt = null;
});
