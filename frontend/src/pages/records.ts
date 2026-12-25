// Study records: the list of exams and (v0.6.5) practice sessions with filters (#/records), one record in detail
// (#/records/<id>) and the wrong-answer review (#/records/wrong). Page-local UI state (filters, detail loading, the review
// filter) lives in this module; the filter rules are in domain/records-filter.ts.
import '../styles/records.css';
import { art, emptyArt } from '../art/index.ts';
import type { ScoreInfo } from '../art/types.ts';
import { ApiError } from '../api/client.ts';
import { bankName, modeName, pageHead, recordBankNames } from '../components/common.ts';
import { aiPlusNow, naTag } from '../components/ai-plus-controls.ts';
import { openAiSummary } from '../components/ai-summary.ts';
import { notebookList, notebookMeter, notebookSwitch } from '../components/notebook-list.ts';
import { dayText, trendChart } from '../components/trend-chart.ts';
import { iconButton, withReason } from '../components/icon-button.ts';
import { miniIcon } from '../components/mini-icons.ts';
import { kindTag } from '../components/kind-tag.ts';
import { controlState, recordSummaryExtra, unavailableParts, type AiPlusView, type ControlState } from '../domain/ai-plus.ts';
import { kindOf } from '../domain/attempt.ts';
import { wholeNotebook } from '../domain/choice.ts';
import {
  NO_FILTERS, filterCount, focusAfterDelete, isFiltered, isKindFilter, matchesRecord, pageRecords, recordsPageSize, type RecordFilters,
} from '../domain/records-filter.ts';
import { pager } from '../components/pager.ts';
import { matches, PHONE_MQ } from '../utils/media.ts';
import { UR, cachedUserRecord, clearUserRecords, enterUserRecords, loadUserRecord, loadUserRecords, newListUi, type ListUi } from '../state/user-records.ts';
import { jumpButton } from '../components/review-jump.ts';
import { reviewItem, reviewParts, type ReviewFilter, type ReviewRow } from '../components/review.ts';
import { groupBanks } from '../domain/categories.ts';
import { defaultFilter, isEmptyAnswer, resultCounts } from '../domain/exam-timer.ts';
import { inNotebook, masterStreakOf, percentOf, shuffle } from '../domain/grading.ts';
import { groupByDay } from '../domain/trend.ts';
import { byMisses, leftOf, pickWeak, WEAK_ROUND } from '../domain/weak-pick.ts';
import { errorText } from '../i18n/errors.ts';
import { t, tn, type MsgKey } from '../i18n/index.ts';
import { routeHash, type Route } from '../router.ts';
import { loadRecord, navigate, onRouteChange, onSignedIn, render, startExam } from '../state/actions.ts';
import { refreshRecords } from '../state/digests.ts';
import { choiceOfRecord } from '../state/last-choice.ts';
import { S, bankIdsOf } from '../state/store.ts';
import type { Mode, Question, QuestionStat, RecordBank, RecordDetail, RecordItem, RecordSummary, UserRecordDetail, UserRef } from '../types/api.ts';
import { h } from '../utils/dom.ts';
import { fmtTime } from '../utils/format.ts';
import { DELETE_ALL_ID, deleteBusy, leaveRecord, removeAll, removeOne } from './records-delete.ts';

// ---------------------------------------------------------------- page-local state

/** The own list's UI state: filters, page, scroll, folded filter bar, detail filter (kept while the app is open). The admin's
 *  view of another user keeps its own in state/user-records.ts and never touches this. */
const own: ListUi = newListUi();
/** The list UI state of the page being drawn: `tg` = the user an administrator is reading (null = the own records) */
const uiOf = (tg: number | null): ListUi => (tg == null ? own : UR.ui);
/** The user an administrator is reading, from a route (null on the own pages) */
const targetOf = (r: Route): number | null => (r.name === 'userRecords' || r.name === 'userRecord' ? r.user : null);
/** Loading the record list when it is not in the store yet */
const listLoading = new Set<number | 'own'>();
const listError = new Map<number | 'own', unknown>();
/** Exam detail being fetched / failed to fetch, by record id (a failure is forgotten when the route changes, so coming back retries) */
const pending = new Set<number>();
const failures = new Map<number, unknown>();
/** Bank filter of the wrong-answer review */
let wrongBank: number | 'all' = 'all';
/** After a delete (RC-11): the record whose date link takes the focus, null = the list heading; undefined = nothing to do */
let pendingFocus: number | null | undefined;

/** Drilled in from a list (users -> records, list -> record): the page heading takes the focus once the page is drawn */
let focusHeading = false;
/** Back from a record (its link) or from Wrong answers (the button that opened it): what takes the focus once the list is drawn */
let returnSel: string | null = null;

const isListRoute = (r: Route): boolean => r.name === 'records' || r.name === 'userRecords';
const isDetailRoute = (r: Route): boolean => r.name === 'record' || r.name === 'userRecord';
/** v3.3: Wrong answers is a drill-down of Study records too (owner decision 1): the list keeps its place behind it */
const isDrillRoute = (r: Route): boolean => isDetailRoute(r) || r.name === 'wrong';
const sameDetail = (a: Route, b: Route): boolean =>
  (a.name === 'record' && b.name === 'record' && a.id === b.id)
  || (a.name === 'userRecord' && b.name === 'userRecord' && a.id === b.id && a.user === b.user);

onRouteChange((from, to) => {
  failures.clear();
  listError.clear();
  // The administrator's view of a user: another user starts fresh, leaving the view forgets everything
  const toUser = targetOf(to);
  if (toUser != null) enterUserRecords(toUser);
  else if (targetOf(from) != null) clearUserRecords();
  // Focus (all modes, no history effect): drill-in -> heading, back to a list -> the record's link
  focusHeading = (from.name === 'users' && to.name === 'userRecords') || (isListRoute(from) && isDrillRoute(to));
  returnSel = !isListRoute(to) ? null
    : from.name === 'record' || from.name === 'userRecord' ? `a[data-rec="${from.id}"]`
      : from.name === 'wrong' ? '[data-wrong-open]' : null;
  if (isDetailRoute(to) && !sameDetail(from, to)) uiOf(targetOf(to)).detailFilter = null;
  // Back from an exam to the list: return to where the list was (same page: the page number is kept too). The hooks run
  // before render() and the scroll to the top, so scrollY is still the list's position here, and the animation frame
  // comes after both.
  if (isListRoute(from) && isDrillRoute(to)) {
    uiOf(targetOf(from)).listY = window.scrollY;
  } else if (isDrillRoute(from) && !isDrillRoute(to)) {
    // (the target state may just have been cleared: a fresh one is harmless here)
    const ui = uiOf(targetOf(from));
    const y = ui.listY;
    ui.listY = 0;
    if (isListRoute(to) && y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
  }
});

// Signed in again (the session had ended): try what failed while it was gone
onSignedIn(() => {
  failures.clear();
  listError.clear();
});

const isMode = (m: string): m is Mode => m === 'all' || m === 'weak' || m === 'retry';
const uniq = <T>(xs: readonly T[]): T[] => [...new Set(xs)];
const isQuestion = (q: Question | undefined): q is Question => !!q;

/** Active questions by id (S.bank only holds active questions) */
function activeById(): Map<string, Question> {
  return new Map((S.bank?.questions ?? []).map((q) => [q.id, q]));
}

/** A "back" link in the page head, named like the page it leads to (RC-10; a real link: it can also be opened in a new tab) */
/** `name`: the accessible name when the visible label is a short form (A-OWNER-87) */
function backButton(label: string, to: Route, name?: string): HTMLElement {
  return h('a', { class: 'btn quiet rec-back', href: routeHash(to), 'aria-label': name ?? null }, miniIcon('back', 'rec-back-ic'), label);
}

/** The list a detail page goes back to */
const listRoute = (tg: number | null): Route => (tg == null ? { name: 'records' } : { name: 'userRecords', user: tg });

// ---------------------------------------------------------------- list (#/records)

/**
 * v3.1: the <option>s of a bank filter. With categories they sit in <optgroup>s (category order, then "Uncategorised"; banks
 * that no longer exist are uncategorised); without categories the plain list in the given order.
 */
function bankOptions<B extends { id: number }>(banks: readonly B[], label: (b: B) => string): HTMLElement[] {
  const placed = banks.map((b) => {
    const cur = S.banks.find((x) => x.id === b.id);
    return { b, id: b.id, categoryId: cur?.categoryId ?? null, sort: cur?.sort ?? 0 };
  });
  const { hasCategories, groups } = groupBanks(placed, S.categories);
  const option = (b: B): HTMLElement => h('option', { value: String(b.id) }, label(b));
  if (!hasCategories) return banks.map(option);
  return groups.filter((g) => g.banks.length > 0).map((g) =>
    h('optgroup', { label: g.category?.name ?? t('banks.cat.none') }, g.banks.map((x) => option(x.b))));
}

/** Every bank that appears in the records (first occurrence = newest name); existing banks first, then deleted ones */
function banksInRecords(records: readonly RecordSummary[]): RecordBank[] {
  const seen = new Map<number, RecordBank>();
  for (const r of records) for (const b of r.banks) if (!seen.has(b.id)) seen.set(b.id, b);
  return [...seen.values()].sort((a, b) => Number(a.deleted) - Number(b.deleted) || a.id - b.id);
}

/** The page of a record: the own one, or (`tg`) the one of the user an administrator is reading */
const recordHref = (id: number, tg: number | null): string => routeHash(tg == null ? { name: 'record', id } : { name: 'userRecord', user: tg, id });

/** The overview follows every filter, the type included: its first number counts exams, practice sessions or both. v3.9: with the
 *  line of the latest results, on phones too (it took the place of small bars that only wide screens had) */
function summaryContent(rows: readonly RecordSummary[], total: number, filters: Readonly<RecordFilters>, tg: number | null): HTMLElement[] {
  const none = t('common.none');
  const kpi = (value: string, label: string): HTMLElement => h('div', { class: 'rec-kpi' }, h('b', { class: 'num' }, value), h('span', null, label));
  const avg = rows.length ? percentOf(rows.reduce((s, r) => s + r.percent, 0), rows.length * 100) : null;
  const best = rows.length ? Math.max(...rows.map((r) => r.percent)) : null;
  const scope = isFiltered(filters) ? tn('records.summary.scopeFiltered', rows.length) : tn('records.summary.scopeAll', total);
  const countLabel = filters.kind === 'exam' ? 'records.summary.exams' : filters.kind === 'practice' ? 'records.summary.practices' : 'records.summary.records';
  const chart = trendChart(rows, (r) => recordHref(r.id, tg));
  // The heading and the scope line are only hidden visually (RC-2): the panel stays named, the numbers speak for themselves
  return [
    h('h2', { id: 'rec-sum-h', class: 'sr-only' }, t('records.summary.heading')),
    h('p', { class: 'sr-only' }, scope),
    h('div', { class: 'rec-sum-grid' + (chart ? ' has-trend' : '') },
      h('div', { class: 'rec-kpis' },
        kpi(String(rows.length), t(countLabel)),
        kpi(avg == null ? none : `${avg}%`, t('records.summary.average')),
        kpi(best == null ? none : `${best}%`, t('records.summary.best'))),
      chart),
  ];
}

// ---------------------------------------------------------------- AI summary controls (v1.0, RC-3 / RC-4 / RC-5 / RC-8)

/** The text of a greyed control (its tip and the toast of a tap): `label` names the control */
function greyText(state: ControlState, label: string): string {
  const p = unavailableParts(state);
  if (!p) return '';
  return p.badgeReasonKey ? t('aiplus.tip.na', { label, reason: t(p.badgeReasonKey as MsgKey) }) : t(p.tipKey as MsgKey);
}

/**
 * The AI 总结 control of a record, the same one in the list (cell / card) and on the detail page: the sparkle icon button
 * with its text label; CSS hides the text where only the icon fits (phone cards, the detail row under PHONE). Usable: opens
 * the summary overlay. Greyed (SH-17): flat, the reason as tip and as the toast of a tap. null without the AI+ feature.
 */
function summaryControl(r: RecordSummary, state: ControlState): HTMLElement | null {
  if (!state.show) return null;
  const anchorKey = `rec-ai-${r.id}`;
  const btn = iconButton({
    icon: 'sparkle', label: t('aiplus.row.summaryLabel', { at: r.at }), tone: 'ai', focusKey: anchorKey,
    onClick: state.usable
      ? (e) => openAiSummary({ rec: { id: r.id, at: r.at, kind: kindOf(r) }, anchorKey, byKeyboard: e.detail === 0 })
      : undefined,
  });
  btn.classList.add('rec-lblbtn', 'rec-ai-btn');
  btn.append(h('span', { class: 'rec-lbl', 'aria-hidden': 'true' }, t('aiplus.summary')));
  if (!state.usable) {
    // v1.4 (owner): greyed exactly like a greyed AI 生成题 button, with the same 无法使用 tag when the AI+ feature itself is
    // unavailable (SH-17); the reason stays in the tip
    if (state.tag) btn.append(h('span', { class: 'rec-na', 'aria-hidden': 'true' }, t('aiplus.na')));
    return withReason(btn, greyText(state, t('aiplus.summary')));
  }
  btn.setAttribute('data-aip-opener', '');
  btn.setAttribute('aria-haspopup', 'dialog');
  return btn;
}

/** One note above the list when AI 总结 is greyed for everyone: the 无法使用 tag and the reason once (RC-5) */
function aiNote(state: ControlState): HTMLElement | null {
  const tag = naTag(state);
  if (!tag) return null;
  const p = unavailableParts(state);
  const text = p?.badgeReasonKey === 'ai.badge.suspended' ? t('aiplus.summaryPaused') : greyText(state, t('aiplus.summary'));
  return h('p', { class: 'aip-tablenote' }, tag, ' ', text);
}

/** The red trash button of a record (SH-16): icon only in the list; the detail page adds the text where there is room */
function deleteButton(r: RecordSummary, onClick: () => void, label = t('records.row.deleteLabel', { at: r.at })): HTMLButtonElement {
  const btn = iconButton({ icon: 'trash', label, tone: 'danger', onClick });
  btn.disabled = deleteBusy();
  return btn;
}

/**
 * One record: a table row, on narrow screens a card of two lines (v3.9): the bank with the accuracy, then the time and the figures
 * with the two icons. The day stands over the cards of a day; the table (wide screens) shows the date in the row instead.
 * `view` / `onDelete` null = the administrator's read-only view of another user (`tg`): no AI 总结, no delete, links go to the target routes
 */
function recordRow(r: RecordSummary, view: AiPlusView | null, onDelete: ((r: RecordSummary) => void) | null, tg: number | null): HTMLElement {
  const cell = (cls: string, ...kids: Array<Node | string | null>): HTMLElement => h('td', { role: 'cell', class: cls }, kids);
  // "All questions" goes without saying
  const mode = r.mode === 'all' ? '' : modeName(r.mode);
  const band = r.percent >= 80 ? ' hi' : r.percent < 60 ? ' lo' : '';
  // How many were answered is shown only when something was left out (RC-3)
  const answered = r.answered != null && r.answered < r.total ? tn('records.row.answered', r.answered) : '';
  // Nothing was answered wrong, or a record from before v0.5: there is nothing to summarise, so there is no button
  const ai = view?.show && !recordSummaryExtra(r) ? summaryControl(r, controlState(view, null, 'summary')) : null;
  const facts = [t('records.row.right', { good: r.correct, total: r.total }), t('records.row.time', { time: fmtTime(r.seconds) }), mode, answered];
  return h('tr', {
    role: 'row', class: 'rec-row',
    // The whole row opens the detail; the link in the time cell is the keyboard / screen-reader way in
    onclick: (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('a, button')) return;
      navigate(tg == null ? { name: 'record', id: r.id } : { name: 'userRecord', user: tg, id: r.id });
    },
  },
  cell('rec-time num',
    h('a', { href: recordHref(r.id, tg), 'data-rec': r.id }, h('span', { class: 'rec-d' }, r.at.slice(0, 11)), r.at.slice(11)),
    h('span', { class: 'rec-facts' }, facts.filter(Boolean).map((x) => h('span', null, x)))),
  // The kind tag leads the cell, so exams and practice tell apart in the list and in the phone cards alike
  cell('rec-banks',
    kindTag(kindOf(r)), h('span', { class: 'rec-bnames' }, recordBankNames(r.banks)),
    r.ended === 'timeUp' ? h('span', { class: 'tag kind-tag k rec-timeup' }, t('records.timeUpTag')) : null,
    mode ? h('span', { class: 'rec-mode' }, mode) : null),
  cell('num rec-st', `${r.correct} / ${r.total}`, answered ? h('span', { class: 'rec-mode' }, answered) : null),
  cell('num rec-st', fmtTime(r.seconds)),
  cell('num rec-pct' + band, `${r.percent}%`),
  view?.show ? cell('rec-ai', ai) : null,
  onDelete ? cell('rec-act', deleteButton(r, () => onDelete(r))) : null);
}

function recordTable(rows: readonly RecordSummary[], view: AiPlusView | null, onDelete: ((r: RecordSummary) => void) | null, tg: number | null): HTMLElement {
  const heads = [t('records.col.time'), t('records.col.banks'), t('records.col.score'), t('records.col.duration'), t('records.col.accuracy')];
  const th = (label: string, hidden = false): HTMLElement =>
    h('th', { role: 'columnheader', scope: 'col' }, hidden ? h('span', { class: 'sr-only' }, label) : label);
  const cols = heads.length + (view?.show ? 1 : 0) + (onDelete ? 1 : 0);
  return h('div', { class: 'rec-scroll' },
    h('table', { class: 'rec-table', role: 'table' },
      h('caption', { class: 'sr-only' }, t('records.table.caption')),
      h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, heads.map((x) => th(x)),
        view?.show ? th(t('aiplus.summary'), true) : null, onDelete ? th(t('records.col.actions'), true) : null)),
      groupByDay(rows).map((g) => h('tbody', { role: 'rowgroup' },
        h('tr', { role: 'row', class: 'rec-dayrow' }, h('th', { role: 'rowheader', scope: 'rowgroup', colspan: cols }, dayText(g.day))),
        g.rows.map((r) => recordRow(r, view, onDelete, tg))))));
}

/** A labelled filter control (explicit for/id, so the accessible name is just the label) */
function field(id: string, label: string, control: HTMLElement): HTMLElement {
  control.id = id;
  return h('div', { class: 'fld rec-field' }, h('label', { class: 'fld-l', for: id }, label), control);
}

/** A date filter. A date typed only in part has no value yet, so that field itself moves on to the redrawn page. */
function dateInput(id: string, value: string): HTMLInputElement {
  const cur = document.getElementById(id);
  if (cur instanceof HTMLInputElement && cur.validity.badInput) return cur;
  return h('input', { type: 'date', value });
}

function clearFilters(ui: ListUi): void {
  Object.assign(ui.filters, NO_FILTERS);
  ui.page = 1;
  // (a half typed date goes too, else its field would move on, see dateInput)
  document.querySelectorAll<HTMLInputElement>('.rec-field input').forEach((i) => { i.value = ''; });
  render();
  // The pressed button is gone with the filters
  document.getElementById('rec-ftoggle')?.focus({ preventScroll: true });
}

/** The record list is not in the store (should not happen after boot): load it, with an error state and retry */
function listPlaceholder(tg: number | null): HTMLElement {
  const key = tg ?? 'own';
  if (listError.has(key)) {
    const e = listError.get(key);
    return h('div', { class: 'err', role: 'alert' },
      h('p', null, t('records.loadFailed')),
      h('p', null, errorText(e)),
      h('div', { class: 'acts' },
        h('button', { class: 'btn', type: 'button', onclick: () => { listError.delete(key); render(); } }, t('common.retry')),
        tg == null ? null : backButton(t('records.target.back'), { name: 'users' })));
  }
  if (!listLoading.has(key)) {
    listLoading.add(key);
    (tg == null ? refreshRecords() : loadUserRecords(tg).then(() => undefined)).then(() => {
      listLoading.delete(key);
      render();
    }, (e: unknown) => {
      listLoading.delete(key);
      listError.set(key, e);
      render();
    });
  }
  return h('p', { class: 'dim', role: 'status' }, t('records.loading'));
}

/** After a delete the list is drawn again: put the focus where RC-11 says (the next card's date link, else the heading) */
function restoreFocusAfterDelete(page: HTMLElement): void {
  const target = pendingFocus;
  pendingFocus = undefined;
  if (target === undefined) return;
  requestAnimationFrame(() => {
    const el = target === null
      ? page.querySelector<HTMLElement>('#rec-list-h, .rec-empty h2')
      : page.querySelector<HTMLElement>(`a[data-rec="${target}"]`);
    el?.focus();
  });
}

/** The name an administrator sees for the user being read: the display name, else the login */
const nameOf = (u: UserRef): string => u.displayName || u.username;
/** The target's name for a read-only page: from the loaded record / list (null until one of them has arrived) */
const targetName = (tg: number | null, d?: UserRecordDetail): string | null => {
  if (tg == null) return null;
  const u = d?.user ?? (UR.uid === tg ? UR.list?.user : undefined);
  return u ? nameOf(u) : null;
};
/** The label of the back link to the list: the target's list title for an administrator, else "Study records" */
const listBackLabel = (name: string | null): string => (name ? t('records.target.title', { name }) : t('records.title'));

/** "View only" under the page head of the administrator's view */
const targetNote = (): HTMLElement => h('p', { class: 'dim rec-target-note' }, t('records.target.note'));

/** The page head of the list: own (with the wrong-answer review) or the read-only view of user `tg` */
function listHead(tg: number | null): HTMLElement {
  if (tg == null) {
    return pageHead(t('records.title'),
      h('button', { class: 'btn', type: 'button', 'data-wrong-open': '', onclick: () => navigate({ name: 'wrong' }) }, t('records.reviewWrong')));
  }
  const who = UR.uid === tg ? UR.list?.user : undefined;
  return pageHead(who ? t('records.target.title', { name: nameOf(who) }) : t('records.title'), backButton(t('records.target.back'), { name: 'users' }));
}

/** `tg`: the user an administrator is reading (read only: no delete, no AI, no study buttons); null = the own records */
function renderList(tg: number | null): HTMLElement {
  const ui = uiOf(tg);
  const filters = ui.filters;
  const ro = tg != null;
  const all = ro ? (UR.uid === tg ? UR.list?.records : undefined) : S.records;
  const retentionDays = ro ? (UR.list?.retention ?? 0) : S.recordsRetention;
  const page = h('div', { class: 'page page-records' }, listHead(tg), ro ? targetNote() : null);
  const retention = h('p', { class: 'rec-retention dim' }, t('records.retention', { n: retentionDays }));

  if (!all) {
    page.append(listPlaceholder(tg));
    return page;
  }
  if (!all.length) {
    page.append(
      h('section', { class: 'panel rec-empty' },
        emptyArt('records'),
        h('h2', { tabindex: '-1' }, t(ro ? 'records.target.empty' : 'records.empty.title')),
        ro ? null : h('p', { class: 'empty' }, t('records.empty.body')),
        ro ? null : h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'button', onclick: () => navigate({ name: 'study' }) }, t('records.empty.start')))),
      retention);
    restoreFocusAfterDelete(page);
    return page;
  }

  const banks = banksInRecords(all);
  if (filters.bank !== 'all' && !banks.some((b) => String(b.id) === filters.bank)) filters.bank = 'all';

  // Filter controls: changing one updates the summary and the list in place (no full re-render, focus stays put)
  const bankSel = h('select', { class: 'rec-bank-sel' },
    h('option', { value: 'all' }, t('records.filter.allBanks')),
    bankOptions(banks, (b) => (b.deleted ? t('common.deletedBank', { name: b.name }) : b.name)));
  bankSel.value = filters.bank;
  const kindSel = h('select', null,
    h('option', { value: 'all' }, t('records.filter.allKinds')),
    h('option', { value: 'exam' }, t('records.filter.exams')),
    h('option', { value: 'practice' }, t('records.filter.practice')));
  kindSel.value = filters.kind;
  const fromIn = dateInput('rec-f-from', filters.from);
  const toIn = dateInput('rec-f-to', filters.to);
  const scoreSel = h('select', null,
    h('option', { value: 'any' }, t('records.filter.anyScore')),
    h('option', { value: 'low' }, t('records.filter.low')),
    h('option', { value: 'mid' }, t('records.filter.mid')),
    h('option', { value: 'high' }, t('records.filter.high')));
  scoreSel.value = filters.score;

  const summary = h('section', { class: 'panel rec-sum', 'aria-labelledby': 'rec-sum-h' });
  const count = h('p', { class: 'rec-count', role: 'status' });
  const badRange = h('p', { class: 'rec-warn' }, t('records.filter.badRange'));
  const resetBtn = h('button', { class: 'btn quiet rec-reset', type: 'button', id: 'rec-reset', onclick: () => clearFilters(ui) },
    miniIcon('x', 'rec-ri'), t('records.filter.reset'));
  // v3.9: one button beside the list's heading, at every width; the fields open under it, and the count is only said when some are hidden
  const toggleText = h('span', { class: 'rec-ftxt' });
  const toggle = h('button', {
    class: 'btn rec-ftoggle', type: 'button', id: 'rec-ftoggle', 'aria-expanded': String(ui.filtersOpen), 'aria-controls': 'rec-filters',
    onclick: () => {
      ui.filtersOpen = !ui.filtersOpen;
      fields.hidden = !ui.filtersOpen;
      toggle.setAttribute('aria-expanded', String(ui.filtersOpen));
    },
  }, miniIcon('filter', 'rec-fi'), toggleText, miniIcon('chevDown', 'rec-fchev'));
  const listBox = h('div', { class: 'rec-list' });
  // Which rows are on screen, read out for screen readers (v2.7)
  const range = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const deleteAllBtn = ro ? null : h('button', { class: 'btn danger', id: DELETE_ALL_ID, type: 'button', disabled: deleteBusy(), onclick: () => void removeAll() }, t('records.deleteAll'));
  const view = ro ? null : aiPlusNow();
  /** The rows of the current page, in order (the neighbour of a deleted record is looked up here) */
  let shownIds: number[] = [];

  const onDelete = ro ? null : (r: RecordSummary): void => {
    const next = focusAfterDelete(shownIds, r.id);
    void removeOne(r, () => {
      if (S.route.name === 'records') pendingFocus = next;
    });
  };

  const update = (): void => {
    const rows = all.filter((r) => matchesRecord(r, filters));
    // Numbered pages (v2.7): 10 on a phone, 20 elsewhere; a page past the end (after a delete) falls back to the last one
    const pg = pageRecords(rows, ui.page, recordsPageSize(matches(PHONE_MQ)));
    ui.page = pg.page;
    shownIds = pg.items.map((r) => r.id);
    const n = filterCount(filters);
    summary.replaceChildren(...summaryContent(rows, all.length, filters, tg));
    count.textContent = tn('records.count', all.length, { shown: rows.length });
    range.textContent = rows.length ? t('records.range', { from: pg.from, to: pg.to, total: pg.total }) : '';
    toggleText.textContent = n ? `${t('records.filter.heading')} (${n})` : t('records.filter.heading');
    badRange.hidden = !(filters.from && filters.to && filters.from > filters.to);
    state.hidden = !isFiltered(filters);
    // "Delete all" would also delete what the filters hide: it is offered only on the full list (RC-11)
    if (deleteAllBtn) deleteAllBtn.hidden = isFiltered(filters);
    if (!rows.length) {
      listBox.replaceChildren(h('div', { class: 'rec-nomatch' },
        h('p', { class: 'empty' }, t('records.noMatch')),
        h('button', { class: 'btn', type: 'button', onclick: () => clearFilters(ui) }, t('records.filter.reset'))));
      return;
    }
    listBox.replaceChildren(recordTable(pg.items, view, onDelete, tg), pager({
      id: 'rec', page: pg.page, pages: pg.pages, scrollTarget: listBox, preventScroll: true,
      onGo: (p) => {
        ui.page = p;
        update();
      },
    }));
  };
  const refilter = (): void => {
    ui.page = 1;
    update();
  };
  bankSel.addEventListener('change', () => {
    filters.bank = bankSel.value;
    refilter();
  });
  kindSel.addEventListener('change', () => {
    filters.kind = isKindFilter(kindSel.value) ? kindSel.value : 'all';
    refilter();
  });
  fromIn.onchange = () => {
    filters.from = fromIn.value;
    refilter();
  };
  toIn.onchange = () => {
    filters.to = toIn.value;
    refilter();
  };
  scoreSel.addEventListener('change', () => {
    const v = scoreSel.value;
    filters.score = v === 'low' || v === 'mid' || v === 'high' ? v : 'any';
    refilter();
  });

  // Type and bank first, so that From and To share a row in the two-column phone layout (accuracy comes last)
  const fields = h('div', { class: 'rec-filters', id: 'rec-filters', role: 'group', 'aria-label': t('records.filter.heading'), hidden: !ui.filtersOpen },
    field('rec-f-kind', t('records.filter.kind'), kindSel),
    field('rec-f-bank', t('records.filter.bank'), bankSel),
    field('rec-f-from', t('records.filter.from'), fromIn),
    field('rec-f-to', t('records.filter.to'), toIn),
    field('rec-f-score', t('records.filter.score'), scoreSel));
  const state = h('div', { class: 'rec-bar' }, count, resetBtn);

  const listPanel = h('section', { class: 'panel rec-listpanel', 'aria-labelledby': 'rec-list-h' },
    h('div', { class: 'rec-listhead' }, h('h2', { id: 'rec-list-h', tabindex: '-1' }, t('records.list.heading')), toggle),
    fields, badRange, state,
    // When AI 总结 is greyed for everyone, one note says why (instead of a tag on every row)
    view?.show ? aiNote(controlState(view, null, 'summary')) : null,
    range,
    listBox);

  update();
  // "Delete all" is rarely needed: at the end of the page, away from the study actions in the page head
  page.append(summary, listPanel, h('div', { class: 'rec-foot' }, retention, deleteAllBtn));
  restoreFocusAfterDelete(page);
  return page;
}

// ---------------------------------------------------------------- detail (#/records/<id>)

function fetchDetail(id: number, tg: number | null): void {
  pending.add(id);
  (tg == null ? loadRecord(id) : loadUserRecord(tg, id)).then(() => {
    failures.delete(id);
  }, (e: unknown) => {
    failures.set(id, e);
  }).finally(() => {
    pending.delete(id);
    const r = S.route;
    if ((r.name === 'record' || r.name === 'userRecord') && r.id === id) render();
  });
}

function detailError(id: number, e: unknown, tg: number | null): HTMLElement {
  const notFound = e instanceof ApiError && (e.status === 404 || e.status === 400);
  return h('div', { class: 'page page-records' },
    pageHead(notFound ? t('records.detail.notFound') : t('records.detail.loadFailed')),
    h('div', { class: 'err', role: 'alert' },
      h('p', null, errorText(e)),
      h('div', { class: 'acts rec-err-acts' },
        notFound ? null : h('button', {
          class: 'btn primary', type: 'button',
          onclick: () => {
            failures.delete(id);
            render();
          },
        }, t('common.retry')),
        backButton(listBackLabel(targetName(tg)), listRoute(tg)))));
}

/** A question that no longer exists (deleted with its bank): a small card that still says whether it was right */
function goneCard(it: RecordItem & { unchecked?: true }, no: number): HTMLElement {
  const unanswered = !it.answer || it.answer.every((x) => x == null);
  const status = it.correct
    ? h('span', { class: 'badge ok' }, t('result.q.correct'))
    : it.unanswered
      ? h('span', { class: it.unchecked ? 'badge unchecked' : 'badge open' }, t(it.unchecked ? 'result.q.unchecked' : 'result.q.notCompleted'))
      : h('span', { class: 'badge ng' }, unanswered ? t('result.q.unanswered') : t('result.q.wrong'));
  return h('article', { class: 'rv rv-gone' + (it.correct ? ' good' : ''), tabindex: '-1', 'aria-label': t('result.q.no', { n: no }) },
    h('div', { class: 'paper' },
      h('div', { class: 'phead' }, h('b', { class: 'num' }, t('result.q.no', { n: no })), status),
      h('p', { class: 'dim' }, t('records.detail.gone'))));
}

function detailView(d: RecordDetail, tg: number | null): HTMLElement {
  const ro = tg != null;
  const ui = uiOf(tg);
  const rec = d.record;
  const who = ro ? targetName(tg, d as UserRecordDetail) : null;
  const active = activeById();
  const kind = kindOf(rec);
  // v1.1 (TL-7): a record saved by v1.1 flags its not-completed items; older exams have none. v3.9: a practice question whose answer
  // was never checked is not a wrong one either (it was saved without an answer)
  const items = d.items
    .map((it): RecordItem & { unchecked?: true } => (kind === 'practice' && !it.correct && isEmptyAnswer(it.answer) ? { ...it, unanswered: true, unchecked: true } : it))
    .sort((a, b) => a.seq - b.seq);
  const wrongItems = items.filter((it) => !it.correct && !it.unanswered);
  const counts = resultCounts(items);
  const wrongIds = uniq(wrongItems.map((it) => it.questionId));
  const allIds = uniq(items.map((it) => it.questionId));
  const retryQs = wrongIds.map((id) => active.get(id)).filter(isQuestion);
  // v3.9: nothing wrong, but some never finished: those are the next step, as on the result page
  const openQs = wrongIds.length ? [] : uniq(items.filter((it) => !it.correct).map((it) => it.questionId)).map((id) => active.get(id)).filter(isQuestion);
  const retakeQs = allIds.map((id) => active.get(id)).filter(isQuestion);
  const mode: Mode = isMode(rec.mode) ? rec.mode : 'all';
  const hasDetail = rec.detail && items.length > 0;

  const pair = (label: string, value: string, cls?: string): HTMLElement[] => [h('dt', null, label), h('dd', cls ? { class: cls } : null, value)];
  const meta = h('dl', { class: 'rec-meta props' },
    pair(t('records.detail.time'), rec.at),
    [h('dt', null, t('records.detail.kind')), h('dd', null, kindTag(kind))],
    pair(t('records.detail.banks'), recordBankNames(rec.banks), 'rec-bnames'),
    rec.sheets.length ? pair(t('records.detail.sheets'), rec.sheets.join(t('common.listSep')), 'rec-bnames') : null,
    modeName(rec.mode) ? pair(t('records.detail.mode'), modeName(rec.mode)) : null,
    pair(t('records.detail.duration'), rec.limit != null ? `${fmtTime(rec.seconds)} · ${t('result.limitMeta', { min: Math.round(rec.limit / 60) })}` : fmtTime(rec.seconds)),
    pair(t('records.detail.answered'), t('records.detail.answeredValue', { answered: rec.answered ?? t('common.none'), total: rec.total })));

  const hints: string[] = [];
  let retryBtn: HTMLElement | null = null;
  let retakeBtn: HTMLElement | null = null;
  /** "Redo 3 mistakes", as on the result page (built twice: in the score block and after the review list; the same kind as the record) */
  const retryButton = (): HTMLElement => h('button', {
    class: 'btn primary', type: 'button', disabled: !retryQs.length,
    onclick: () => void startExam(shuffle(retryQs), 'retry', kind, { choice: choiceOfRecord(rec) }),
  }, tn('result.retryWrong', retryQs.length || wrongIds.length));
  /** An icon button that also shows its text where there is room (the text goes under PHONE, RC-8) */
  const labelled = (btn: HTMLButtonElement, text: string): HTMLButtonElement => {
    btn.classList.add('rec-lblbtn');
    btn.append(h('span', { class: 'rec-lbl', 'aria-hidden': 'true' }, text));
    return btn;
  };
  // The administrator's read-only view has no retry / retake / delete / AI 总结: those would act on the administrator's own session
  if (hasDetail && !ro) {
    if (wrongIds.length) {
      retryBtn = retryButton();
      if (!retryQs.length) hints.push(t('records.detail.retryNone'));
      else if (retryQs.length < wrongIds.length) hints.push(tn('records.detail.retrySkip', wrongIds.length - retryQs.length));
    } else if (openQs.length) {
      retryBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => void startExam(openQs, 'retry', kind, { choice: choiceOfRecord(rec) }) }, tn('result.doOpen', openQs.length));
    }
    const retakeText = t(kind === 'practice' ? 'records.detail.retakePractice' : 'records.detail.retake');
    retakeBtn = labelled(iconButton({
      icon: 'retake', label: retakeText, onClick: () => void startExam(shuffle(retakeQs), mode, kind, { limit: rec.limit ?? null, choice: choiceOfRecord(rec) }),
    }), retakeText);
    (retakeBtn as HTMLButtonElement).disabled = !retakeQs.length;
    if (!retakeQs.length) hints.push(t('records.detail.retakeNone'));
    else if (retakeQs.length < allIds.length) hints.push(tn('records.detail.retakeSkip', allIds.length - retakeQs.length));
  }
  // AI 总结: the same control as in the list (AI+ users only), and like there none (v3.9: not a grey one) where no answer was wrong
  const aiBtn = ro || recordSummaryExtra(rec) ? null : summaryControl(rec, controlState(aiPlusNow(), null, 'summary'));
  // The red trash button, set apart from the study actions (the dialog still asks before anything is deleted)
  const delBtn = ro ? null : labelled(
    deleteButton(rec, () => void removeOne(rec, () => leaveRecord(rec.id)), t('records.detail.delete')),
    t('records.detail.delete'));
  delBtn?.classList.add('rec-del');

  const info: ScoreInfo = {
    key: `record:${rec.id}`, pct: rec.percent, good: rec.correct, wrong: rec.total - rec.correct - counts.open,
    label: t('records.detail.scoreLabel', { pct: rec.percent }),
  };
  const page = h('div', { class: 'page page-records page-record' },
    pageHead(
      who
        ? t(kind === 'practice' ? 'records.target.detailTitlePractice' : 'records.target.detailTitle', { name: who })
        : t(kind === 'practice' ? 'records.detail.titlePractice' : 'records.detail.title'),
      backButton(listBackLabel(who), listRoute(tg))),
    ro ? targetNote() : null,
    h('section', { class: 'score rec-score' },
      art().score?.(info) ?? h('div', { class: 'big num', role: 'img', 'aria-label': info.label }, String(rec.percent), h('small', null, '%')),
      h('div', { class: 'says' },
        h('p', null, counts.open > 0
          ? t(kind === 'practice' ? 'result.summaryUnchecked' : 'result.summaryOpen', { good: rec.correct, wrong: rec.total - rec.correct - counts.open, open: counts.open })
          // (a record from before v0.5 does not know which of the others were wrong)
          : !hasDetail ? t('records.detail.summary', { correct: rec.correct, total: rec.total })
            : counts.wrong === 0 ? tn('result.allCorrect', rec.total) : t('result.summary', { good: rec.correct, wrong: rec.total - rec.correct })),
        counts.open > 0 && (kind === 'practice' || rec.ended === 'submit')
          ? h('p', { class: 'dim rec-opennote' }, t(kind === 'practice' ? 'result.uncheckedNote' : 'result.openNote')) : null,
        meta,
        ro ? null : h('div', { class: 'acts rec-acts' }, retryBtn, retakeBtn, aiBtn, delBtn),
        hints.length ? h('div', { class: 'rec-hints' }, hints.map((x) => h('p', null, x))) : null)));

  if (!hasDetail) {
    page.append(h('p', { class: 'rec-note' }, t('records.detail.noDetail')));
    return page;
  }

  const rows: ReviewRow[] = items.map((it, i) => ({
    correct: it.correct,
    unanswered: it.unanswered,
    unchecked: it.unchecked,
    render: () => (it.question
      ? reviewItem({ q: it.question, ans: it.answer, correct: it.correct, unanswered: it.unanswered, unchecked: it.unchecked }, {
        no: i + 1,
        retired: !it.question.active,
        // v0.9: AI analysis of this record's questions (the controls build themselves only for users with the AI+ feature)
        ...(ro ? { stats: null, ...(who ? { who } : {}) } : { ai: { page: 'detail' as const, mode: kind, key: rec.sessionKey ?? null, startedAt: rec.startedAt ?? null, recordId: rec.id } }),
      })
      : goneCard(it, i + 1)),
  }));
  // The default filter: wrong answers first, else the not-completed ones, else all (TL-7; v3.9: of every record, as on the result page)
  const dflt: ReviewFilter = defaultFilter(counts);
  const parts = reviewParts(ro ? `record:${tg}:${rec.id}` : `record:${rec.id}`, rows, { get: () => ui.detailFilter ?? dflt, set: (f) => { ui.detailFilter = f; } });
  page.append(...parts.els);
  // After reading through the answers, practise the wrong ones without scrolling back up
  if (!ro && wrongIds.length && retryQs.length) page.append(h('div', { class: 'acts wr-foot' }, retryButton()));
  const jump = jumpButton(rows, parts);
  if (jump) page.append(jump);
  return page;
}

function renderDetail(id: number, tg: number | null): HTMLElement {
  const d = tg == null ? S.recordCache.get(id) : cachedUserRecord(tg, id);
  if (d) return detailView(d, tg);
  if (failures.has(id)) return detailError(id, failures.get(id), tg);
  if (!pending.has(id)) fetchDetail(id, tg);
  return h('div', { class: 'page page-records' },
    pageHead(t('records.detail.title'), backButton(listBackLabel(targetName(tg)), listRoute(tg))),
    tg == null ? null : targetNote(),
    h('p', { class: 'dim', role: 'status' }, t('records.detail.loading')));
}

// ---------------------------------------------------------------- wrong-answer review (#/records/wrong)

function renderWrong(): HTMLElement {
  const ms = masterStreakOf(S.progress);
  const stat = (q: Question): QuestionStat | undefined => S.progress?.questions?.[q.id];
  // v3.9: what was missed most often stands first
  const all = byMisses((S.bank?.questions ?? []).filter((q) => inNotebook(stat(q), ms)), S.progress);
  const bankIds = bankIdsOf(all);
  if (wrongBank !== 'all' && !bankIds.includes(wrongBank)) wrongBank = 'all';
  const current = (): Question[] => (wrongBank === 'all' ? all : all.filter((q) => q.bank === wrongBank));

  const page = h('div', { class: 'page page-records page-wrong' },
    pageHead(t('records.wrong.title'), backButton(t('records.wrong.back'), { name: 'records' }, t('records.title'))));

  if (!all.length) {
    page.append(h('section', { class: 'panel rec-empty' },
      emptyArt('wrong'),
      h('h2', null, t('records.wrong.empty.title')),
      h('p', { class: 'empty' }, t('records.wrong.empty.body')),
      h('p', { class: 'dim' }, tn('records.wrong.intro', ms)),
      h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'button', onclick: () => navigate({ name: 'study' }) }, t('records.empty.start')))));
    return page;
  }

  /** Starts a practice (immediate feedback, v0.7), not an exam, of the notebook questions in the current bank filter */
  const start = (id: string, primary: boolean, text: string, pick: () => Question[]): HTMLElement => h('button', {
    class: 'btn' + (primary ? ' primary' : ''), type: 'button', id,
    onclick: () => {
      const qs = pick();
      const choice = wholeNotebook(wrongBank === 'all' ? S.banks : S.banks.filter((b) => b.id === wrongBank), primary ? WEAK_ROUND : qs.length);
      void startExam(qs, 'weak', 'practice', { choice });
    },
  }, text);
  const count = h('p', { class: 'sr-only', role: 'status' });
  // It stays at the top of the screen while the list is read, so it stands only here and not again after the list
  const acts = h('div', { class: 'nb-acts' });
  const meter = h('div', { class: 'nb-meterbox' });
  const list = notebookList(ms);
  const update = (): void => {
    const qs = current();
    const n = qs.length;
    count.textContent = tn('records.wrong.count', n);
    // A short round first: all of them at once is rarely finished
    acts.replaceChildren(...(n > WEAK_ROUND ? [
      start('nb-some', true, t('records.wrong.some', { n: WEAK_ROUND }), () => pickWeak(qs, S.progress)),
      start('nb-all', false, t('records.wrong.all', { n }), () => shuffle(qs)),
    ] : [start('nb-some', true, tn('records.wrong.these', n), () => shuffle(qs))]));
    const near = qs.filter((q) => leftOf(stat(q), ms) === 1).length;
    meter.replaceChildren(notebookMeter(near, n - near, ms));
    list.show(qs);
  };

  let bankFilter: HTMLElement | null = null;
  if (bankIds.length > 1) {
    const sel = h('select', { class: 'rec-bank-sel', id: 'wr-f-bank', 'aria-label': t('records.filter.bank') },
      h('option', { value: 'all' }, t('records.wrong.bankOption', { name: t('records.wrong.allBanks'), n: all.length })),
      bankOptions(bankIds.map((id) => ({ id })), ({ id }) => t('records.wrong.bankOption', { name: bankName(id), n: all.filter((q) => q.bank === id).length })));
    sel.value = String(wrongBank);
    sel.addEventListener('change', () => {
      wrongBank = sel.value === 'all' ? 'all' : Number(sel.value);
      update();
    });
    bankFilter = h('div', { class: 'rec-field' }, sel);
  }

  update();
  page.append(
    acts, meter,
    h('div', { class: 'nb-tools' }, bankFilter, notebookSwitch(all, () => list.show(current()))),
    count,
    h('h2', { class: 'sr-only' }, t('records.wrong.count', { n: all.length })),
    list.el);
  return page;
}

// ---------------------------------------------------------------- entry

export function renderRecords(route: Route): HTMLElement {
  const page = drawRecords(route);
  applyRouteFocus(page);
  return page;
}

/**
 * The focus after a route change (kept until the page is really drawn, i.e. no loading line): the heading after a
 * drill-in, the record's link after coming back (the heading when that record is not on the shown list page). A delete's
 * own focus (RC-11) goes first.
 */
function applyRouteFocus(page: HTMLElement): void {
  if (!focusHeading && returnSel == null) return;
  if (pendingFocus !== undefined || page.querySelector('p.dim[role="status"]')) return;
  const sel = returnSel;
  focusHeading = false;
  returnSel = null;
  requestAnimationFrame(() => {
    // a redraw before this frame replaced the page: the focus target is looked up on the new one
    const cur = page.isConnected ? page : document.querySelector<HTMLElement>('#main .page-records');
    if (!cur) return;
    const link = sel == null ? null : cur.querySelector<HTMLElement>(sel);
    const el = link ?? cur.querySelector<HTMLElement>('.page-head h1');
    if (!el) return;
    if (!link) el.tabIndex = -1;
    el.focus({ preventScroll: true });
  });
}

function drawRecords(route: Route): HTMLElement {
  // The administrator's read-only view of a user (v2.7): its own state, never S.records / S.recordCache
  if (route.name === 'userRecord') {
    enterUserRecords(route.user);
    return renderDetail(route.id, route.user);
  }
  if (route.name === 'userRecords') {
    enterUserRecords(route.user);
    return renderList(route.user);
  }
  if (route.name === 'record') return renderDetail(route.id, null);
  if (route.name === 'wrong') return renderWrong();
  return renderList(null);
}
