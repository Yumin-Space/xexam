// Deleting study records: one record (its row in the list, its own page) or all of them (the end of the list).
import { ApiError } from '../api/client.ts';
import { deleteAllRecords, deleteRecord } from '../api/progress.ts';
import { kindOf } from '../domain/attempt.ts';
import { errorText } from '../i18n/errors.ts';
import { t, tn } from '../i18n/index.ts';
import { applyRecordsDeleted, navigate, render } from '../state/actions.ts';
import { onStudyChanged, refreshRecords } from '../state/digests.ts';
import { S } from '../state/store.ts';
import type { RecordSummary } from '../types/api.ts';
import { ask, askCheck } from '../utils/dialog.ts';
import { toast } from '../utils/toast.ts';

export const DELETE_ALL_ID = 'rec-delete-all';

/** A delete request is running (or the list is read again before the question about all of them) */
let busy = false;
export const deleteBusy = (): boolean => busy;

/** The answer may come after the person went on: a quiz they started meanwhile is not drawn again under their hands */
function redraw(): void {
  if (S.route.name !== 'quiz') render();
}

/** The list was read again: a detail kept from before whose record is no longer in it must not open as if it still existed */
function forgetGone(): void {
  const left = new Set((S.records ?? []).map((r) => r.id));
  for (const id of [...S.recordCache.keys()]) if (!left.has(id)) S.recordCache.delete(id);
}
onStudyChanged(forgetGone);

/** `gone`: called once the record no longer exists (deleted now, or already on another device), before the page is drawn again */
export async function removeOne(r: RecordSummary, gone: () => void): Promise<void> {
  if (busy) return;
  const ok = await ask({
    title: t('records.deleteOne.title'),
    body: t(kindOf(r) === 'practice' ? 'records.deleteOne.bodyPractice' : 'records.deleteOne.body', { at: r.at, pct: r.percent }),
    ok: t('records.deleteOne.ok'),
    cancel: t('common.cancel'),
    danger: true,
  });
  if (!ok || busy) return;
  const me = S.user?.id;
  busy = true;
  redraw();
  try {
    const res = await deleteRecord(r.id);
    if (S.user?.id !== me) return;
    applyRecordsDeleted(res);
    toast(t('records.deleteOne.done'));
    gone();
  } catch (e) {
    if (S.user?.id !== me) return;
    if (!(e instanceof ApiError && e.status === 404)) {
      toast(t('records.deleteFailed', { reason: errorText(e) }), 6000);
      return;
    }
    toast(t('records.deleteOne.already'), 3500);
    // Already deleted on another device or in another tab: it goes here too, then the list is brought up to date
    S.recordCache.delete(r.id);
    if (S.records) S.records = S.records.filter((x) => x.id !== r.id);
    gone();
    refreshRecords().then(() => {
      forgetGone();
      redraw();
    }, () => {});
  } finally {
    busy = false;
    redraw();
  }
}

/** On the page of record `id`: to the list, in place of that page (Back must not lead to a record that is gone) */
export function leaveRecord(id: number): void {
  if (S.route.name === 'record' && S.route.id === id) navigate({ name: 'records' }, { replace: true });
}

/** The records are read again before the question, so that its number is true, and only the records it counted are deleted */
export async function removeAll(): Promise<void> {
  if (busy || !S.records?.length) return;
  const me = S.user?.id;
  busy = true;
  redraw();
  try {
    await refreshRecords();
    forgetGone();
  } catch (e) {
    if (S.user?.id === me) toast(t('records.deleteFailed', { reason: errorText(e) }), 6000);
    return;
  } finally {
    busy = false;
    redraw();
  }
  const list = S.records;
  if (S.user?.id !== me || S.route.name !== 'records' || !list?.length) return;
  // The button was disabled for a moment and lost the focus: the dialog gives it back there
  document.getElementById(DELETE_ALL_ID)?.focus({ preventScroll: true });
  const upTo = Math.max(...list.map((r) => r.id));
  const r = await askCheck({
    title: t('records.deleteAll.title'),
    body: tn('records.deleteAll.body', list.length),
    ok: t('records.deleteAll.ok'),
    cancel: t('common.cancel'),
    danger: true,
    check: { label: t('records.deleteAll.check'), hint: t('records.deleteAll.checkHint') },
  });
  if (!r.ok || busy || S.user?.id !== me) return;
  busy = true;
  redraw();
  try {
    const res = await deleteAllRecords(r.checked, upTo);
    if (S.user?.id !== me) return;
    applyRecordsDeleted(res);
    toast(r.checked ? t('records.deleteAll.doneStats') : t('records.deleteAll.done'), 4500);
  } catch (e) {
    if (S.user?.id === me) toast(t('records.deleteFailed', { reason: errorText(e) }), 6000);
  } finally {
    busy = false;
    redraw();
  }
}
