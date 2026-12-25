// AI bank generation and file import: the module state of the progress cards, the client-only upload, the polling of a
// running job and the moments that follow a job's end (v1.1, GB-7, IM-5, IM-7, P-18). Nothing is stored in the browser.
// The pure rules (what a card shows, how fast to poll) live in domain/ai-gen.ts and domain/ai-import.ts.
import { cancelGen, dismissGen, fetchGenJob, jobOfError, startGen, type StartBody } from '../api/ai-gen.ts';
import { confirmImport as confirmImportRequest, uploadImport } from '../api/ai-import.ts';
import { activeJob, applyItems, emptyItems, finishedBetween, pollInterval, wantsItems, type ItemsState } from '../domain/ai-gen.ts';
import { awaitsConfirm, pctOf, type UploadState } from '../domain/ai-import.ts';
import { errorText } from '../i18n/errors.ts';
import { t, uiLang } from '../i18n/index.ts';
import type { GenItem, GenJob, ImportFileType } from '../types/api.ts';
import { toast } from '../utils/toast.ts';
import { onRouteChange, onSignedIn, refreshAi, refreshLibrary, render } from './actions.ts';
import { aiGenStatus, aiStatus, onAiStatusChange, refreshAiStatus, setAiGenJob } from './ai.ts';
import { onClearUserData, S } from './store.ts';

// ---------------------------------------------------------------- subscriptions of the cards and buttons

const subs = new Map<() => void, Element>();
let pruning = false;

/** Forgets the elements that are not in the page: a subscription holds its element, and that the whole old page */
function prune(): void {
  pruning = false;
  for (const [run, el] of subs) if (!el.isConnected) subs.delete(run);
}

/**
 * `fn` runs whenever the job state or the upload changes, for as long as `el` is in the page. A page is built and put into the
 * document in one task, so a moment after a subscription the elements of the pages before are the ones outside it: they are
 * dropped then, also for somebody who never starts a job (every redraw of a page subscribes again).
 */
export function subscribeGen(el: Element, fn: () => void): void {
  const run = (): void => {
    if (!el.isConnected) {
      subs.delete(run);
      return;
    }
    fn();
  };
  subs.set(run, el);
  if (pruning) return;
  pruning = true;
  setTimeout(prune, 0);
}

function notify(): void {
  for (const fn of [...subs.keys()]) fn();
}

// ---------------------------------------------------------------- the client-only upload (IM-5)

export interface UploadView extends UploadState {
  abort: () => void;
}

let upload: UploadView | null = null;

export const currentUpload = (): UploadView | null => upload;

/** Starts the upload of a checked file; resolves with `null` on success (the job is in the status), 'aborted', or the refusal's text */
export async function startUpload(file: File, type: ImportFileType): Promise<null | 'aborted' | string> {
  if (upload) return null;
  const ctrl = new AbortController();
  const view: UploadView = { name: file.name, size: file.size, type, loaded: 0, total: file.size, abort: () => ctrl.abort() };
  upload = view;
  notify();
  try {
    const a = await uploadImport(file, uiLang(), (loaded, total) => {
      const before = pctOf(view.loaded, view.total);
      view.loaded = loaded;
      view.total = total;
      // the browser reports every few KB; the card shows whole percents
      if (pctOf(loaded, total) !== before) notify();
    }, ctrl.signal);
    upload = null;
    setAiGenJob(a.job, a.gen);
    toast(t('aigen.imp.toast.uploaded'), 3500);
    void refreshAi(true);
    scrollToCard();
    return null;
  } catch (e) {
    upload = null;
    notify();
    if (e instanceof Error && e.name === 'AbortError') return 'aborted';
    syncJobFromError(e);
    return errorText(e);
  }
}

// ---------------------------------------------------------------- actions

/** A 409 carries the job that is in the way (SEC-7: it may be null): keep the status in line with it */
function syncJobFromError(e: unknown): void {
  const j = jobOfError(e);
  if (j) setAiGenJob(j);
}

/** Starts a generation (API-U2); resolves with an error text, or null when it started */
export async function startGeneration(body: StartBody): Promise<string | null> {
  try {
    const a = await startGen(body);
    setAiGenJob(a.job, a.gen);
    toast(t('aigen.toast.started'), 3500);
    void refreshAi(true);
    scrollToCard();
    return null;
  } catch (e) {
    syncJobFromError(e);
    return errorText(e);
  }
}

/**
 * Cancels (or declines) a job; the toast says which. A decline only ends an import that still waits for its confirmation (one
 * confirmed on another device meanwhile goes on). Resolves with an error text, or null.
 */
export async function cancelJob(job: GenJob, decline = false, keep = false): Promise<string | null> {
  try {
    const j = await cancelGen(job.id, { keep, decline });
    setAiGenJob(j);
    toast(decline ? t('aigen.imp.toast.declined') : keep && j.phase === 'saving' ? t('aigen.toast.keepSaving') : t(job.source === 'file' ? 'aigen.imp.toast.cancelled' : 'aigen.toast.cancelled'), 3000);
    void refreshAi(true);
    return null;
  } catch (e) {
    syncJobFromError(e);
    return errorText(e);
  }
}

/** Confirms an import waiting in phase `confirm` (API-U7) */
export async function confirmJob(job: GenJob, name: string, categoryId: number | null = null): Promise<string | null> {
  try {
    const a = await confirmImportRequest(job.id, name, categoryId);
    setAiGenJob(a.job, a.gen);
    toast(t('aigen.toast.started'), 3500);
    return null;
  } catch (e) {
    syncJobFromError(e);
    return errorText(e);
  }
}

/** Dismisses a finished job's card */
export async function dismissJob(job: GenJob): Promise<string | null> {
  try {
    await dismissGen(job.id);
    const g = aiGenStatus();
    if (g) {
      // drop it from the kept status at once; the next read agrees
      setAiGenJob(g.job, { ...g, unseen: g.unseen.filter((j) => j.id !== job.id) });
    }
    void refreshAi(true);
    return null;
  } catch (e) {
    return errorText(e);
  }
}

/** Scrolls the progress card into view and focuses it (the busy / "AI 导入中…" links) */
export function scrollToCard(): void {
  const go = (): void => {
    const el = document.querySelector<HTMLElement>('[data-gen-card]');
    if (!el) return;
    el.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
  };
  // after the page has drawn the card
  setTimeout(go, 50);
}

// ---------------------------------------------------------------- the questions written so far (v1.3, memory only)

/** The items of the job being polled; never stored in the browser, dropped when the job ends or the user signs out */
let itemsOf: { jobId: number; state: ItemsState } | null = null;

/** The questions written so far of job `id` (empty when none are held) */
export function jobItems(id: number): readonly GenItem[] {
  return itemsOf?.jobId === id ? itemsOf.state.items : [];
}

/** Keeps the cursor and the list of the polled job in line with one answer; another job's items are dropped */
export function noteItems(jobId: number, a: Parameters<typeof applyItems>[1]): void {
  const base = itemsOf?.jobId === jobId ? itemsOf.state : emptyItems();
  itemsOf = { jobId, state: applyItems(base, a) };
}

// ---------------------------------------------------------------- polling and the moments after a job

const confirmDialogShown = new Set<number>();
const recognisedToastShown = new Set<number>();
const confirmHooks: Array<(job: GenJob) => void> = [];
let timer: ReturnType<typeof setTimeout> | null = null;
/** The running job as last seen; kept while the status cannot be read */
let lastActive: GenJob | null = null;
/** The status cannot be read (state/ai.ts reads it again by itself) while a job was running: the job itself most likely goes on */
const lostSight = (): boolean => lastActive != null && aiStatus().state === 'unavailable';
let libraryPending = false;

/** The confirm dialog (components/ai-import.ts) registers here; it runs once per job per tab, on Home or Bank management only */
export function onConfirmDue(fn: (job: GenJob) => void): void {
  confirmHooks.push(fn);
}

const route = (): string => S.route.name;

/** Reloads the banks (the AI status is refreshed by the poll), then redraws the page (Home and Bank management show the new bank without a reload) */
function redrawLibrary(): void {
  refreshLibrary().then(render, () => {});
}

function finish(job: GenJob): void {
  const file = job.file?.name ?? '';
  const isFile = job.source === 'file';
  if (job.state === 'done') {
    libraryPending = true;
    if (route() !== 'quiz') {
      toast(isFile ? t('aigen.imp.toast.done', { file }) : t('aigen.toast.done', { name: job.name }), 3500);
      libraryPending = false;
      redrawLibrary();
    }
  } else if (route() !== 'quiz') {
    toast(isFile ? t('aigen.imp.toast.failed', { file }) : t('aigen.toast.failed', { name: job.name }), 3500);
  }
}

function checkConfirm(): void {
  const job = aiGenStatus()?.job ?? null;
  if (!awaitsConfirm(job)) return;
  // v3.4: the AI status is read alongside the bank list at start-up; the dialog's category picker needs S.categories, so it waits
  // until everything is loaded (onSignedIn below asks again once the page is ready)
  if (S.phase !== 'ready') return;
  const r = route();
  if ((r === 'study' || r === 'banks') && !confirmDialogShown.has(job.id)) {
    confirmDialogShown.add(job.id);
    for (const fn of confirmHooks) fn(job);
  } else if (r !== 'quiz' && r !== 'study' && r !== 'banks' && !recognisedToastShown.has(job.id)) {
    recognisedToastShown.add(job.id);
    toast(t('aigen.imp.toast.recognised', { file: job.file?.name ?? '' }), 5000);
  }
}

function schedule(): void {
  if (timer != null) {
    clearTimeout(timer);
    timer = null;
  }
  const ms = pollInterval(route(), !document.hidden, activeJob(aiGenStatus()));
  if (ms != null) timer = setTimeout(() => void tick(), ms);
}

async function tick(): Promise<void> {
  timer = null;
  const job = activeJob(aiGenStatus());
  if (!job) return;
  try {
    let j: GenJob;
    if (wantsItems(route(), !document.hidden, job)) {
      // v1.3: ask for the questions written since the last poll as well
      const a = await fetchGenJob(job.id, itemsOf?.jobId === job.id ? itemsOf.state.last : 0, uiLang());
      noteItems(job.id, a);
      j = a.job;
    } else {
      j = await fetchGenJob(job.id);
    }
    const finished = j.state === 'done' || j.state === 'failed';
    setAiGenJob(j);
    // the exact list of unseen jobs and the quota come from the status
    if (finished || j.state === 'cancelled') await refreshAiStatus({ force: true, mustChangePassword: S.user?.mustChangePassword ?? true });
  } catch {
    // a failed poll is tried again at the next interval
  }
  schedule();
}

function onStatus(): void {
  if (lostSight()) {
    // its end is still told once the status is back
    notify();
    return;
  }
  const gen = aiGenStatus();
  const done = finishedBetween(lastActive, gen);
  lastActive = activeJob(gen);
  if (done) finish(done);
  // the list belongs to the running job only
  if (itemsOf && itemsOf.jobId !== lastActive?.id) itemsOf = null;
  checkConfirm();
  schedule();
  notify();
}

let installed = false;

/** Called once by main.ts: follows the AI status and the route */
export function installAiGen(): void {
  if (installed) return;
  installed = true;
  onAiStatusChange(onStatus);
  // v3.4: the start-up (or a sign-in) finished loading the banks and categories: a job waiting for its confirmation opens now.
  // The hooks run just before S.phase becomes 'ready', in the same task, so the check waits one microtask
  onSignedIn(() => queueMicrotask(checkConfirm));
  onRouteChange((from, to) => {
    if (from.name === 'quiz' && to.name !== 'quiz' && libraryPending) {
      libraryPending = false;
      redrawLibrary();
    }
    checkConfirm();
    schedule();
  });
  document.addEventListener('visibilitychange', () => schedule());
  onClearUserData(() => {
    upload?.abort();
    upload = null;
    lastActive = null;
    itemsOf = null;
    libraryPending = false;
    confirmDialogShown.clear();
    recognisedToastShown.clear();
    if (timer != null) clearTimeout(timer);
    timer = null;
    notify();
  });
  // a status that was read before the install
  void aiStatus();
  onStatus();
}
