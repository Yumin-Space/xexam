// Question banks page: import an Excel workbook into a new bank or an existing one (upload -> preview, which never writes ->
// confirm / cancel), list / inspect / update / delete the banks, the import history, and the Excel format guide.
// Laid out as compactly as the home page: small pill choices in a heading row, one-line rows, foldable bank cards.
// Page-local state (import target, pending preview, busy flags, open panels) lives in this module; shared state only through actions.
// v0.6.5: administrators manage every bank and see who uploaded each; a bank manager (a plain user with the permission) sees
// only the banks they own here, can import new banks (which become theirs), and update or delete only their own. The server
// marks each bank "manageable" and refuses everything else (403); users without the permission get the "Not allowed" page
// instead of this one (main.ts).
// v0.7: only the six-column Excel layout can be imported, and the format guide explains only that one; a bank whose questions
// are all retired (they came from an older layout, which the backend retires) says so in its card.
// v1.0 (phones first): a bank's actions are icon buttons (upload = update, red trash = delete, a chevron for the sheets; the
// words show beside the icons on wide screens), the card is one header row (name clamped to two lines, buttons at the right) with
// the facts line under it (a tap on it also folds the sheets); the Excel guide is a set of foldable sub-sections (the first
// open) with a "Collapse" at its end, and a code chip never separates from the punctuation next to it.
import { emptyArt } from '../art/index.ts';
import '../styles/banks.css';
import { deleteBank, deleteSheets, downloadBank, fetchBanks } from '../api/bank.ts';
import { editCategories, moveBanks } from '../api/categories.ts';
import { ApiError, isAbortError } from '../api/client.ts';
import { cancelImport, confirmImport, fetchImports, uploadWorkbook } from '../api/import.ts';
import { aiSetBadge } from '../components/ai-badge.ts';
import { importCard } from '../components/ai-import.ts';
import { cancelButton, genCardHost, openBankSetup, placeholderRow, progressBar, selectedGenButton } from '../components/ai-gen.ts';
import { categoryPicker, pickerAllowed } from '../components/category-picker.ts';
import { pageHead } from '../components/common.ts';
import { iconButton } from '../components/icon-button.ts';
import { miniIcon, type MiniIcon } from '../components/mini-icons.ts';
import { holdTip } from '../components/tooltip.ts';
import { icon } from '../components/shell.ts';
import { aiMetaLine } from '../domain/ai-gen.ts';
import {
  canonicalLangs, DOWNLOAD_LANGS, fallbackFileName, FORMAT_CHOICES, LANG_LABEL, type DownloadFormat, type DownloadLang,
} from '../domain/bank-download.ts';
import { copyOutsidePrompt, outsidePrompt } from '../domain/outside-prompt.ts';
import { retiredOnly } from '../domain/bank-status.ts';
import { isUsed, noteTotals } from '../domain/figures.ts';
import { cleanCategoryName, groupBanks, moveInList, validCategoryName, type BankGroup } from '../domain/categories.ts';
import { deletionPlan, importChoice, pickableSheets, selectionCount, sheetSelKey, type DeletionPlan, type SelBank } from '../domain/bank-select.ts';
import { pctOf } from '../domain/ai-import.ts';
import { sheetWarnings, warningTotal, type RowWarning } from '../domain/import-warnings.ts';
import { errorText, LocalError, serverText } from '../i18n/errors.ts';
import { t, tn, type MsgKey } from '../i18n/index.ts';
import { applyBankDeleted, navigate, onRouteChange, onSignedIn, refreshAfterDelete, refreshBankList, refreshLibrary, render } from '../state/actions.ts';
import { bankPageView, listedBanks, manageableBanks, mayDownloadBanks, ownerView } from '../state/bank-access.ts';
import { applyBankList, bankById, isAdmin, onClearUserData, S } from '../state/store.ts';
import type { BankCategory, BankSummary, CategoryEdit, ImportPlan, ImportPreview, ImportRecord, ImportTarget, SheetPlan } from '../types/api.ts';
import { copyText } from '../utils/clipboard.ts';
import { ask, askCheck, askPick, dialogTitleId, formDialog } from '../utils/dialog.ts';
import { saveFile } from '../utils/download.ts';
import { h, scrollToY, type Child } from '../utils/dom.ts';
import { PHONE_MQ, TOUCH_MQ, matches } from '../utils/media.ts';
import { liftToastAbove, toast } from '../utils/toast.ts';

/** Upload limit of the backend (config::MAX_UPLOAD); checked here too so a wrong, huge file is not sent at all */
const MAX_MB = 80;
const MAX_BYTES = MAX_MB * 1024 * 1024;
/** How many imports the history shows */
const HISTORY_SHOWN = 8;
/** Two columns (styles/banks.css .bk-grid) */
const WIDE_MQ = '(min-width: 1000px)';
const XLSX_ACCEPT = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Fold / unfold, "new bank" (a plus), "update a bank" (two turning arrows) */
const ICON_CHEVRON = [{ d: 'M6.5 9.5 12 15l5.5-5.5' }];
const ICON_NEW = [{ d: 'M12 5.5v13' }, { d: 'M5.5 12h13' }];
const ICON_UPDATE = [{ d: 'M19.5 11A7.6 7.6 0 0 0 5.6 7.4' }, { d: 'M5 3.8v3.9h3.9' }, { d: 'M4.5 13a7.6 7.6 0 0 0 13.9 3.6' }, { d: 'M19 20.2v-3.9h-3.9' }];

type Busy = 'upload' | 'confirm' | 'cancel' | 'delete' | null;

/** The preview waiting for confirm / cancel (the server keeps exactly one) */
interface Pending {
  pv: ImportPreview;
  target: ImportTarget;
  /** Kept so "update that bank instead" can upload the same file again */
  file: File;
  /** v3.4: the category chosen for a new bank (administrators; null = uncategorised) */
  category: number | null;
}

/** The last successful import (success box) */
interface Done {
  isNew: boolean;
  bankId: number | null;
  name: string;
  file: string;
  plan: ImportPlan;
  total: number;
  /** v3.4: the category name the new bank landed in (null = none, or not known) */
  category: string | null;
  /** v3.4: the chosen category was deleted during the import, so the bank is uncategorised */
  catFallback: boolean;
}

// ---------------------------------------------------------------- page-local state

let mode: 'new' | 'update' = 'new';
let updateId: number | null = null;
let busy: Busy = null;
/** v3.8: the Excel file being sent (busy = 'upload') */
let up: { file: string; pct: number; abort: () => void } | null = null;
/** Shows `up` in the form that is on the page now, without a redraw */
let paintUpload: () => void = () => {};
let deletingId: number | null = null;
/** v1.6: the bank whose file is being prepared / downloaded (every Download button is disabled meanwhile) */
let downloadingId: number | null = null;
/** A delete dialog is being prepared (current counts are fetched) or is open: a second click must not open another one */
let asking = false;
/** Error of the import panel (ApiError or LocalError) */
let importError: unknown = null;
/** Error of the bank list (a failed delete) */
let listError: unknown = null;
let pending: Pending | null = null;
let done: Done | null = null;

let imports: ImportRecord[] | null = null;
let importsError: unknown = null;
let importsLoading = false;
/** Fetch the import history the next time the page renders */
let importsWanted = true;
let importsSeq = 0;

/** Banks whose worksheet list is unfolded, and preview sheets whose unreadable rows are unfolded (kept across re-renders) */
const openSheets = new Set<number>();
const openSkips = new Set<string>();
/** The Excel format guide is folded until the user opens it (kept across re-renders) */
let guideOpen = false;
/** The guide's sub-sections that are open (the first one is, BK-2; kept across re-renders) */
const openSubs = new Set<string>(['basics']);
/** The page is drawn for a phone (v1.1: the bank actions go on their own line under the name at <= 900 px, the AI row is full width) */
let phone = false;
/** v1.1 (BL-3): the checked sheets, key `bank id + sheet name` -> where it is (memory only, never stored) */
const sel = new Map<string, { bank: number; sheet: string }>();
/** The toolbar of the checked sheets and the boxes: updated in place (no redraw, so the focus stays) */
let barHost: HTMLElement | null = null;
let boxSync: Array<() => void> = [];

/** Scroll / focus to apply once the next render is in the document */
let after: { scroll?: string; focus?: string } | null = null;

// The upload preview never writes, but the server keeps it until confirm / cancel: drop it when the user leaves the page.
onRouteChange((from, to) => {
  if (to.name === 'banks' && from.name !== 'banks') importsWanted = true;
  if (from.name === 'banks' && to.name !== 'banks') {
    if (pending && busy !== 'confirm') {
      void cancelImport(pending.pv.token).catch(() => {});
      pending = null;
    }
    importError = null;
    listError = null;
    done = null;
    openSkips.clear();
  }
});

// Signed in again (the session had ended): read the import history afresh, forget errors of the lost session
onSignedIn(() => {
  importsWanted = true;
  importsError = null;
  importError = null;
  listError = null;
});

// Signed out: an upload stops, and nothing of this user stays on the page
onClearUserData(() => {
  const running = up;
  up = null;
  running?.abort();
  if (busy === 'upload') busy = null;
  pending = null;
  done = null;
  importError = null;
  listError = null;
  imports = null;
  importsWanted = true;
  sel.clear();
});

// A phone turned sideways or a window resized across the phone breakpoint: draw the buttons in the other form
if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
  window.matchMedia(PHONE_MQ).addEventListener('change', () => {
    if (onBanksPage() && phone !== matches(PHONE_MQ)) render();
  });
  window.matchMedia(WIDE_MQ).addEventListener('change', () => {
    if (onBanksPage()) render();
  });
}

// A file dropped next to the drop zone would make the browser open (download) it and leave the app: swallow it on this page.
const draggingFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer?.types ?? []).includes('Files');
document.addEventListener('dragover', (e) => {
  if (S.route.name !== 'banks' || !draggingFiles(e)) return;
  e.preventDefault();
  // Each drop zone says itself whether it takes a file now (the Excel panel, the AI import card)
  const zone = e.target instanceof Element ? e.target.closest<HTMLElement>('.bk-drop') : null;
  if (e.dataTransfer) e.dataTransfer.dropEffect = zone?.dataset['drop'] === '1' ? 'copy' : 'none';
});
document.addEventListener('drop', (e) => {
  if (S.route.name === 'banks' && draggingFiles(e)) e.preventDefault();
});

// ---------------------------------------------------------------- helpers

const sameFileName = (a: string, b: string): boolean => a !== '' && a.toLowerCase() === b.toLowerCase();
const stripXlsx = (name: string): string => name.replace(/\.xlsx$/i, '') || name;
const onBanksPage = (): boolean => S.route.name === 'banks';

/** The banks this page manages: every bank for an administrator, a bank manager's own banks */
const managed = (): BankSummary[] => manageableBanks(S.banks);
/** The banks an Excel file can update: AI banks are not among them */
const updatable = (): BankSummary[] => managed().filter((b) => !b.ai);
/** v1.6: the banks the page lists (an administrator or a user who may download: every bank they can see; a manager: their own) */
const listed = (): BankSummary[] => listedBanks(S.user, S.banks);
/** v1.6: whether the page offers management (import, select, update, delete) for this bank */
const manageable = (b: BankSummary): boolean => bankPageView(S.user) !== 'download' && managedById(b.id) !== undefined;
/** A bank this page may update / replace or delete, by id */
const managedById = (id: number): BankSummary | undefined => managed().find((b) => b.id === id);

/** Joins sentences the way the UI language does (a space in English, nothing in Chinese / Japanese) */
function sentences(...parts: Array<string | null | false | undefined>): string {
  const kept = parts.filter((p): p is string => !!p);
  return kept.reduce((a, b) => t('banks.join2', { a, b }));
}

/** Joins the parts that are present with `sep`. Text parts are kept on one line each, so a wrapped line breaks between parts. */
function joined(sep: string, parts: Array<Child | null | false | undefined>): Child[] {
  const out: Child[] = [];
  for (const p of parts) {
    if (p == null || p === false || p === '') continue;
    if (out.length) out.push(sep);
    out.push(typeof p === 'string' ? h('span', { class: 'bk-nw' }, p) : p);
  }
  return out;
}

/** Short facts in a row: "3 usable questions, 1 updated" */
const facts = (...parts: Array<string | null | false | undefined>): Child[] => joined(t('banks.sep'), parts);
/** The parts of a one-line summary ("file · 7 questions · 2 sheets"), separated by a middle dot */
const dotted = (...parts: Array<Child | null | false | undefined>): Child[] => joined(t('banks.dot'), parts);

/** A row's name and its short facts, wrapping as one line of text */
const line = (name: string, sub: Child): HTMLElement =>
  h('span', { class: 'bk-line' }, h('span', { class: 'name' }, name), h('span', { class: 'sub' }, sub));

function nameOf(target: ImportTarget): string {
  return target === 'new' ? '' : bankById(target)?.name ?? t('common.unknownBank');
}

/** Keeps the import target valid when banks come and go. A vanished update target never silently becomes another bank. */
function normalizeTarget(): void {
  // A bank that is gone, or that this user may no longer manage (it was given to someone else), is no longer a target
  ({ mode, updateId } = importChoice(updatable(), mode, updateId));
}

function currentTarget(): ImportTarget | null {
  if (mode === 'new') return 'new';
  return updatable().some((b) => b.id === updateId) ? updateId : null;
}

/** Height of what is pinned at the top right now (`--top-h`, spec 2.12 e): the top bar while it shows, else 0 */
function topInset(): number {
  const v = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h'));
  return Number.isFinite(v) ? v : 0;
}

/**
 * Scrolls the target 16 px under the free area's top and focuses `focusId`. The scroll goes through scrollToY (SH-7), so
 * the top bar keeps its state: hidden stays hidden, and a bar that shows is subtracted, so nothing lands under it.
 * scrollToY drops the smooth motion under prefers-reduced-motion.
 */
function scrollAndFocus(scrollId: string | undefined, focusId: string | undefined): void {
  const target = scrollId ? document.getElementById(scrollId) : null;
  if (target) scrollToY(Math.max(0, target.getBoundingClientRect().top + window.scrollY - topInset() - 16), true);
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: !!scrollId });
}

/** "Excel format guide" link of the import panel: unfold the guide, show it and put the focus on its summary */
function openGuide(): void {
  guideOpen = true;
  const d = document.getElementById('bk-guide-d');
  if (d instanceof HTMLDetailsElement) d.open = true;
  scrollAndFocus('bk-guide', 'bk-guide-s');
}

/**
 * Runs after the page is in the document (render() inserts it synchronously after renderBanks returns): applies a requested
 * scroll / focus, or else keeps the focus on the element with the same id (the whole page is rebuilt on every render,
 * including background re-renders such as the records refresh after a delete).
 */
function applyAfter(): void {
  const a = after;
  after = null;
  const old = document.activeElement;
  const keep = !a?.focus && old instanceof HTMLElement && old.id && old.closest('.page-banks') ? old.id : null;
  if (!a && !keep) return;
  queueMicrotask(() => {
    if (a) scrollAndFocus(a.scroll, a.focus);
    if (keep && !document.activeElement?.closest('.page-banks')) document.getElementById(keep)?.focus({ preventScroll: true });
  });
}

/** Punctuation that must stay on the line of the code chip it touches (BK-2): closers after it, openers before it */
const AFTER_CODE = /^[,.;:!?\u3001\u3002\uff0c\uff0e\uff1b\uff1a\uff01\uff1f)\uff09\u300d\u300f\u3011\u3015]+/;
const BEFORE_CODE = /[(\uff08\u300c\u300e\u3010\u3014]+$/;

/**
 * Rich text of the guide: parts in `backticks` are Excel content and shown as code. A code chip and the punctuation right
 * after it (and an opening bracket right before it) are wrapped in one nowrap span, so a line never breaks between them.
 */
function richParts(text: string): Array<string | HTMLElement> {
  const parts = text.split('`');
  const out: Array<string | HTMLElement> = [];
  for (let i = 0; i < parts.length; i += 1) {
    let part = parts[i] ?? '';
    if (i % 2 === 0) {
      // Text: the closer after the previous chip is already taken; keep an opener back for the next chip
      let opener = '';
      if (i + 1 < parts.length) {
        const m = BEFORE_CODE.exec(part);
        if (m) {
          opener = m[0];
          part = part.slice(0, part.length - opener.length);
        }
      }
      if (part) out.push(part);
      parts[i] = opener;
    } else {
      const next = parts[i + 1] ?? '';
      const m = AFTER_CODE.exec(next);
      const closer = m ? m[0] : '';
      if (closer) parts[i + 1] = next.slice(closer.length);
      const code = h('code', { class: 'bk-code' }, part);
      const opener = parts[i - 1] ?? '';
      out.push(opener || closer ? h('span', { class: 'bk-nw' }, opener, code, closer) : code);
    }
  }
  return out;
}

function rich<K extends 'p' | 'li' | 'td'>(tag: K, text: string): HTMLElementTagNameMap[K] {
  return h(tag, null, richParts(text));
}

// ---------------------------------------------------------------- import history

async function loadImports(): Promise<void> {
  importsWanted = false;
  importsLoading = true;
  const seq = ++importsSeq;
  try {
    const list = await fetchImports();
    if (seq !== importsSeq) return;
    imports = list;
    importsError = null;
  } catch (e) {
    if (seq !== importsSeq) return;
    importsError = e;
  } finally {
    if (seq === importsSeq) importsLoading = false;
  }
  if (!onBanksPage()) return;
  // Swap only the history panel: a full re-render would take the keyboard focus away from where the user is
  const old = document.getElementById('bk-history');
  if (old) old.replaceWith(historyPanel());
  else render();
}

// ---------------------------------------------------------------- upload -> preview -> confirm / cancel

async function uploadFile(file: File | undefined): Promise<void> {
  if (!file || busy) return;
  importError = null;
  done = null;
  pending = null;
  openSkips.clear();
  after = { scroll: 'bk-import' };
  if (!/\.xlsx$/i.test(file.name)) {
    importError = new LocalError('banks.err.notXlsx', { name: file.name });
    render();
    return;
  }
  if (file.size > MAX_BYTES) {
    importError = new LocalError('banks.err.tooLarge', { name: file.name, mb: MAX_MB });
    render();
    return;
  }
  const target = currentTarget();
  if (target == null) {
    importError = new LocalError('banks.err.targetGone');
    mode = 'new';
    render();
    return;
  }

  // Picked from the upload form: stay at the file row, whose status line now reports the progress. Coming from the preview
  // ("update that bank instead"), the form replaces the preview, so the panel top is shown as before.
  if (document.getElementById('bk-drop-t')) after = null;
  busy = 'upload';
  const ctrl = new AbortController();
  const mine = { file: file.name, pct: 0, abort: () => ctrl.abort() };
  up = mine;
  after = { ...after, focus: 'bk-upstop' };
  render();
  let pv: ImportPreview | null = null;
  let stopped = false;
  try {
    pv = await uploadWorkbook(file, target, (loaded, total) => {
      const pct = pctOf(loaded, total);
      if (pct === mine.pct) return;
      mine.pct = pct;
      paintUpload();
    }, ctrl.signal);
  } catch (e) {
    // Signed out meanwhile: nothing here belongs to the next user
    if (up !== mine) return;
    stopped = isAbortError(e);
    importError = stopped ? null : e;
    // 404 = the target bank was deleted elsewhere; 403 = it is not this user's to update (or the permission was taken away):
    // bring the list (and the target choice) up to date
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
      refreshLibrary().then(() => {
        if (onBanksPage()) render();
      }, () => {});
    }
  }
  up = null;
  busy = null;
  if (!onBanksPage()) {
    // The user left meanwhile: do not leave a preview pending on the server, and say what became of the file
    if (pv) void cancelImport(pv.token).catch(() => {});
    if (!stopped) toast(pv ? t('banks.up.left', { file: file.name }) : errorText(importError, 'banks.err.uploadFailed'), 9000);
    importError = null;
    return;
  }
  if (pv) {
    pending = { pv, target, file, category: null };
    openLists.clear();
    after = { scroll: 'bk-import', focus: 'bk-import-h' };
  } else {
    after = stopped ? { focus: 'bk-choose' } : { scroll: 'bk-import' };
  }
  render();
}

async function confirmPending(): Promise<void> {
  const p = pending;
  if (!p || busy) return;
  const pv = p.pv;
  const isNew = p.target === 'new';
  const name = isNew ? stripXlsx(pv.filename) : nameOf(p.target);

  if (pv.removed > 0) {
    const ok = await ask({
      title: tn('banks.retire.askTitle', pv.removed),
      body: sentences(
        tn('banks.retire.askBody', pv.removed, { name }),
        pv.removed_stats ? tn('banks.retire.stats', pv.removed_stats) : null,
      ) + '\n' + t('banks.retire.askEnd', { back: t('banks.retire.cancel') }),
      ok: t('banks.retire.ok'),
      cancel: t('banks.retire.cancel'),
      danger: true,
    });
    if (!ok || pending !== p || busy) return;
  }

  busy = 'confirm';
  importError = null;
  render();
  try {
    const d = await confirmImport(pv.token, isNew && pickerAllowed() ? p.category : null);
    pending = null;
    let refreshError: unknown = null;
    try {
      await refreshLibrary();
    } catch (e) {
      refreshError = e;
    }
    const id = d.bankId ?? (p.target === 'new' ? null : p.target);
    const bank = id != null ? bankById(id) : undefined;
    const result: Done = {
      isNew,
      bankId: id,
      name: bank?.name ?? name,
      file: pv.filename,
      plan: d.result,
      total: bank?.total ?? d.result.usable,
      category: null,
      catFallback: false,
    };
    if (isNew && !refreshError && bank) {
      const want = pickerAllowed() ? p.category : null;
      const got = bank.categoryId ?? null;
      result.catFallback = want != null && got !== want;
      result.category = got != null ? (S.categories.find((c) => c.id === got)?.name ?? null) : null;
    }
    busy = null;
    importsWanted = true;
    if (refreshError) toast(errorText(refreshError), 6000);
    if (!onBanksPage()) {
      toast(t('banks.done.toast', { name: result.name }));
      return;
    }
    done = result;
    after = { scroll: 'bk-import', focus: 'bk-done' };
  } catch (e) {
    if (e instanceof ApiError && e.code === 'banks.categoryNotFound') {
      // Refused before the token was used: the preview stays, the administrator chooses again
      busy = null;
      if (!onBanksPage()) {
        pending = null;
        void cancelImport(pv.token).catch(() => {});
        toast(t('banks.catpick.goneCancelled'), 9000);
        return;
      }
      p.category = null;
      importError = new LocalError('banks.catpick.gone');
      try {
        await refreshLibrary();
      } catch {
        /* keep what we have */
      }
      after = { scroll: 'bk-import', focus: 'bk-catpick-err' };
      render();
      return;
    }
    // The confirmation code is used up (or expired) either way
    pending = null;
    busy = null;
    // The backend's reason, or "too many requests" (Nginx's rate limit): both say more than the general failure text
    importError = e instanceof ApiError && (e.kind === 'http' || e.kind === 'tooMany') ? e : new LocalError('banks.err.confirmFailed');
    // The import may have gone through before the connection dropped: show the real state
    try {
      await refreshLibrary();
    } catch {
      /* keep what we have */
    }
    importsWanted = true;
    if (!onBanksPage()) {
      toast(errorText(importError), 9000);
      importError = null;
      return;
    }
    after = { scroll: 'bk-import' };
  }
  render();
}

async function dropPending(p: Pending): Promise<boolean> {
  busy = 'cancel';
  render();
  try {
    await cancelImport(p.pv.token);
  } catch {
    /* fine if it already expired */
  }
  pending = null;
  busy = null;
  // An error of the dropped preview (e.g. "the chosen category was deleted") must not stay on the upload form
  importError = null;
  openSkips.clear();
  return onBanksPage();
}

async function cancelPending(): Promise<void> {
  if (!pending || busy) return;
  if (!(await dropPending(pending))) return;
  after = { focus: 'bk-choose' };
  render();
}

/** "Update that bank instead": cancel this preview and check the same file against the existing bank. */
async function retargetPending(id: number): Promise<void> {
  const p = pending;
  if (!p || busy) return;
  if (!(await dropPending(p))) return;
  mode = 'update';
  updateId = id;
  await uploadFile(p.file);
}

// ---------------------------------------------------------------- bank actions

function chooseUpdate(b: BankSummary): void {
  if (pending || busy === 'upload' || busy === 'confirm' || busy === 'cancel') {
    if (pending) toast(t('banks.list.previewPending'));
    scrollAndFocus('bk-import', 'bk-import-h');
    return;
  }
  mode = 'update';
  updateId = b.id;
  importError = null;
  done = null;
  // The target choice is in the panel's heading row: the checked pill, the picked bank and the file button show together
  after = { scroll: 'bk-import', focus: 'bk-choose' };
  render();
}

/** The banks with their current counts, for a delete question; null when they cannot be read (the error shows above the list) or the page was left */
async function banksForDelete(): Promise<BankSummary[] | null> {
  try {
    const banks = manageableBanks(await fetchBanks());
    return onBanksPage() ? banks : null;
  } catch (e) {
    if (!onBanksPage()) return null;
    listError = e;
    after = { focus: 'bk-list-h' };
    render();
    return null;
  }
}

/** What should be deleted was deleted elsewhere (for example in another tab): say so and show the real list */
async function deleteTargetGone(e: LocalError): Promise<void> {
  listError = e;
  try {
    await refreshLibrary();
  } catch {
    /* keep what we have */
  }
  if (!onBanksPage()) return;
  after = { focus: 'bk-list-h' };
  render();
}

/**
 * Asks before deleting a bank. Its `studied` / `records` counts change with every submitted exam and every record deletion,
 * but the bank list in the store is only re-read after imports and bank deletions: fetch the current numbers first, so the
 * dialog states the right counts and offers "also delete this bank's study records" exactly when there is something to delete.
 * Returns null when the user cancels or the bank cannot be checked (the error is then shown above the list).
 */
async function askDelete(card: BankSummary): Promise<{ b: BankSummary; withRecords: boolean } | null> {
  const banks = await banksForDelete();
  if (!banks) return null;
  const b = banks.find((x) => x.id === card.id);
  if (!b) {
    await deleteTargetGone(new LocalError('banks.err.bankGone', { name: card.name }));
    return null;
  }

  const title = t('banks.delete.title', { name: b.name });
  const body = tn('banks.delete.body', b.total + b.inactive);
  // A bank manager's counts are their own (the server counts all users only for administrators), and "also delete the
  // study records" removes only theirs: other users' records stay, with the questions shown as deleted (v0.6.5)
  const own = !isAdmin();
  if (b.studied === 0 && b.records === 0) {
    const ok = await ask({ title, body: body + '\n' + t(own ? 'banks.delete.noHistoryOwn' : 'banks.delete.noHistory'), ok: t('banks.delete.ok'), danger: true });
    return ok ? { b, withRecords: false } : null;
  }
  const r = await askCheck({
    title,
    body,
    ok: t('banks.delete.ok'),
    danger: true,
    check: own
      ? {
        label: t('banks.delete.checkOwn'),
        hint: t('banks.delete.hintOwn', { studied: tn('banks.delete.studiedOwn', b.studied), records: tn('banks.delete.recordsOwn', b.records) }),
      }
      : {
        label: t('banks.delete.check'),
        hint: t('banks.delete.hint', { studied: tn('banks.delete.studied', b.studied), records: tn('banks.delete.records', b.records) }),
      },
  });
  return r.ok ? { b, withRecords: r.checked } : null;
}

async function removeBank(card: BankSummary): Promise<void> {
  if (busy || asking) return;
  asking = true;
  let choice: Awaited<ReturnType<typeof askDelete>>;
  try {
    choice = await askDelete(card);
  } finally {
    asking = false;
  }
  if (!choice || busy) return;
  const { b, withRecords } = choice;

  busy = 'delete';
  deletingId = b.id;
  listError = null;
  render();
  try {
    applyBankDeleted(await deleteBank(b.id, withRecords), b.id);
    await refreshAfterDelete();
    // The server drops a pending import that targets this bank
    if (pending && pending.target === b.id) pending = null;
    if (done && done.bankId === b.id) done = null;
    importsWanted = true;
    toast(t(!withRecords ? 'banks.delete.done' : isAdmin() ? 'banks.delete.doneWithRecords' : 'banks.delete.doneWithRecordsOwn', { name: b.name }));
    after = { focus: 'bk-list-h' };
  } catch (e) {
    listError = e;
    // For example "this bank no longer exists": show the real list
    try {
      await refreshLibrary();
    } catch {
      /* keep what we have */
    }
  }
  busy = null;
  deletingId = null;
  if (onBanksPage()) render();
}

// ---------------------------------------------------------------- import panel

/** The preview's counts as one line of small chips. Zero counts are left out, unless every count is zero. */
function chips(defs: Array<[n: number, key: MsgKey, cls: string]>): HTMLElement {
  const shown = defs.some(([n]) => n > 0) ? defs.filter(([n]) => n > 0) : defs;
  return h('ul', { class: 'bk-chips', 'aria-label': t('banks.preview.summary') },
    shown.map(([n, key, cls]) => h('li', { class: 'bk-chip ' + (n ? cls : 'zero') }, h('span', null, t(key)), h('b', { class: 'num' }, String(n)))));
}

/** One line per sheet; a sheet with unreadable rows is a fold whose summary is that line and whose body lists the reasons */
function sheetPlanRow(s: SheetPlan): HTMLElement {
  const skipped = s.skippedCount ?? s.skipped.length;
  const text = line(s.name, facts(
    tn('banks.sheet.usable', s.usable),
    s.added ? tn('banks.sheet.added', s.added) : null,
    s.updated ? tn('banks.sheet.updated', s.updated) : null,
    s.restored ? tn('banks.sheet.restored', s.restored) : null,
    s.removed ? tn('banks.sheet.retired', s.removed) : null));
  if (!skipped) return h('li', { class: 'bk-row' }, text);
  const d = h('details', { class: 'bk-skip', open: openSkips.has(s.name) },
    h('summary', { title: tn('banks.skip.summary', skipped) },
      text,
      h('span', { class: 'bk-skipn' }, tn('banks.sheet.unreadable', skipped)),
      icon(ICON_CHEVRON, 'ico bk-chev')),
    h('ul', null,
      s.skipped.map((k) => h('li', null, t('banks.skip.row', { row: k.row, reason: serverText(k.reason) }))),
      s.skippedMore ? h('li', { class: 'dim' }, tn('banks.skip.more', s.skippedMore)) : null));
  d.addEventListener('toggle', () => {
    if (d.open) openSkips.add(s.name);
    else openSkips.delete(s.name);
  });
  return h('li', { class: 'bk-row' }, d);
}

/** What differs in a row of the six-column warnings: the Chinese answer, the Japanese one, or both (or the server's reason) */
function warnWhat(r: RowWarning): string {
  const sep = t('common.listSep');
  const langs = r.langs.length === 2 ? t('banks.warn6.both') : r.langs[0] === 'zh' ? t('banks.warn6.zh') : r.langs[0] === 'ja' ? t('banks.warn6.ja') : null;
  return [langs, ...r.other.map((x) => serverText(x))].filter(Boolean).join(sep);
}

/** Fewer listed rows than this are shown at once; a longer list is folded under "Show the rows" */
const WARN_UNFOLDED = 8;
/** The unfolded lists of the preview (kept across re-renders of the same preview) */
const openLists = new Set<string>();

/** The rows of a notice: a short list as it is, a long one folded, so the buttons under it stay near */
function rowList(key: string, items: HTMLElement[]): HTMLElement | null {
  if (!items.length) return null;
  const list = h('ul', { class: 'bk-warn-rows' }, items);
  if (items.length < WARN_UNFOLDED) return list;
  const d = h('details', { class: 'bk-warn-fold', open: openLists.has(key) },
    h('summary', null, t('banks.warn6.show'), icon(ICON_CHEVRON, 'ico bk-chev')),
    list);
  d.addEventListener('toggle', () => {
    if (d.open) openLists.add(key);
    else openLists.delete(key);
  });
  return d;
}

/**
 * Six-column files (v0.7): answers in column E (Chinese) or F (Japanese) that differ from the English answer in column D.
 * The rows are imported with the English answer, so this is a calm note (not an error): how many, what it means, and the
 * rows with the language that differs, per sheet. Null when the file has none (always for 3 / 4-column files).
 */
function warningsBox(pv: ImportPreview): HTMLElement | null {
  const total = warningTotal(pv);
  if (!total) return null;
  const sheets = sheetWarnings(pv.sheets);
  const items: HTMLElement[] = sheets.flatMap((s) => [
    ...s.rows.map((r) => h('li', null, t('banks.warn6.row', { sheet: s.sheet, row: r.row, what: warnWhat(r) }))),
    ...(s.more ? [h('li', { class: 'dim' }, t('banks.warn6.more', { sheet: s.sheet, n: s.more }))] : []),
  ]);
  return h('div', { class: 'callout mark bk-warn6', role: 'note', 'aria-labelledby': 'bk-warn6-t' },
    h('p', { class: 'bk-warn6-t', id: 'bk-warn6-t' }, tn('banks.warn6.title', total)),
    h('p', null, t('banks.warn6.body')),
    rowList('answers', items));
}

/** v3.7: the notes about pictures that have a text */
const FIG_CODES = new Set(['format', 'tooLarge', 'pixels', 'tooMany', 'total', 'outside', 'noCell', 'inCell', 'linked', 'broken', 'drawn', 'hidden', 'small', 'cropped', 'several']);

/** v3.7: which pictures are not imported and which are but deserve a look, each with its cell and what to do */
function figuresBox(pv: ImportPreview): HTMLElement | null {
  const rows = pv.sheets.flatMap((s) => (s.figureNotes ?? []).map((n) => ({ sheet: s.name, n })));
  if (!rows.length) return null;
  const { refused, look, more } = noteTotals(pv.sheets);
  // The heading says the whole number, also when the list ends before its first row
  const part = (used: boolean, total: number): Child[] => (total ? [
    h('h3', null, tn(used ? 'banks.fig.look' : 'banks.fig.refused', total)),
    rowList(used ? 'figLook' : 'figRefused', rows.filter((r) => isUsed(r.n.code) === used).map(({ sheet, n }) => h('li', null,
      n.cell ? t('banks.fig.at', { sheet, cell: n.cell }) : t('banks.fig.atSheet', { sheet }),
      t(`banks.fig.${FIG_CODES.has(n.code) ? n.code : 'broken'}` as MsgKey, { w: n.w ?? 0, mb: MAX_MB - 2 })))),
  ] : []);
  return h('div', { class: 'callout mark bk-figs', role: 'note' }, part(false, refused), part(true, look),
    more ? h('p', { class: 'dim' }, t('banks.fig.more', { n: more })) : null);
}

/** v3.7: the used pictures per column, so a shifted column is seen */
function figureColumns(pv: ImportPreview): HTMLElement | null {
  if (!pv.figures) return null;
  const n = [0, 1, 2, 3, 4, 5].map((i) => pv.sheets.reduce((sum, s) => sum + (s.figures?.[i] ?? 0), 0));
  return h('p', { class: 'bk-hint' }, t('banks.fig.columns', { a: n[0] ?? 0, b: n[1] ?? 0, c: n[2] ?? 0, d: n[3] ?? 0, e: n[4] ?? 0, f: n[5] ?? 0 }));
}

function previewView(p: Pending): Child[] {
  const pv = p.pv;
  const isNew = p.target === 'new';
  const name = nameOf(p.target);
  const nothing = pv.usable === 0;
  const same = !nothing && !pv.added && !pv.updated && !pv.removed && !pv.restored;
  const working = busy !== null;
  // "Update that bank instead" is offered only for a bank this user may update
  const twin = isNew ? updatable().find((b) => sameFileName(b.filename, pv.filename)) : undefined;
  const target = typeof p.target === 'number' ? bankById(p.target) : undefined;
  const otherFile = target && target.filename && !sameFileName(target.filename, pv.filename) ? target : undefined;

  const confirmLabel = busy === 'confirm' ? t('banks.preview.importing')
    : nothing ? t('banks.preview.noneToImport')
      : same ? t('banks.preview.noChange')
        : isNew ? t('banks.preview.confirmNew') : t('banks.preview.confirmUpdate');

  const picker = isNew && pickerAllowed() && !nothing ? categoryPicker({
    id: 'bk-catpick', initial: p.category, hint: t('banks.catpick.hintNew'), disabled: working,
    onChange: (v) => {
      p.category = v;
    },
    onCreated: () => {
      if (onBanksPage()) render();
    },
  }) : null;
  // The error box (a category deleted in the meantime) is described by the select too
  if (picker && importError) picker.el.querySelector('select')?.setAttribute('aria-describedby', 'bk-catpick-hint bk-catpick-err');

  return [
    h('h2', { id: 'bk-import-h', tabindex: '-1', class: 'bk-ptitle' },
      isNew ? t('banks.preview.titleNew', { file: pv.filename }) : t('banks.preview.titleUpdate', { name, file: pv.filename })),
    nothing
      ? h('div', { class: 'err', role: 'alert' },
        h('p', null, t('banks.preview.nothing')),
        h('p', null, pv.skipped ? t('banks.preview.nothingSkipped') : t('banks.preview.nothingHint')))
      : h('p', { class: 'bk-hint' }, t('banks.preview.lead')),
    chips(isNew
      ? [[pv.added, 'banks.pill.added', 'g'], [pv.figures ?? 0, 'banks.pill.figures', 'b'], [pv.skipped, 'banks.pill.unreadable', 'r']]
      : [
        [pv.added, 'banks.pill.added', 'g'], [pv.updated, 'banks.pill.updated', 'b'], [pv.restored, 'banks.pill.restored', 'b'],
        [pv.removed, 'banks.pill.retired', 'r'], [pv.unchanged, 'banks.pill.unchanged', ''], [pv.figures ?? 0, 'banks.pill.figures', 'b'], [pv.skipped, 'banks.pill.unreadable', 'r'],
      ]),
    figureColumns(pv),
    twin ? h('div', { class: 'bk-info' },
      h('p', null, t('banks.preview.sameFile', { name: twin.name, update: t('banks.target.update') })),
      h('div', { class: 'acts' },
        h('button', { class: 'btn bk-mini', type: 'button', disabled: working, onclick: () => void retargetPending(twin.id) },
          t('banks.preview.switchToUpdate', { name: twin.name })))) : null,
    otherFile ? h('div', { class: 'bk-info' },
      h('p', null, t('banks.preview.otherFile', { name: otherFile.name, old: otherFile.filename, file: pv.filename }))) : null,
    nothing ? null : warningsBox(pv),
    nothing ? null : figuresBox(pv),
    pv.figuresLost ? h('div', { class: 'warnbox' }, h('p', null, tn('banks.fig.lost', pv.figuresLost))) : null,
    pv.removed ? h('div', { class: 'warnbox' },
      h('p', null, sentences(
        tn('banks.retire.box', pv.removed, { name }),
        pv.removed_stats ? tn('banks.retire.stats', pv.removed_stats) : null)),
      pv.removed_samples?.length ? [
        h('p', { class: 'dim' }, t('banks.retire.samples')),
        h('ul', null, pv.removed_samples.map((s) => h('li', { lang: 'en' }, s))),
      ] : null,
      h('p', { class: 'dim' }, t('banks.retire.onlyAdd'))) : null,
    same ? h('p', { class: 'bk-hint bk-same' }, t('banks.preview.same', { name })) : null,
    picker ? picker.el : null,
    importError ? h('div', { class: 'err', role: 'alert', id: 'bk-catpick-err', tabindex: '-1' }, h('p', null, errorText(importError, 'banks.err.confirmFailed'))) : null,
    // The decision comes right after the summary and the warnings; the per-sheet detail follows as optional reading
    h('div', { class: 'acts bk-acts' },
      h('button', { class: 'btn primary', type: 'button', disabled: nothing || same || working, onclick: () => void confirmPending() }, confirmLabel),
      h('button', { class: 'btn', type: 'button', disabled: working, onclick: () => void cancelPending() }, t('banks.preview.cancel'))),
    pv.sheets.length ? [
      h('h3', { class: 'bk-plan-h' }, t('banks.preview.sheets')),
      h('ul', { class: 'bk-rows' }, pv.sheets.map(sheetPlanRow)),
    ] : null,
  ];
}

function doneBox(d: Done): HTMLElement {
  return h('div', { class: 'okbox', role: 'status', id: 'bk-done', tabindex: '-1' },
    // A-OWNER-33: the close "x" in the notice's top-right corner, as on the AI status cards
    h('button', {
      class: 'gen-x', type: 'button', 'aria-label': t('common.close'), title: t('common.close'),
      onclick: () => {
        done = null;
        after = { focus: 'bk-import-h' };
        render();
      },
    }, miniIcon('x')),
    h('p', { class: 'ok-t' }, d.isNew
      ? t('banks.done.titleNew', { name: d.name, file: d.file })
      : t('banks.done.titleUpdate', { name: d.name, file: d.file })),
    h('p', null, sentences(
      d.isNew ? null : t('banks.done.counts', { added: d.plan.added, updated: d.plan.updated, restored: d.plan.restored, retired: d.plan.removed }),
      tn('banks.done.total', d.total),
      d.plan.figures ? tn('banks.done.figures', d.plan.figures) : null,
      d.plan.skipped ? tn('banks.done.skipped', d.plan.skipped) : null,
      d.isNew ? (d.catFallback ? t('banks.done.catFallback', { none: t('banks.cat.none') })
        : d.category ? t('banks.done.category', { name: d.category }) : null) : null)),
    d.plan.figures && mayDownloadBanks(S.user) ? h('p', null, t('banks.done.figuresWord')) : null,
    h('div', { class: 'acts' },
      h('button', { class: 'btn primary', type: 'button', onclick: () => {
        // The bank just imported is ticked there (v3.8); a bank that is not in the list yet only opens the page
        if (d.bankId == null || !openBankSetup(d.bankId)) navigate({ name: 'study' });
      } }, t('banks.done.start'))));
}

/**
 * v3.8: the file row while a file is sent and checked: the share sent, then "reading and checking", a bar and the stop button.
 * It follows `up` in place, so the button can be pressed at any moment.
 */
function uploadRow(): HTMLElement {
  const text = h('p', { class: 'bk-status', id: 'bk-drop-t' });
  const bar = progressBar(0, t('banks.up.progress'));
  // A live region of its own: it tells the two phases, not every percent
  const phase = h('span', { class: 'sr-only', role: 'status' });
  paintUpload = () => {
    if (!up) return;
    const sent = up.pct >= 100;
    text.textContent = sent ? t('banks.drop.busy') : t('banks.up.sending', { file: up.file, pct: up.pct });
    bar.set(sent ? null : up.pct);
    const now = sent ? t('banks.drop.busy') : t('banks.up.phase', { file: up.file });
    if (phase.textContent !== now) phase.textContent = now;
  };
  paintUpload();
  return h('div', { class: 'bk-droprow bk-uprow', role: 'group', 'aria-label': t('banks.drop.label') },
    text, bar.el, phase,
    cancelButton(t('banks.up.stop'), () => up?.abort(), 'bk-upstop'));
}

/** The upload form: the target pills (for the heading row), the bank picker under them, the hint line and the file row */
function uploadForm(): { choice: HTMLElement; pick: HTMLElement | null; hint: HTMLElement; row: HTMLElement } {
  const targets = updatable();
  const hasBanks = targets.length > 0;
  const locked = busy !== null;
  const statusText = (): string => {
    if (mode === 'new') return t('banks.drop.titleNew');
    return t('banks.drop.titleUpdate', { name: updateId != null ? nameOf(updateId) : '' });
  };

  // Switching the target only updates these nodes (no re-render, so keyboard focus stays on the pill / select).
  // The status names the target for screen readers (it also describes the file button).
  const status = h('span', { class: 'sr-only', id: 'bk-drop-t', role: 'status' }, statusText());
  const select = h('select', {
    id: 'bk-target', disabled: locked || !hasBanks,
    onchange: () => {
      updateId = Number(select.value);
      refresh();
    },
  }, targets.map((b) => h('option', { value: String(b.id) }, t('banks.target.option', { name: b.name, questions: tn('common.questions', b.total) }))));
  if (updateId != null) select.value = String(updateId);
  const pick = hasBanks ? h('div', { class: 'bk-pick', hidden: mode !== 'update' }, h('label', { for: 'bk-target' }, t('banks.target.select')), select) : null;
  const refresh = (): void => {
    if (pick) pick.hidden = mode !== 'update';
    status.textContent = statusText();
  };

  // On a touch screen holding an option shows its explanation (the title is for the mouse)
  const holdOnTouch = <T extends HTMLElement>(el: T, text: string): T => (matches(TOUCH_MQ) ? holdTip(el, text) : el);
  // Two small pills with radio semantics; the full explanation is the tooltip and the radio's description
  const seg = (val: 'new' | 'update', label: string, about: string, shape: typeof ICON_NEW, disabled: boolean): HTMLElement =>
    holdOnTouch(h('label', { class: 'bk-seg' + (disabled ? ' off' : ''), title: about },
      h('input', {
        type: 'radio', name: 'bk-target-mode', value: val, id: `bk-mode-${val}`, checked: mode === val, disabled: disabled || locked,
        'aria-describedby': `bk-mode-${val}-d`,
        onchange: () => {
          mode = val;
          refresh();
        },
      }),
      icon(shape, 'ico bk-seg-ico'),
      h('span', null, label)), about);
  const updateAbout = hasBanks ? t('banks.target.updateSub') : t(isAdmin() ? 'banks.target.noBanks' : 'banks.target.noBanksManager');
  const choice = h('fieldset', { class: 'bk-target', id: 'bk-target-fs' },
    h('legend', { class: 'sr-only' }, t('banks.target.legend')),
    h('div', { class: 'bk-segs' },
      seg('new', t('banks.target.new'), t('banks.target.newSub'), ICON_NEW, false),
      seg('update', t('banks.target.update'), updateAbout, ICON_UPDATE, !hasBanks)),
    h('span', { class: 'sr-only', id: 'bk-mode-new-d' }, t('banks.target.newSub')),
    h('span', { class: 'sr-only', id: 'bk-mode-update-d' }, updateAbout));

  // A plain space (not a margin) before the link: it disappears when the link wraps to the start of a line
  // The link follows the hint like a second sentence: a space in English, nothing after a full-width 。 in zh / ja
  const hint = h('p', { class: 'bk-hint' }, t('banks.import.hint'), t('banks.join2', { a: '', b: '' }),
    h('button', { class: 'linkbtn', type: 'button', onclick: openGuide }, t('banks.import.formatLink')));

  if (up) return { choice, pick, hint, row: uploadRow() };

  const input = h('input', {
    type: 'file', accept: XLSX_ACCEPT, hidden: true, id: 'bk-file',
    onchange: () => {
      const f = input.files?.[0];
      input.value = '';
      void uploadFile(f);
    },
  });
  const row = h('div', { class: 'bk-droprow', role: 'group', 'aria-label': t('banks.drop.label') },
    h('button', {
      class: 'btn bk-choose', id: 'bk-choose', type: 'button', disabled: locked, 'aria-describedby': 'bk-drop-t bk-drop-note',
      onclick: () => input.click(),
    }, t('banks.drop.choose')),
    h('span', { class: 'bk-or' }, t('banks.drop.or')),
    status,
    h('span', { class: 'bk-note', id: 'bk-drop-note' }, t('banks.drop.note', { mb: MAX_MB })),
    input);

  return { choice, pick, hint, row };
}

function importPanel(): HTMLElement {
  const working = busy === 'upload' || busy === 'confirm';
  const attrs = { id: 'bk-import', 'aria-labelledby': 'bk-import-h', 'aria-busy': working ? 'true' : null };
  if (pending) return h('section', { ...attrs, class: 'panel bk-import' }, previewView(pending));

  const f = uploadForm();
  // The whole panel accepts a dropped file (.bk-drop also tells the page-wide handler that a drop is welcome here)
  const sec = h('section', { ...attrs, class: 'panel bk-import bk-drop', 'data-drop': busy === null ? '1' : '0' },
    h('div', { class: 'bk-head' }, h('h2', { id: 'bk-import-h', tabindex: '-1' }, t('banks.import.title')), f.choice),
    f.pick,
    importError ? h('div', { class: 'err', role: 'alert' }, h('p', null, errorText(importError, 'banks.err.uploadFailed'))) : null,
    done ? doneBox(done) : null,
    f.hint,
    f.row);
  sec.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (!busy) sec.classList.add('over');
  });
  sec.addEventListener('dragleave', (e) => {
    if (!(e.relatedTarget instanceof Node && sec.contains(e.relatedTarget))) sec.classList.remove('over');
  });
  sec.addEventListener('drop', (e) => {
    e.preventDefault();
    sec.classList.remove('over');
    if (!busy) void uploadFile(e.dataTransfer?.files[0]);
  });
  return sec;
}

// ---------------------------------------------------------------- bank list

/**
 * v1.6: the Download button. The format dialog (Excel / Word) opens first; one tap on a format starts the download. The
 * server is the real check (403 without the right, 404 for a bank the user cannot see); the button is a convenience.
 */
/**
 * v1.9: the language checkboxes of the download dialog (中文 / English / 日本語, all ticked). With none ticked the format
 * buttons are disabled and a short alert says why; without English a note says the Excel cannot be imported again.
 */
function langPicker(boxes: Map<DownloadLang, HTMLInputElement>, setPickable: (on: boolean) => void): HTMLElement {
  const none = h('p', { class: 'bk-hint dl-none', role: 'alert', hidden: true }, t('banks.dl.langsNone'));
  const noEn = h('p', { class: 'bk-hint dl-noen', hidden: true }, t('banks.dl.noEnglish'));
  const sync = (): void => {
    const any = DOWNLOAD_LANGS.some((l) => boxes.get(l)?.checked);
    none.hidden = any;
    noEn.hidden = boxes.get('en')?.checked !== false;
    setPickable(any);
  };
  const lang = (l: DownloadLang): HTMLElement => {
    const box = h('input', { type: 'checkbox', checked: true, id: `dlg-lang-${l}`, onchange: sync });
    boxes.set(l, box);
    const code = l === 'zh' ? 'zh-CN' : l;
    return h('label', { class: 'dl-lang' }, box, h('span', { lang: code }, LANG_LABEL[l]));
  };
  return h('fieldset', { class: 'dl-langs' }, h('legend', null, t('banks.dl.langs')), DOWNLOAD_LANGS.map(lang), none, noEn);
}

async function chooseDownload(b: BankSummary): Promise<void> {
  if (asking || downloadingId !== null) return;
  asking = true;
  let fmt: DownloadFormat | null;
  // v1.9: the language boxes (all ticked, not remembered); they stay readable after the dialog closed
  const boxes = new Map<DownloadLang, HTMLInputElement>();
  const ticked = (): DownloadLang[] => canonicalLangs(DOWNLOAD_LANGS.filter((l) => boxes.get(l)?.checked !== false));
  try {
    fmt = await askPick({
      title: t('banks.dl.title'),
      body: t('banks.dl.body', { name: b.name }),
      extra: (setPickable) => langPicker(boxes, setPickable),
      choices: FORMAT_CHOICES.map((c) => ({ value: c.format, icon: c.icon, label: t(c.label), hint: t(c.hint), aria: t(c.aria, { name: b.name }) })),
      back: t('banks.dl.back'),
    });
  } finally {
    asking = false;
  }
  if (!fmt || downloadingId !== null) return;

  downloadingId = b.id;
  if (onBanksPage()) render();
  try {
    const langs = ticked();
    const f = await downloadBank(b.id, fmt, langs);
    const file = f.name ?? fallbackFileName(b.name, fmt, langs);
    saveFile(f.blob, file);
    toast(t('banks.dl.done', { file }));
  } catch (e) {
    toast(errorText(e));
    // The right or the bank is gone (403 / 404): read the library and the sign-in state again
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) void refreshLibrary().catch(() => {});
  } finally {
    downloadingId = null;
    if (onBanksPage()) render();
  }
}

/** One of a bank's actions (BL-1): a mini icon and 2 to 3 words in the UI language; the bank's name is only in the accessible name */
function bankAct(id: string, ic: MiniIcon, text: string, aria: string, disabled: boolean, onClick: () => void, tone: 'default' | 'danger' = 'default'): HTMLButtonElement {
  const btn = iconButton({ icon: ic, label: text, tone, showLabel: true, onClick });
  btn.id = id;
  btn.disabled = disabled;
  btn.classList.add('bk-act');
  btn.setAttribute('aria-label', aria);
  return btn;
}

/** The checkbox of a bank or a sheet: a 44 px tap area around a 20 px box */
function selBox(label: string, on: () => void): { wrap: HTMLElement; box: HTMLInputElement } {
  const box = h('input', { type: 'checkbox', class: 'bk-box', 'aria-label': label, onchange: on });
  return { wrap: h('label', { class: 'bk-check' }, box), box };
}

/** Bank list parts of the selection, from the page's own list */
const selBanks = (banks: readonly BankSummary[] = managed()): SelBank[] =>
  banks.map((b) => ({ id: b.id, ai: b.ai != null, sheets: pickableSheets(b.sheets) }));

function syncBoxes(): void {
  for (const fn of boxSync) fn();
  drawBar();
}

function bankCard(b: BankSummary): HTMLElement {
  const canManage = manageable(b);
  const canDownload = mayDownloadBanks(S.user);
  const deleting = deletingId === b.id;
  const open = openSheets.has(b.id);
  const boxId = `bk-sheets-${b.id}`;
  const created = t('banks.list.createdAt', { at: b.createdAt });
  // Administrators see whose upload each bank is (a bank manager's list holds only their own banks)
  const owner = isAdmin() ? ownerView(b, S.user?.id) : { kind: 'none' as const };
  const ownerText = owner.kind === 'you' ? t('banks.list.ownerYou') : owner.kind === 'other' ? t('banks.list.owner', { name: owner.name }) : null;
  const usable = b.sheets.filter((x) => x.usable > 0).length;
  const counts = t('home.pick.bankSub', { questions: tn('common.questions', b.total), sheets: tn('common.sheets', usable) });

  // BL-3: the bank box is tri-state over its sheets; an AI bank has its one sheet only as part of the bank
  const names = pickableSheets(b.sheets);
  const bankBox = selBox(t('banks.sel.bankBox', { name: b.name }), () => {
    for (const sheet of names) {
      if (bankBox.box.checked) sel.set(sheetSelKey(b.id, sheet), { bank: b.id, sheet });
      else sel.delete(sheetSelKey(b.id, sheet));
    }
    syncBoxes();
  });
  const sheetBoxes: Array<{ name: string; box: HTMLInputElement }> = [];
  const sync = (): void => {
    const n = names.filter((x) => sel.has(sheetSelKey(b.id, x))).length;
    bankBox.box.checked = names.length > 0 && n === names.length;
    bankBox.box.indeterminate = n > 0 && n < names.length;
    for (const x of sheetBoxes) x.box.checked = sel.has(sheetSelKey(b.id, x.name));
  };

  // v3.1.1 (owner): only the sheets with usable questions are listed, with no retired counts (the import report still says
  // what an update retires)
  const rows = b.ai ? [] : b.sheets.filter((x) => x.usable > 0).map((x) => {
    if (!canManage) {
      return h('li', { class: 'bk-row bk-sheetrow' }, line(x.name, facts(tn('banks.sheet.usable', x.usable))));
    }
    const sb = selBox(t('banks.sel.sheetBox', { sheet: x.name, name: b.name }), () => {
      if (sb.box.checked) sel.set(sheetSelKey(b.id, x.name), { bank: b.id, sheet: x.name });
      else sel.delete(sheetSelKey(b.id, x.name));
      syncBoxes();
    });
    sheetBoxes.push({ name: x.name, box: sb.box });
    return h('li', { class: 'bk-row bk-sheetrow' }, sb.wrap, line(x.name, facts(tn('banks.sheet.usable', x.usable))));
  });
  if (canManage) boxSync.push(sync);

  // the facts that used to sit under the name (file, updated, owner) live in the folded part, so the row stays compact
  const metaLine = b.ai ? t(aiMetaLine(b.ai).key as MsgKey, aiMetaLine(b.ai).params) : b.filename || t('common.none');
  const factsLine = h('p', { class: 'bk-bankfacts' }, dotted(
    h('span', null, metaLine),
    h('span', { class: 'num bk-nw' }, t('banks.list.updatedAt', { at: b.updatedAt })),
    ownerText ? h('span', { class: 'bk-owner' + (owner.kind === 'other' ? ' other' : '') }, ownerText) : null));
  const box = h('div', { class: 'bk-sheetbox', id: boxId, hidden: !open },
    rows.length ? h('ul', { class: 'bk-sheetrows' }, rows) : null,
    factsLine,
    h('p', { class: 'bk-created num' }, created));

  const expand = iconButton({ icon: 'chevDown', label: t('banks.list.sheetsAria', { name: b.name }), onClick: () => {
    const now = box.hidden;
    box.hidden = !now;
    if (now) openSheets.add(b.id);
    else openSheets.delete(b.id);
    expand.setAttribute('aria-expanded', String(now));
  } });
  expand.id = `bk-expand-${b.id}`;
  expand.classList.add('bk-expand');
  expand.setAttribute('aria-expanded', String(open));
  expand.setAttribute('aria-controls', boxId);

  const acts = h('div', { class: 'bk-bankacts' },
    // v1.6: Download comes first and is the only action of a bank this page does not manage
    canDownload
      ? bankAct(`bk-download-${b.id}`, 'download', downloadingId === b.id ? t('banks.dl.preparing') : t('banks.act.downloadShort'),
        t('banks.list.downloadAria', { name: b.name }), downloadingId !== null, () => void chooseDownload(b))
      : null,
    canManage && !b.ai ? bankAct(`bk-update-${b.id}`, 'upload', t('banks.act.updateShort'), t('banks.list.updateAria', { name: b.name }), busy === 'delete', () => chooseUpdate(b)) : null,
    canManage
      ? bankAct(`bk-delete-${b.id}`, 'trash', deleting ? t('banks.list.deleting') : t('banks.act.deleteShort'), t('banks.list.deleteAria', { name: b.name }),
        busy !== null, () => void removeBank(b), 'danger')
      : null);

  const card = h('article', { class: 'bk-bank', 'aria-labelledby': `bk-name-${b.id}` },
    h('div', { class: 'bk-bankhead' },
      canManage ? bankBox.wrap : null,
      h('div', { class: 'bk-bankmain' },
        h('h3', { class: 'bk-bankname', id: `bk-name-${b.id}` }, b.name),
        h('p', { class: 'bk-bankmeta bk-tap', onclick: () => expand.click() },
          // v3.1.1 (owner): retired questions are not mentioned in the list: an update simply makes the new file current
          counts)),
      b.ai ? aiSetBadge(b.ai) : null,
      acts,
      expand),
    // v0.7: every question retired (questions from an older Excel layout): say so, and how to use the bank again
    retiredOnly(b) ? h('p', { class: 'bk-old' }, t('banks.list.oldLayout')) : null,
    box);
  sync();
  return card;
}

/**
 * The toolbar of the checked sheets (BL-3): the count, AI 生成题, 删除所选 and a clear button. Above the list it is always there
 * (greyed while nothing is checked), so the list never jumps when the first box is ticked. On a phone (v3.8) it is under the
 * list and shows only while something is checked, pinned to the bottom of the screen.
 */
function drawBar(): void {
  if (!barHost) return;
  const n = selectionCount(sel.keys(), selBanks());
  barHost.classList.toggle('on', n > 0);
  if (phone) liftToastAbove(n > 0 ? barHost : null);
  // A-OWNER-30: the button reads the whole selection, so ticking only AI banks greys it with the reason (AI sheets are never sent)
  const scope = [...sel.values()];
  const clear = h('button', { class: 'btn quiet bk-selclear', type: 'button', disabled: n === 0, onclick: () => { sel.clear(); syncBoxes(); } }, t('banks.sel.clear'));
  barHost.replaceChildren(
    h('span', { class: 'bk-selcount', role: 'status' }, tn('banks.sel.count', n)),
    phone ? clear : '',
    h('div', { class: 'bk-selacts' },
      selectedGenButton(scope),
      // v3.1: administrators move the banks of the checked sheets into a category
      isAdmin() && S.categories.length > 0 ? h('button', {
        class: 'btn ghost bk-selmove', id: 'bk-movecat', type: 'button', disabled: busy !== null || n === 0, 'aria-label': t('banks.cat.move'), onclick: () => void moveSelectedBanks(),
      }, t(phone ? 'banks.cat.moveOne' : 'banks.cat.move')) : null,
      h('button', {
        class: 'btn danger bk-seldel', type: 'button', disabled: busy !== null || n === 0, 'aria-label': t('banks.sel.delete'), onclick: () => void removeSelected(),
      }, t('banks.sel.deleteShort')),
      phone ? null : clear));
}

/**
 * Asks before deleting what is checked, with the banks as they are now: what goes whole, what loses single sheets, and whose
 * study records the box means. Null when cancelled or when nothing of it is left.
 */
async function askRemoveSelected(): Promise<{ plan: DeletionPlan; withRecords: boolean } | null> {
  const banks = await banksForDelete();
  if (!banks) return null;
  const plan = deletionPlan(sel.keys(), selBanks(banks));
  if (!plan.banks.length && !plan.parts.length) {
    await deleteTargetGone(new LocalError('banks.err.selGone'));
    return null;
  }
  const byId = (id: number): BankSummary | undefined => banks.find((b) => b.id === id);
  const lines = [
    ...plan.banks.map((id) => t('banks.sel.delBank', { name: byId(id)?.name ?? '' })),
    ...plan.parts.map((p) => t('banks.sel.delSheets', { name: byId(p.id)?.name ?? '', sheets: p.sheets.join(t('common.listSep')) })),
  ];
  const title = t('banks.sel.delTitle');
  const body = lines.map((l) => `• ${l}`).join('\n') + '\n' + t('banks.sel.delWarn');
  // The server's counts are per bank (and a manager's are their own), so they say something about whole banks only
  const own = !isAdmin();
  const whole = plan.banks.flatMap((id) => byId(id) ?? []);
  const studied = whole.reduce((n, b) => n + b.studied, 0);
  if (!plan.parts.length && studied === 0 && whole.every((b) => b.records === 0)) {
    const ok = await ask({ title, body: body + '\n' + t(own ? 'banks.sel.noHistoryOwn' : 'banks.sel.noHistory'), ok: t('common.delete'), danger: true });
    return ok ? { plan, withRecords: false } : null;
  }
  const r = await askCheck({
    title, body, ok: t('common.delete'), danger: true,
    check: {
      label: t(own ? 'banks.sel.delCheckOwn' : 'banks.sel.delCheck'),
      hint: sentences(studied ? tn(own ? 'banks.sel.delStudiedOwn' : 'banks.sel.delStudied', studied) : null, t(own ? 'banks.sel.delHintOwn' : 'banks.sel.delHint')),
    },
  });
  return r.ok ? { plan, withRecords: r.checked } : null;
}

/** One confirm for everything that goes (BL-3): whole banks through the bank route, partly checked banks through the sheet route */
async function removeSelected(): Promise<void> {
  if (busy || asking) return;
  asking = true;
  let choice: Awaited<ReturnType<typeof askRemoveSelected>>;
  try {
    choice = await askRemoveSelected();
  } finally {
    asking = false;
  }
  if (!choice || busy) return;
  const { plan, withRecords } = choice;
  busy = 'delete';
  listError = null;
  render();
  try {
    for (const id of plan.banks) {
      applyBankDeleted(await deleteBank(id, withRecords), id);
      if (pending && pending.target === id) pending = null;
      if (done && done.bankId === id) done = null;
    }
    for (const p of plan.parts) applyBankDeleted(await deleteSheets(p.id, p.sheets, withRecords), p.id, p.sheets);
    // v3.5: the questions are read once, after the last delete
    await refreshAfterDelete();
    importsWanted = true;
    sel.clear();
    toast(t('banks.sel.done'));
    after = { focus: 'bk-list-h' };
  } catch (e) {
    listError = e;
    // Some may be deleted already: the banks and the records as they are now
    await refreshAfterDelete();
  }
  busy = null;
  if (onBanksPage()) render();
}

// ---------------------------------------------------------------- v3.1: bank categories

/** Ids of the categories folded on the page (all open by default); 0 stands for the uncategorised group. In memory only. */
const catFolded = new Set<number>();

/** The banks of the checked sheets, in list order (a bank counts once however many of its sheets are checked) */
function selectedBankIds(): number[] {
  const ids = new Set([...sel.values()].map((v) => v.bank));
  return managed().filter((b) => ids.has(b.id)).map((b) => b.id);
}

/**
 * The single-choice list of categories (in order) and "Uncategorised"; `move` runs on submit and returns an error text (the
 * dialog stays open) or null. Choosing the category the bank(s) are in already closes it without a request. The caller owns `asking`.
 */
async function pickCategoryDialog(o: {
  title: string;
  start: number | null | undefined;
  move: (to: number | null) => Promise<string | null>;
}): Promise<void> {
  const box = h('div');
  let chosen: number | null = null;
  /** (Re)draws the radio list from S.categories; keeps `chosen` if it still exists, else starts over */
  const fill = (first: boolean): void => {
    const options: Array<{ id: number | null; label: string }> = [
      ...S.categories.map((c) => ({ id: c.id, label: c.name })),
      { id: null, label: t('banks.cat.none') },
    ];
    // Start on the given category (a move to it is then a no-op), else on the first one
    const keep = first ? -1 : options.findIndex((x) => x.id === chosen);
    const at = keep >= 0 ? keep : Math.max(0, options.findIndex((x) => x.id === o.start));
    chosen = options[at]!.id;
    const list = h('div', { class: 'bkc-picks', role: 'radiogroup', 'aria-label': o.title },
      options.map((x, i) => {
        const radio = h('input', {
          type: 'radio', name: 'bk-movecat-to', value: String(x.id ?? ''), checked: i === at,
          onchange: () => {
            chosen = x.id;
          },
        });
        return h('label', { class: 'bkc-pick' }, radio, h('span', { class: 'bkc-pickname' }, x.label));
      }));
    box.replaceChildren(...(S.categories.length ? [list] : [h('p', { class: 'dim' }, t('banks.cat.empty')), list]));
  };
  fill(true);
  await formDialog({
    title: o.title,
    content: box,
    ok: t('banks.cat.moveOk'),
    busy: t('common.saving'),
    submit: async () => {
      if (o.start !== undefined && chosen === o.start) return null; // nothing would move
      const problem = await o.move(chosen);
      // A failed move may have refreshed the list (a category deleted meanwhile): redraw the choices from the store
      if (problem) fill(false);
      return problem;
    },
  });
}

/** A move refused because the target category is gone: re-read the bank list and the categories (the error is shown anyway) */
async function movedToGone(e: unknown): Promise<void> {
  if (!(e instanceof ApiError && e.code === 'banks.categoryNotFound')) return;
  try {
    await refreshBankList();
  } catch {
    /* keep what we have */
  }
}

/** The pick dialog of "Move to category…" for the checked banks; the move happens on submit */
async function moveSelectedBanks(): Promise<void> {
  if (busy || asking) return;
  const ids = selectedBankIds();
  if (!ids.length) return;
  // Start on the category every selected bank already shares, else on the first one
  const homes = new Set(ids.map((id) => S.banks.find((b) => b.id === id)?.categoryId ?? null));
  const shared = homes.size === 1 ? [...homes][0]! : undefined;
  asking = true;
  try {
    await pickCategoryDialog({
      title: tn('banks.cat.moveTitle', ids.length),
      start: shared,
      move: async (to) => {
        try {
          applyBankList(await moveBanks(ids, to));
        } catch (e) {
          await movedToGone(e);
          return t('banks.cat.failed', { reason: errorText(e) });
        }
        toast(tn('banks.cat.moved', ids.length));
        return null;
      },
    });
  } finally {
    asking = false;
  }
  if (onBanksPage()) render();
}

/**
 * The category manager (administrators): add, rename, delete and re-order the categories, and re-order the banks inside each
 * group. One call per action; every answer is the fresh bank list, so the dialog and the page behind it redraw from the store.
 */
function openCategoryManager(): void {
  const titleId = dialogTitleId();
  /** Category being renamed (its inline field is open) */
  let renaming: number | null = null;
  let draft = '';
  /** Groups whose bank list is open: category ids, 0 = uncategorised */
  const openLists = new Set<number>();
  let working = false;
  let error: string | null = null;
  /** The text typed into the create field (kept across redraws; cleared after a successful create) */
  let createDraft = '';
  const body = h('div', { class: 'bkc-body' });
  const d = h('dialog', { class: 'dlg dlg-wide bkc-dlg', 'aria-labelledby': titleId },
    h('h3', { id: titleId, tabindex: '-1' }, t('banks.cat.title')),
    body,
    h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'button', onclick: () => d.close('done') }, t('banks.cat.close'))));

  async function run(op: CategoryEdit, focusId?: string): Promise<boolean> {
    if (working) return false;
    working = true;
    error = null;
    draw();
    let ok = true;
    try {
      applyBankList(await editCategories(op));
      // Before the redraw below, which fills the field from it; a refused name stays in the field
      if (op.op === 'create') createDraft = '';
    } catch (e) {
      ok = false;
      error = t('banks.cat.failed', { reason: errorText(e) });
      // The categories or the banks were changed on another device: with the old list every further try would fail the same way
      if (e instanceof ApiError && (e.status === 404 || e.code === 'banks.categoryNotFound' || e.code === 'banks.categoryOrder')) {
        await refreshBankList().then(() => { error = t('banks.cat.stale'); }, () => {});
        if (renaming != null && !S.categories.some((c) => c.id === renaming)) renaming = null;
      }
    }
    working = false;
    draw(focusId);
    if (onBanksPage()) render();
    return ok;
  }

  const iconBtn = (ic: MiniIcon, label: string, onClick: () => void, o: { disabled?: boolean; id?: string; tone?: 'danger' } = {}): HTMLButtonElement => {
    const b = iconButton({ icon: ic, label, tone: o.tone ?? 'default', onClick });
    b.classList.add('bkc-ib');
    b.disabled = !!o.disabled || working;
    if (o.id) b.id = o.id;
    return b;
  };

  /** "Move…" of one bank: picks the category in a dialog on top of this one */
  function moveOneButton(b: BankSummary): HTMLButtonElement {
    const btn = iconButton({ icon: 'folderMove', label: t('banks.cat.moveOne'), showLabel: true, onClick: () => void moveOne(b) });
    btn.classList.add('bkc-ib', 'bkc-move');
    btn.id = 'bkc-bmove-' + b.id;
    btn.disabled = working;
    btn.setAttribute('aria-label', t('banks.cat.moveOneAria', { name: b.name }));
    return btn;
  }

  async function moveOne(b: BankSummary): Promise<void> {
    if (working) return;
    working = true;
    draw();
    try {
      await pickCategoryDialog({
        title: t('banks.cat.moveOneTitle', { name: b.name }),
        start: b.categoryId,
        move: async (to) => {
          try {
            applyBankList(await moveBanks([b.id], to));
          } catch (e) {
            await movedToGone(e);
            return t('banks.cat.failed', { reason: errorText(e) });
          }
          openLists.add(to ?? 0);
          toast(t('banks.cat.movedOne', { name: b.name, cat: to != null ? (S.categories.find((c) => c.id === to)?.name ?? '') : t('banks.cat.none') }));
          return null;
        },
      });
    } finally {
      working = false;
    }
    draw();
    if (onBanksPage()) render();
    // The manager was covered while the pick dialog was open; the old button is gone, so focus the new one by id
    document.getElementById('bkc-bmove-' + b.id)?.focus();
  }

  /** The re-orderable list of one group's banks */
  function bankList(g: BankGroup<BankSummary>): HTMLElement {
    const key = g.category?.id ?? 0;
    const ids = g.banks.map((b) => b.id);
    const categoryId = g.category?.id ?? null;
    if (!g.banks.length) return h('p', { class: 'dim bkc-none', id: `bkc-banks-${key}` }, t('banks.cat.noBanks'));
    return h('ol', { class: 'bkc-banklist', id: `bkc-banks-${key}` }, g.banks.map((b, i) => h('li', { class: 'bkc-bank' },
      h('span', { class: 'bkc-bankname', title: b.name }, b.name),
      h('span', { class: 'bkc-btns' },
        iconBtn('up', t('banks.cat.upAria', { name: b.name }), () => void run({ op: 'bankOrder', categoryId, ids: moveInList(ids, b.id, -1) }, `bkc-bup-${b.id}`),
          { disabled: i === 0, id: `bkc-bup-${b.id}` }),
        iconBtn('down', t('banks.cat.downAria', { name: b.name }), () => void run({ op: 'bankOrder', categoryId, ids: moveInList(ids, b.id, 1) }, `bkc-bdown-${b.id}`),
          { disabled: i === ids.length - 1, id: `bkc-bdown-${b.id}` }),
        moveOneButton(b)))));
  }

  /** The toggle that opens a group's bank list ("Banks in {name}") */
  function listToggle(g: BankGroup<BankSummary>): HTMLButtonElement {
    const key = g.category?.id ?? 0;
    const open = openLists.has(key);
    const label = g.category ? t('banks.cat.banksOf', { name: g.category.name }) : t('banks.cat.banksNone');
    return h('button', {
      class: 'btn quiet bkc-toggle', type: 'button', 'aria-expanded': String(open), 'aria-controls': `bkc-banks-${key}`, id: `bkc-toggle-${key}`,
      onclick: () => {
        if (openLists.has(key)) openLists.delete(key);
        else openLists.add(key);
        draw(`bkc-toggle-${key}`);
      },
    }, miniIcon('chevDown', 'bkc-chev'), h('span', null, label));
  }

  function categoryRow(g: BankGroup<BankSummary>, i: number, all: readonly BankCategory[]): HTMLElement {
    const c = g.category!;
    const key = c.id;
    const orderIds = all.map((x) => x.id);
    let head: HTMLElement;
    if (renaming === c.id) {
      const input = h('input', {
        type: 'text', class: 'bkc-input', maxlength: '60', value: draft, id: `bkc-edit-${key}`, 'aria-label': t('banks.cat.renameAria', { name: c.name }),
        autocomplete: 'off', oninput: () => {
          draft = input.value;
        },
      });
      head = h('form', {
        class: 'bkc-line bkc-edit', novalidate: true,
        onsubmit: (e: SubmitEvent) => {
          e.preventDefault();
          const name = cleanCategoryName(input.value);
          if (!validCategoryName(name)) {
            error = t('banks.cat.nameBad');
            draw(`bkc-edit-${key}`);
            return;
          }
          if (name === c.name) {
            renaming = null;
            draw(`bkc-rename-${key}`);
            return;
          }
          void run({ op: 'rename', id: c.id, name }).then((ok) => {
            if (ok) renaming = null;
            // (a category deleted elsewhere has no row any more: the focus goes to the name field on top)
            draw(ok ? `bkc-rename-${key}` : `bkc-edit-${key}`);
          });
        },
      },
      input,
      h('span', { class: 'bkc-btns' },
        h('button', { class: 'btn primary bkc-btn', type: 'submit', disabled: working }, t('banks.cat.save')),
        h('button', {
          class: 'btn bkc-btn', type: 'button', disabled: working,
          onclick: () => {
            renaming = null;
            error = null;
            draw(`bkc-rename-${key}`);
          },
        }, t('banks.cat.cancel'))));
    } else {
      head = h('div', { class: 'bkc-line' },
        h('span', { class: 'bkc-name', title: c.name }, miniIcon('folder', 'bkc-ico'), h('span', null, c.name)),
        h('span', { class: 'bkc-btns' },
          iconBtn('up', t('banks.cat.upAria', { name: c.name }), () => void run({ op: 'order', ids: moveInList(orderIds, c.id, -1) }, `bkc-up-${key}`),
            { disabled: i === 0, id: `bkc-up-${key}` }),
          iconBtn('down', t('banks.cat.downAria', { name: c.name }), () => void run({ op: 'order', ids: moveInList(orderIds, c.id, 1) }, `bkc-down-${key}`),
            { disabled: i === all.length - 1, id: `bkc-down-${key}` }),
          iconBtn('pencil', t('banks.cat.renameAria', { name: c.name }), () => {
            renaming = c.id;
            draft = c.name;
            error = null;
            draw(`bkc-edit-${key}`);
          }, { id: `bkc-rename-${key}` }),
          iconBtn('trash', t('banks.cat.deleteAria', { name: c.name }), () => void deleteCategory(c), { tone: 'danger', id: `bkc-del-${key}` })));
    }
    return h('li', { class: 'bkc-cat' }, head, listToggle(g), openLists.has(key) ? bankList(g) : null);
  }

  async function deleteCategory(c: BankCategory): Promise<void> {
    if (working) return;
    const yes = await ask({
      title: t('banks.cat.delete.confirmTitle', { name: c.name }), body: t('banks.cat.delete.confirmBody'), ok: t('common.delete'), danger: true,
    });
    if (!yes || !d.isConnected) return;
    if (renaming === c.id) renaming = null;
    openLists.delete(c.id);
    await run({ op: 'delete', id: c.id }, 'bkc-name');
  }

  function draw(focusId?: string): void {
    const { hasCategories, groups } = groupBanks(S.banks, S.categories);
    const cats = groups.filter((g) => g.category != null);
    const rest = groups.find((g) => g.category == null && g.banks.length > 0) ?? null;
    const nameIn = h('input', { type: 'text', class: 'bkc-input', id: 'bkc-name', maxlength: '60', placeholder: t('banks.cat.namePh'), 'aria-label': t('banks.cat.namePh'), autocomplete: 'off', value: createDraft,
      oninput: () => {
        createDraft = nameIn.value;
      } });
    const create = h('form', {
      class: 'bkc-create', novalidate: true,
      onsubmit: (e: SubmitEvent) => {
        e.preventDefault();
        const name = cleanCategoryName(nameIn.value);
        if (!validCategoryName(name)) {
          error = t('banks.cat.nameBad');
          draw('bkc-name');
          return;
        }
        void run({ op: 'create', name }, 'bkc-name');
      },
    }, nameIn, h('button', { class: 'btn primary bkc-btn', type: 'submit', disabled: working }, t('banks.cat.create')));
    const allCats = S.categories;
    const parts: Node[] = [create];
    if (error) parts.push(h('div', { class: 'err', role: 'alert' }, h('p', null, error)));
    parts.push(
      hasCategories ? h('ul', { class: 'bkc-cats' }, cats.map((g, i) => categoryRow(g, i, allCats))) : h('p', { class: 'dim bkc-empty' }, t('banks.cat.empty')),
      rest ? h('div', { class: 'bkc-cat bkc-rest' },
        h('div', { class: 'bkc-line' }, h('span', { class: 'bkc-name' }, miniIcon('folder', 'bkc-ico'), h('span', null, t('banks.cat.none')))),
        listToggle(rest), openLists.has(0) ? bankList(rest) : null) : document.createComment(''));
    body.replaceChildren(...parts);
    if (working) d.setAttribute('aria-busy', 'true');
    else d.removeAttribute('aria-busy');
    if (focusId) {
      const el = body.querySelector<HTMLElement>('#' + focusId) ?? body.querySelector<HTMLElement>('#bkc-name');
      el?.focus({ preventScroll: true });
    }
  }

  d.addEventListener('close', () => {
    d.remove();
    // The button that opened the dialog gets the focus back
    document.getElementById('bk-catmanage')?.focus({ preventScroll: true });
  });
  draw();
  document.body.append(d);
  d.showModal();
  d.querySelector<HTMLElement>('#' + titleId)?.focus({ preventScroll: true });
}

/** One category group of the bank list: a head with the fold button, the name and the count, then the bank cards */
function categorySection(g: BankGroup<BankSummary>): HTMLElement {
  const id = g.category?.id ?? 0;
  const name = g.category?.name ?? t('banks.cat.none');
  const open = !catFolded.has(id);
  const bodyId = `bk-catbody-${id}`;
  const label = (isOpen: boolean): string => t(isOpen ? 'banks.cat.fold' : 'banks.cat.unfold', { name });
  const cards = h('div', { class: 'bk-banks bk-catbanks', id: bodyId, hidden: !open }, g.banks.map(bankCard));
  const fold = h('button', {
    class: 'bk-catfold', type: 'button', 'aria-expanded': String(open), 'aria-controls': bodyId, 'aria-label': label(open),
    onclick: () => toggle(),
  }, icon(ICON_CHEVRON, 'ico bk-catchev'));
  function toggle(): void {
    const now = cards.hidden;
    cards.hidden = !now;
    if (now) catFolded.delete(id);
    else catFolded.add(id);
    fold.setAttribute('aria-expanded', String(now));
    fold.setAttribute('aria-label', label(now));
  }
  return h('section', { class: 'bk-cat', 'aria-labelledby': `bk-catname-${id}` },
    h('div', { class: 'bk-cathead' },
      fold,
      h('h3', { class: 'bk-catname cat-folder', id: `bk-catname-${id}`, title: name, onclick: () => toggle() }, name),
      h('span', { class: 'bk-catcount' }, tn('banks.cat.count', g.banks.length))),
    cards);
}

function banksPanel(): HTMLElement {
  const admin = isAdmin();
  const view = bankPageView(S.user);
  const downloadOnly = view === 'download';
  const list = listed();
  const mayManage = managed().length > 0 && !downloadOnly;
  // forget checks of banks and sheets that are gone
  for (const [k, v] of [...sel]) {
    const b = managed().find((x) => x.id === v.bank);
    if (!b || !pickableSheets(b.sheets).includes(v.sheet)) sel.delete(k);
  }
  boxSync = [];
  barHost = h('div', { class: 'bk-selbar', role: 'group', 'aria-label': t('banks.sel.group') });
  // v3.1: with categories the list is grouped (a plain user's groups without a bank to show are left out)
  const grouped = groupBanks(list, S.categories);
  const cards = grouped.hasCategories
    ? grouped.groups.filter((g) => admin || g.banks.length > 0).map(categorySection)
    : list.map(bankCard);
  drawBar();
  return h('section', { class: 'panel bk-list', 'aria-labelledby': 'bk-list-h', 'aria-busy': busy === 'delete' ? 'true' : null },
    h('div', { class: 'bk-listhead' },
      h('h2', { id: 'bk-list-h', tabindex: '-1' }, t(admin || mayDownloadBanks(S.user) ? 'banks.list.title' : 'banks.list.titleMine')),
      // v3.1: administrators manage the categories (the server enforces it too)
      admin && !downloadOnly ? h('button', { class: 'btn ghost', id: 'bk-catmanage', type: 'button', onclick: () => openCategoryManager() },
        miniIcon('folder', 'bk-catmanage-ico'), t('banks.cat.manage')) : null),
    // v1.6: a user who may only download gets one line instead of the management parts
    downloadOnly ? h('p', { class: 'bk-hint' }, t('banks.dl.viewOnly')) : null,
    // v1.1 (GB-7): the progress card of a generation / import at the top of the list
    downloadOnly ? null : genCardHost('banks'),
    // v1.3: the coming bank of a running generation (not selectable, no menu)
    downloadOnly ? null : placeholderRow('banks'),
    // A bank manager may also study banks an administrator gave them: say why those are not listed here
    !admin && !downloadOnly && !mayDownloadBanks(S.user) && list.length ? h('p', { class: 'bk-hint bk-mgr-note' }, t('banks.list.managerNote')) : null,
    listError ? h('div', { class: 'err', role: 'alert' }, h('p', null, t('banks.delete.failed', { reason: errorText(listError) }))) : null,
    list.length && mayManage && phone ? h('p', { class: 'bk-hint bk-selhint' }, t('banks.sel.phoneHint')) : null,
    list.length && mayManage && !phone ? barHost : null,
    list.length
      ? [h('div', { class: 'bk-banks' }, cards), mayManage && phone ? barHost : null]
      : [emptyArt('banks'), h('p', { class: 'empty' }, t(downloadOnly ? 'banks.dl.empty' : admin ? 'banks.list.empty' : 'banks.list.emptyManager'))]);
}

// ---------------------------------------------------------------- import history

function historyPanel(): HTMLElement {
  const list = imports;
  const retry = (): void => {
    importsWanted = true;
    render();
  };
  return h('section', { class: 'panel bk-history', id: 'bk-history', 'aria-labelledby': 'bk-history-h' },
    h('h2', { id: 'bk-history-h' }, t('banks.history.title')),
    importsError && !importsLoading ? h('div', { class: 'err', role: 'alert' },
      h('p', null, t('banks.history.failed', { reason: errorText(importsError) })),
      h('div', { class: 'acts bk-retry' }, h('button', { class: 'btn bk-mini', type: 'button', onclick: retry }, t('common.retry')))) : null,
    !list
      ? (importsError && !importsLoading ? null : h('p', { class: 'dim', role: 'status' }, t('common.loading')))
      : !list.length
        ? [emptyArt('history'), h('p', { class: 'empty' }, t('banks.history.empty'))]
        : [
          // One line per import: when, which file, and only the counts that are not zero
          h('ul', { class: 'bk-hist' }, list.slice(0, HISTORY_SHOWN).map((x) => {
            const counts = facts(
              x.total ? tn('common.questions', x.total) : null,
              x.added ? tn('banks.sheet.added', x.added) : null,
              x.updated ? tn('banks.sheet.updated', x.updated) : null,
              x.restored ? tn('banks.sheet.restored', x.restored) : null,
              x.removed ? tn('banks.sheet.retired', x.removed) : null,
              x.skipped ? tn('banks.sheet.unreadable', x.skipped) : null);
            return h('li', null, dotted(
              h('span', { class: 'num bk-nw bk-hist-at' }, x.at),
              h('span', { class: 'bk-hist-file' }, x.filename),
              counts.length ? counts : null));
          })),
          list.length > HISTORY_SHOWN ? h('p', { class: 'bk-note-l' }, t('banks.history.latest', { n: HISTORY_SHOWN })) : null,
        ]);
}

// ---------------------------------------------------------------- Excel format guide

function columns(rows: Array<[string, MsgKey]>): HTMLElement {
  return h('table', { class: 'bk-cols' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, t('banks.guide.colHead')), h('th', { scope: 'col' }, t('banks.guide.contentHead')))),
    h('tbody', null, rows.map(([col, key]) => h('tr', null, h('th', { scope: 'row' }, col), rich('td', t(key))))));
}

/** One language of an example row: its question cell and its answer cell, with their column letters */
interface ExamplePair {
  lang: string;
  q: [string, string];
  a: [string, string];
}

/**
 * The examples of the six-column layout (v0.7: the only layout that can be imported). Made-up content, written in all three
 * languages whatever the interface language is (that is what the columns hold), each shown as three pairs (question |
 * answer) of one language: A | D English, B | E Chinese, C | F Japanese. Every example is one row that the parser reads
 * without a warning (the hotspot items of B and C end with their own choices after a full-width space).
 */
const EXAMPLES: ReadonlyArray<{ title: MsgKey; pairs: readonly ExamplePair[] }> = [
  {
    title: 'banks.guide.exSingle',
    pairs: [
      {
        lang: 'en',
        q: ['A', 'Which planet is known as the Red Planet?\nA. Venus\nB. Mars\nC. Jupiter\nD. Saturn'],
        a: ['D', '【Answer】B\n【Explanation】Iron oxide (rust) in the dust on its surface makes Mars look red.\n【Memory aid】Mars rusts red.'],
      },
      {
        lang: 'zh-CN',
        q: ['B', '哪颗行星被称为“红色星球”？\nA. 金星\nB. 火星\nC. 木星\nD. 土星'],
        a: ['E', '【答案】B\n【解析】火星表面的尘土含有氧化铁（铁锈），所以看起来是红色的。\n【记忆口诀】火星生锈红彤彤。'],
      },
      {
        lang: 'ja',
        q: ['C', '「赤い惑星」と呼ばれる惑星はどれですか。\nA. 金星\nB. 火星\nC. 木星\nD. 土星'],
        a: ['F', '【正解】B\n【解説】火星の表面の砂には酸化鉄（さび）が含まれているため、赤く見えます。\n【覚え方】火星はさびて赤い。'],
      },
    ],
  },
  {
    title: 'banks.guide.exMulti',
    pairs: [
      {
        lang: 'en',
        q: ['A', 'Which two of the following are fruits?\nA. Carrot\nB. Potato\nC. Apple\nD. Onion\nE. Banana'],
        a: ['D', '【Answer】C, E\n【Explanation】Apples and bananas are fruits; the others are vegetables.\n【Memory aid】Sweet ones are fruit.'],
      },
      {
        lang: 'zh-CN',
        q: ['B', '下面哪两个是水果？\nA. 胡萝卜\nB. 土豆\nC. 苹果\nD. 洋葱\nE. 香蕉'],
        a: ['E', '【答案】C、E\n【解析】苹果和香蕉是水果，其他都是蔬菜。\n【记忆口诀】甜的是水果。'],
      },
      {
        lang: 'ja',
        q: ['C', '次のうち果物はどれですか。2 つ選んでください。\nA. にんじん\nB. じゃがいも\nC. りんご\nD. たまねぎ\nE. バナナ'],
        a: ['F', '【正解】C、E\n【解説】りんごとバナナは果物で、ほかは野菜です。\n【覚え方】甘いのが果物。'],
      },
    ],
  },
  {
    title: 'banks.guide.exHotspot',
    pairs: [
      {
        lang: 'en',
        q: ['A', 'HOTSPOT\nFor each statement, choose Yes or No.\n1. The sun rises in the east. Yes / No\n2. The moon is a star. Yes / No'],
        a: ['D', '【Answer】1 Yes; 2 No\n【Explanation】The sun rises in the east. The moon only reflects sunlight; it is not a star.'],
      },
      {
        lang: 'zh-CN',
        q: ['B', '判断下面每句话是否正确。\n1. 太阳从东方升起。　是 / 否\n2. 月亮是恒星。　是 / 否'],
        a: ['E', '【答案】1 是；2 否\n【解析】太阳从东方升起；月亮只是反射太阳光，不是恒星。'],
      },
      {
        lang: 'ja',
        q: ['C', '次の各文が正しいかどうかを選んでください。\n1. 太陽は東から昇る。　はい / いいえ\n2. 月は恒星である。　はい / いいえ'],
        a: ['F', '【正解】1 はい；2 いいえ\n【解説】太陽は東から昇ります。月は太陽の光を反射しているだけで、恒星ではありません。'],
      },
    ],
  },
];

function example(title: MsgKey, pairs: readonly ExamplePair[]): HTMLElement {
  const cell = ([col, text]: [string, string], lang: string): HTMLElement =>
    h('div', null, h('p', { class: 'bk-ex-col' }, t('banks.guide.exCol', { c: col })), h('pre', { class: 'bk-ex-cell', lang }, text));
  return h('figure', { class: 'bk-ex bk-ex6' },
    h('figcaption', null, t(title)),
    pairs.map((x) => h('div', { class: 'bk-ex-cols' }, cell(x.q, x.lang), cell(x.a, x.lang))));
}

/** One foldable sub-section of the guide (BK-2): its open state is kept across re-renders */
function sub(key: string, title: MsgKey, ...body: Child[]): HTMLElement {
  const d = h('details', { class: 'bk-sub', open: openSubs.has(key) },
    h('summary', { class: 'bk-sub-s' }, h('h3', null, t(title)), icon(ICON_CHEVRON, 'ico bk-chev')),
    h('div', { class: 'bk-sub-body' }, body));
  d.addEventListener('toggle', () => {
    if (d.open) openSubs.add(key);
    else openSubs.delete(key);
  });
  return d;
}

/** "Use an outside AI" part of the guide (A-OWNER-79): numbered steps, the prompt in a box that scrolls inside itself, a copy button */
function outsideAiBody(): Child[] {
  const copyBtn = h('button', {
    type: 'button', class: 'btn quiet bk-prompt-copy', id: 'bk-prompt-copy',
    onclick: async () => {
      const ok = await copyOutsidePrompt(copyText);
      toast(t(ok ? 'ai.copied' : 'ai.copyFailed'));
    },
  }, t('ai.copy'));
  const steps = ['aiStep1', 'aiStep2', 'aiStep3', 'aiStep4', 'aiStep5', 'aiStep6'] as const;
  return [
    rich('p', t('banks.guide.aiLead')),
    h('ol', { class: 'bk-points bk-steps' },
      steps.map((k) => rich('li', t(`banks.guide.${k}`, { import: t('banks.drop.choose') })))),
    h('div', { class: 'bk-prompt-head' }, h('p', { class: 'bk-ex-col', id: 'bk-prompt-label' }, t('banks.guide.aiPromptLabel')), copyBtn),
    h('pre', { class: 'bk-prompt', id: 'bk-prompt', tabindex: '0', role: 'region', 'aria-labelledby': 'bk-prompt-label' }, outsidePrompt()),
    h('ul', { class: 'bk-points' }, rich('li', t('banks.guide.aiNote1')), rich('li', t('banks.guide.aiNote2'))),
  ];
}

function guidePanel(): HTMLElement {
  // Folded by default: the summary is the panel's heading row. Column letters are Excel's own (the same in every language).
  // v0.7 (owner): the six-column layout is the only one that can be imported; the guide explains only that one.
  // v1.0 (BK-2): the parts fold on their own (the first is open), and "Collapse" at the end closes the whole guide.
  const d = h('details', { class: 'bk-guide-d', id: 'bk-guide-d', open: guideOpen },
    h('summary', { class: 'bk-guide-s', id: 'bk-guide-s' }, h('h2', { id: 'bk-guide-h' }, t('banks.guide.title')), icon(ICON_CHEVRON, 'ico bk-chev')),
    h('div', { class: 'bk-guide-body' },
      sub('basics', 'banks.guide.basicsTitle',
        rich('p', t('banks.guide.bank')),
        rich('p', t('banks.guide.only')),
        rich('p', t('banks.guide.rows'))),
      sub('columns', 'banks.guide.cols6Title',
        columns([['A', 'banks.guide.c6a'], ['B', 'banks.guide.c6b'], ['C', 'banks.guide.c6c'], ['D', 'banks.guide.c6d'], ['E', 'banks.guide.c6e'],
          ['F', 'banks.guide.c6f']]),
        rich('p', t('banks.guide.cols6Note')),
        rich('p', t('banks.guide.detect'))),
      sub('types', 'banks.guide.typesTitle',
        h('ul', { class: 'bk-points' },
          rich('li', t('banks.guide.single')),
          rich('li', t('banks.guide.multi')),
          rich('li', t('banks.guide.hotspot')),
          rich('li', t('banks.guide.hotspotLangs')))),
      sub('headings', 'banks.guide.headingsTitle',
        rich('p', t('banks.guide.headings')),
        h('ul', { class: 'bk-points' },
          rich('li', t('banks.guide.hAnswer')),
          rich('li', t('banks.guide.hExplain')),
          rich('li', t('banks.guide.hMnemonic'))),
        rich('p', t('banks.guide.headingsMore'))),
      sub('pictures', 'banks.guide.figTitle',
        rich('p', t('banks.guide.figLead')),
        h('ul', { class: 'bk-points' },
          rich('li', t('banks.guide.figOver')),
          rich('li', t('banks.guide.figFormat', { mb: MAX_MB - 2 })),
          rich('li', t('banks.guide.figSize')),
          rich('li', t('banks.guide.figKeep')),
          rich('li', t('banks.guide.figDraw')),
          rich('li', t('banks.guide.figAlt')),
          rich('li', t('banks.guide.figOne')),
          rich('li', t('banks.guide.figCheck')))),
      sub('examples', 'banks.guide.exTitle',
        rich('p', t('banks.guide.exLead')),
        EXAMPLES.map((x) => example(x.title, x.pairs))),
      sub('import', 'banks.guide.importTitle',
        h('ul', { class: 'bk-points' },
          rich('li', t('banks.guide.whole')),
          rich('li', t('banks.guide.others')),
          rich('li', t('banks.guide.identity')),
          rich('li', t('banks.guide.preview')),
          rich('li', t('banks.guide.files', { mb: MAX_MB })),
          rich('li', t('banks.guide.newOrUpdate', { new: t('banks.target.new'), update: t('banks.target.update') })),
          rich('li', t('banks.guide.oldBanks')))),
      sub('outside', 'banks.guide.aiTitle', ...outsideAiBody()),
      h('div', { class: 'bk-guide-end' },
        h('button', {
          type: 'button', class: 'btn quiet bk-collapse', id: 'bk-guide-collapse',
          onclick: () => {
            d.open = false;
            guideOpen = false;
            scrollAndFocus('bk-guide', 'bk-guide-s');
          },
        }, t('common.collapse')))));
  d.addEventListener('toggle', () => {
    guideOpen = d.open;
  });
  return h('section', { class: 'panel bk-guide', id: 'bk-guide', 'aria-labelledby': 'bk-guide-h' }, d);
}

// ---------------------------------------------------------------- page

/**
 * v3.8, two columns: the banks at the left from the top, everything about importing at the right. An import preview needs the
 * width for its tables, so it lies across both columns while it is open.
 */
function wideLayout(): Child[] {
  return [
    pending ? importPanel() : null,
    h('div', { class: 'bk-grid' },
      h('div', { class: 'bk-col' }, banksPanel()),
      h('div', { class: 'bk-col' }, pending ? null : importPanel(), importCard(), historyPanel(), guidePanel())),
  ];
}

export function renderBanks(): HTMLElement {
  phone = matches(PHONE_MQ);
  normalizeTarget();
  if (importsWanted && !importsLoading) void loadImports();
  // v1.6: a user who may only download sees the bank list alone (no import, history or format guide)
  const el = h('div', { class: 'page page-banks' },
    pageHead(t('banks.title')),
    bankPageView(S.user) === 'download'
      ? h('div', { class: 'bk-grid bk-grid-one' }, h('div', { class: 'bk-col' }, banksPanel()))
      : matches(WIDE_MQ) ? wideLayout()
        : h('div', { class: 'bk-grid' },
          h('div', { class: 'bk-col' }, importPanel(), importCard(), banksPanel()),
          h('div', { class: 'bk-col' }, historyPanel(), guidePanel())));
  applyAfter();
  return el;
}
