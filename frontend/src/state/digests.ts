// v3.8: what this account did on another device, told by two digests of the sign-in state (GET /api/auth/state): `study` stands
// for the records and the wrong-question statistics, `prefs` for the settings. A digest is read before the data it stands for and
// kept only once that data is here, so a change in between is seen at the next check. An older server sends none: then nothing is
// compared. (The third one, `saved`, belongs to state/saved-sync.ts.)
import { fetchAuthState } from '../api/auth.ts';
import { fetchProgress, fetchRecords } from '../api/progress.ts';
import type { AuthState } from '../types/api.ts';
import { noteRecordsRead } from './dash-visit.ts';
import { refreshSettings } from './preferences.ts';
import { S } from './store.ts';

let study: string | null = null;
let prefs: string | null = null;

/** The start has read everything, after this auth state */
export function keepDigests(st: AuthState): void {
  study = st.study ?? null;
  prefs = st.prefs ?? null;
}

/** The server tells when the records changed (an older one does not): then nobody has to read them on every visit */
export const studyKnown = (): boolean => study !== null;

const studyHooks: Array<() => void> = [];
/** Called when the records and statistics were read again (the dashboard then asks for its data once more) */
export const onStudyChanged = (fn: () => void): void => {
  studyHooks.push(fn);
};

export async function refreshRecords(): Promise<void> {
  const r = await fetchRecords();
  S.records = r.records;
  S.recordsRetention = r.retention;
}

let studyRun: Promise<void> | null = null;

/** Reads the records and the statistics again. `digest`: just read; left out, it is read first */
function readStudy(digest?: string): Promise<void> {
  studyRun ??= (async () => {
    const me = S.user?.id;
    const now = digest ?? (await fetchAuthState().catch(() => null))?.study;
    const [records, progress] = await Promise.all([fetchRecords(), fetchProgress()]);
    if (me == null || S.user?.id !== me) return;
    S.records = records.records;
    S.recordsRetention = records.retention;
    S.progress = progress;
    noteRecordsRead();
    if (now !== undefined) study = now;
    for (const fn of studyHooks) fn();
  })().finally(() => {
    studyRun = null;
  });
  return studyRun;
}

/** After this page saved or deleted something: the new digest is kept with the data, so the next check reads nothing again */
export async function refreshStudy(): Promise<void> {
  if (study == null) {
    await refreshRecords();
    return;
  }
  // One that is running may have started before this page's own change
  await studyRun?.catch(() => {});
  await readStudy();
}

/** A check of the sign-in state brought this digest; `redraw` is called when something new was read */
export function learnStudy(digest: string | undefined, redraw: () => void): void {
  if (digest === undefined || digest === study || studyRun) return;
  readStudy(digest).then(redraw, () => {
    /* the next check tries again */
  });
}

let prefsRun = false;

/** The same for the settings; nothing is taken while a change of this page is on its way */
export function learnPrefs(digest: string | undefined, redraw: () => void): void {
  if (digest === undefined || digest === prefs || prefsRun) return;
  prefsRun = true;
  refreshSettings().then((r) => {
    if (r === 'waiting') return;
    prefs = digest;
    if (r === 'changed') redraw();
  }, () => {
    /* the next check tries again */
  }).finally(() => {
    prefsRun = false;
  });
}
