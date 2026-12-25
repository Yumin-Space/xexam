// System log page (#/logs, v0.7, administrators only; main.ts shows the "Not allowed" page to everyone else). It shows the
// recent log lines the backend keeps in memory (GET /api/logs, at most 2000, gone after a restart) in a monospace list:
//   · it reads new lines every 2 seconds while it is open and the browser tab is visible, one request at a time (the poll
//     loop of domain/logs.ts: the next request only after the previous answer; longer waits after failed reads), and stops
//     when the page is left or the tab hidden; Pause / Resume stop and restart it;
//   · new lines are appended at the bottom; the list follows them while it is scrolled to the end, and stays where it is
//     when the administrator scrolled up (a "Jump to latest" button then brings it back);
//   · a level filter (All / Warnings / Errors) and a text search change only what is shown;
//   · a gap (lines dropped while the page was paused or hidden for long) is marked in the list.
// v1.0 (phones first, LG-1…5): on a phone the lines have no box of their own, they use the page scroll (a swipe on them moves the
// page), the toolbar is sticky under the top bar and a floating "Jump to latest" button appears when the end is out of view;
// the toolbar is one row (level segments with icons and counts, a search icon that expands into the field, the live dot and the
// Pause / Resume icon); the lead and the note on what is kept are an (i) tip; an entry reads as a level dot + icon, a
// small line with the time and the last segment of its target, and the message; a tap opens the full time, target and message, and a
// date divider row marks a new day. Wider screens keep the framed box and the one-line entries.
// At most LOG_WINDOW matching lines are drawn (the newest); "Show earlier lines" above them adds as many again. For a reader
// who scrolled up, new lines are added and nothing above is taken away until they are back at the end. The counts and the search always
// use every line the page keeps.
// The page draws its list itself: a poll never redraws the whole page (the search field keeps its focus and text), and a
// redraw of the page (another state change) keeps the lines, the filters and the scroll position.
import '../styles/logs.css';
import { ApiError } from '../api/client.ts';
import { fetchLogs } from '../api/logs.ts';
import { activityLog, resetActivityLog, type ActivityView } from '../components/activity-log.ts';
import { iconButton } from '../components/icon-button.ts';
import { miniIcon, type MiniIcon } from '../components/mini-icons.ts';
import { pageHead } from '../components/common.ts';
import { infoTip } from '../components/tooltip.ts';
import {
  EMPTY_LOG, LEVEL_FILTERS, LOG_CAP, LOG_WINDOW, LOG_TABS, atBottom, createPoller, dateOf, endVisible, hashOfLogTab, lastSegment, levelCounts,
  levelOf, linePasses, logTabOfHash, logWindow, mergeChunk, phoneMessage, type Level, type LevelFilter, type LogLine, type LogState, type LogTab,
} from '../domain/logs.ts';
import { errorText } from '../i18n/errors.ts';
import { localeTag, t, tn, type MsgKey } from '../i18n/index.ts';
import { goHash, noteUrl } from '../state/app-back.ts';
import { onRouteChange, onSignedIn, render } from '../state/actions.ts';
import { S, isAdmin } from '../state/store.ts';
import { h, keepInView, scrollToY } from '../utils/dom.ts';
import { PHONE_MQ, matches } from '../utils/media.ts';
import { afterHold } from '../utils/pointer-hold.ts';

const FILTER_LABEL: Record<LevelFilter, MsgKey> = { all: 'logs.filter.all', warn: 'logs.filter.warn', error: 'logs.filter.error' };
const FILTER_ICON: Record<LevelFilter, MiniIcon> = { all: 'list', warn: 'warn', error: 'xCircle' };
/** The icon of an entry's level on phones (debug and trace have the dot only) */
const LEVEL_ICON: Record<Level, MiniIcon | null> = { error: 'xCircle', warn: 'warn', info: 'info', debug: null, trace: null };

// ---------------------------------------------------------------- page-local state (kept while the app runs)

let log: LogState = EMPTY_LOG;
let level: LevelFilter = 'all';
let query = '';
/** The search field is open (it opens with the search icon; a kept query keeps it open) */
let searchOpen = false;
/** The first answer has arrived */
let loaded = false;
/** Why the last read failed (cleared by the next good one) */
let readError: unknown = null;
/** The list follows new lines (it is scrolled to the end) */
let stick = true;
/** The scroll position of the box while not at the bottom (restored after a redraw of the page; the box is not used on phones) */
let savedTop = 0;
/** How many matching lines are drawn at most */
let shownMax = LOG_WINDOW;
/** The first drawn line: while the reader is scrolled up, a redraw starts at this one again (more than `shownMax` lines may be drawn) */
let firstSeq = Infinity;
/** The newest lines again (another filter or search, the page left) */
function newWindow(): void {
  shownMax = LOG_WINDOW;
  firstSeq = Infinity;
}
/** The pause between the last key in the search field and the new list */
const SEARCH_WAIT_MS = 150;
let searchTimer: number | undefined;
/** The page is drawn for a phone (LG-1: no inner box, the page scrolls) */
let phone = false;

/** The elements of the drawn page that a poll updates */
interface View {
  box: HTMLElement;
  list: HTMLOListElement;
  empty: HTMLElement;
  /** "Show earlier lines" above the list, while matching lines are left out */
  earlier: HTMLButtonElement;
  count: HTMLElement;
  jump: HTMLButtonElement;
  status: HTMLElement;
  statusText: HTMLElement;
  /** Where the Pause / Resume button sits (rebuilt only when its state changes) */
  runSlot: HTMLElement;
  pausedShown: boolean | null;
  /** The level segments: the button and its count */
  segs: Array<{ btn: HTMLButtonElement; n: HTMLElement; f: LevelFilter }>;
  err: HTMLElement;
  /** A gap was seen after the last drawn line, but no line was shown after it yet */
  gapPending: boolean;
  /** Phones: the date of the last drawn line (a divider row comes when it changes) */
  lastDate: string;
}
let view: View | null = null;

const onPage = (): boolean => S.route.name === 'logs' && !S.authView && S.phase === 'ready' && isAdmin();

const poller = createPoller({
  fetch: poll,
  visible: () => document.visibilityState !== 'hidden',
  setTimer: (fn, ms) => window.setTimeout(fn, ms),
  clearTimer: (id) => window.clearTimeout(id as number),
});

let installed = false;
function installOnce(): void {
  if (installed) return;
  installed = true;
  document.addEventListener('visibilitychange', () => poller.visibilityChanged());
  // Phones: the lines use the page scroll, so the page's scroll says whether the reader is at the end
  window.addEventListener('scroll', () => {
    if (!view || !phone || !onPage()) return;
    const was = stick;
    stick = atEnd();
    if (was !== stick) view.jump.hidden = stick;
  }, { passive: true });
  // A phone turned sideways or a window resized across the phone breakpoint: draw the page in the other form
  if (typeof window.matchMedia === 'function') {
    window.matchMedia(PHONE_MQ).addEventListener('change', () => {
      if (view && onPage() && phone !== matches(PHONE_MQ)) render();
    });
  }
}

onRouteChange((from, to) => {
  if (from.name === 'logs' && to.name !== 'logs') {
    poller.stop();
    activity?.stop();
    activity = null;
    view = null;
    resetActivityLog();
    window.clearTimeout(searchTimer);
    // Next time the page opens at the newest lines
    stick = true;
    savedTop = 0;
    newWindow();
  }
});
// A new sign-in (possibly another user): forget the lines and the error, read again
onSignedIn(() => {
  log = EMPTY_LOG;
  loaded = false;
  readError = null;
  newWindow();
  resetActivityLog();
});

async function poll(): Promise<void> {
  if (!onPage()) {
    poller.stop();
    return;
  }
  try {
    const chunk = await fetchLogs(log.last, log.boot);
    if (!onPage()) return;
    const r = mergeChunk(log, chunk);
    log = r.state;
    const wasBroken = readError != null || !loaded;
    loaded = true;
    readError = null;
    // The numbers start again after a restart of the backend
    if (r.reset) firstSeq = Infinity;
    if (r.reset || wasBroken) afterHold(redrawList);
    else appendLines(r.added);
  } catch (e) {
    // Signed out (401) or no longer an administrator (403): the app shows the sign-in or the "Not allowed" page; stop here
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) poller.stop();
    readError = e;
    showError();
    // Tell the poll loop the read failed: it then waits longer before the next one (pollDelay in domain/logs.ts)
    throw e;
  }
}

// ---------------------------------------------------------------- drawing the list

/** One entry on a wide screen: time, level tag, target, message on one wrapping line */
function lineEl(l: LogLine): HTMLLIElement {
  const lv = levelOf(l.level);
  const time = h('span', { class: 'lg-time' }, h('span', { class: 'lg-date' }, `${dateOf(l.time) ? dateOf(l.time) + ' ' : ''}`), dateOf(l.time) ? l.time.slice(11) : l.time);
  return h('li', { class: `lg-line lv-${lv}`, 'data-seq': String(l.seq) },
    time, ' ',
    h('span', { class: `lg-lv lv-${lv}` }, lv.toUpperCase()), ' ',
    l.target ? [h('span', { class: 'lg-target' }, l.target), ' '] : null,
    h('span', { class: 'lg-msg' }, l.message));
}

/**
 * One entry on a phone (LG-4): a level dot + icon (the level word stays for screen readers), a small line with the time of day and
 * the last segment of the target, and under it the message; a tap opens the full time and target (the message is then whole).
 */
function phoneLineEl(l: LogLine): HTMLLIElement {
  const lv = levelOf(l.level);
  const ic = LEVEL_ICON[lv];
  const msg = h('span', { class: 'lg-msg' }, phoneMessage(l.target, l.message));
  // Built when it is opened first: most rows never are
  let detail: HTMLElement | null = null;
  const row = h('button', {
    type: 'button', class: 'lg-row', 'aria-expanded': 'false',
    onclick: () => {
      const open = row.getAttribute('aria-expanded') !== 'true';
      row.setAttribute('aria-expanded', String(open));
      if (!detail) {
        detail = h('div', { class: 'lg-detail' }, h('span', { class: 'lg-time' }, l.time), l.target ? h('span', { class: 'lg-target' }, l.target) : null);
        li.append(detail);
      }
      detail.hidden = !open;
      // The opened row shows the line as the server wrote it
      msg.textContent = open ? l.message : phoneMessage(l.target, l.message);
      li.classList.toggle('open', open);
    },
  },
  h('span', { class: 'lg-ic', 'aria-hidden': 'true' }, ic ? miniIcon(ic, 'lg-ic-i') : null),
  h('span', { class: 'sr-only' }, `${lv.toUpperCase()}: `),
  h('span', { class: 'lg-body' },
    h('span', { class: 'lg-when' }, h('span', null, dateOf(l.time) ? l.time.slice(11, 19) : l.time), l.target ? h('span', null, lastSegment(l.target)) : null),
    msg));
  const li = h('li', { class: `lg-line lg-phone lv-${lv}`, 'data-seq': String(l.seq) }, row);
  return li;
}

function gapEl(seq: number): HTMLLIElement {
  return h('li', { class: 'lg-gap', 'data-seq': String(seq) }, t('logs.gap', { n: LOG_CAP.toLocaleString(localeTag()) }));
}

/** A date divider row (phones: the lines show no date, LG-4) */
function dateEl(date: string, seq: number): HTMLLIElement {
  return h('li', { class: 'lg-day', 'data-seq': String(seq), role: 'separator', 'aria-label': date }, h('span', null, date));
}

/** The elements for `lines` under the current filters; `gap`: a gap is pending before the first shown line */
function build(lines: readonly LogLine[], gap: boolean, lastDate: string): { els: HTMLLIElement[]; gap: boolean; lastDate: string } {
  const els: HTMLLIElement[] = [];
  let pending = gap;
  let date = lastDate;
  for (const l of lines) {
    if (l.gapBefore) pending = true;
    if (!linePasses(l, level, query)) continue;
    if (pending) els.push(gapEl(l.seq));
    pending = false;
    if (phone) {
      const d = dateOf(l.time);
      if (d && d !== date) {
        els.push(dateEl(d, l.seq));
        date = d;
      }
    }
    els.push(phone ? phoneLineEl(l) : lineEl(l));
  }
  return { els, gap: pending, lastDate: date };
}

const passes = (l: LogLine): boolean => linePasses(l, level, query);

const firstLine = (v: View): number => Number(v.list.querySelector<HTMLElement>('.lg-line')?.dataset.seq ?? Infinity);

/** Draws the newest `max` matching lines from scratch (for a reader who scrolled up at least the ones drawn before) */
function fill(v: View, max = shownMax): void {
  window.clearTimeout(searchTimer);
  const w = logWindow(log.lines, passes, max, stick ? Infinity : firstSeq);
  const b = build(w.from ? log.lines.slice(w.from) : log.lines, false, '');
  v.list.replaceChildren(...b.els);
  v.gapPending = b.gap;
  v.lastDate = b.lastDate;
  firstSeq = firstLine(v);
}

/** Leaves out the oldest drawn lines over `shownMax` (only while the reader is at the end, so nothing moves under them) */
function trim(v: View): void {
  let over = v.list.querySelectorAll('.lg-line').length - shownMax;
  if (over <= 0) return;
  let date = '';
  while (over > 0 && v.list.firstElementChild) {
    const el = v.list.firstElementChild;
    if (el.classList.contains('lg-line')) over -= 1;
    else if (el.classList.contains('lg-day')) date = el.textContent ?? '';
    el.remove();
  }
  const first = v.list.firstElementChild as HTMLElement | null;
  if (phone && date && first && !first.classList.contains('lg-day')) first.before(dateEl(date, Number(first.dataset.seq)));
}

/** "Show earlier lines": as many again above the drawn ones, and what was on screen stays where it is */
function showEarlier(): void {
  const v = view;
  if (!v) return;
  const seq = v.list.querySelector<HTMLElement>('.lg-line')?.dataset.seq;
  const topOf = (): number => (seq ? v.list.querySelector(`.lg-line[data-seq="${seq}"]`)?.getBoundingClientRect().top ?? 0 : 0);
  const was = topOf();
  shownMax += LOG_WINDOW;
  fill(v, v.list.querySelectorAll('.lg-line').length + LOG_WINDOW);
  refreshMeta();
  const moved = topOf() - was;
  if (phone) scrollToY(window.scrollY + moved, false);
  else v.box.scrollTop += moved;
  // The button is gone with the last line it can add: the keyboard goes on at the lines
  if (v.earlier.hidden) (phone ? v.list.querySelector<HTMLElement>('.lg-row') : v.box)?.focus({ preventScroll: true });
}

function shownCount(): number {
  return level === 'all' && !query.trim() ? log.lines.length : log.lines.filter(passes).length;
}

/** Whether the reader is at the end of the lines (the box's bottom, or on a phone the last line within reach of the viewport) */
function atEnd(): boolean {
  const v = view;
  if (!v) return true;
  if (phone) return v.list.hidden || endVisible(v.list.getBoundingClientRect().bottom, window.innerHeight);
  return atBottom(v.box.scrollTop, v.box.clientHeight, v.box.scrollHeight);
}

function toBottom(): void {
  const v = view;
  if (!v) return;
  if (!phone) {
    v.box.scrollTop = v.box.scrollHeight;
    return;
  }
  if (v.list.hidden) return;
  const r = v.list.getBoundingClientRect();
  const y = window.scrollY + r.bottom - window.innerHeight + 12;
  if (y > window.scrollY) scrollToY(y, false);
}

/** The Pause / Resume icon button: the icon shows what a tap does */
function pauseButton(paused: boolean): HTMLButtonElement {
  const b = iconButton({
    icon: paused ? 'play' : 'pause', label: t(paused ? 'logs.resume' : 'logs.pause'), focusKey: 'lg-pause',
    onClick: () => {
      poller.setPaused(!poller.paused);
      showError();
      refreshMeta();
    },
  });
  b.id = 'lg-pause';
  return b;
}

/** Count, empty text, jump button, level counts and status after any change */
function refreshMeta(): void {
  const v = view;
  if (!v) return;
  const n = log.lines.length;
  const shown = shownCount();
  v.count.textContent = shown === n ? tn('logs.countAll', n, { n: n.toLocaleString(localeTag()) }) : t('logs.count', { shown: shown.toLocaleString(localeTag()), n: n.toLocaleString(localeTag()) });
  // Before the first answer: "Reading the log…" (nothing while the first read failed: the error says why)
  v.empty.hidden = loaded ? shown > 0 : readError != null;
  v.empty.textContent = !loaded ? t('logs.loading') : n ? t('logs.noMatch') : t('logs.empty');
  v.list.hidden = shown === 0;
  v.jump.hidden = stick;
  const left = shown - v.list.querySelectorAll('.lg-line').length;
  v.earlier.hidden = left <= 0;
  v.earlier.textContent = t('logs.earlier', { n: left.toLocaleString(localeTag()) });
  const counts = levelCounts(log.lines);
  for (const s of v.segs) {
    s.n.textContent = String(counts[s.f]);
    s.btn.setAttribute('aria-label', t('logs.filter.named', { name: t(FILTER_LABEL[s.f]), n: counts[s.f] }));
  }
  const paused = poller.paused;
  v.status.className = 'lg-status' + (paused ? ' off' : '');
  v.statusText.textContent = t(paused ? 'logs.paused' : 'logs.live');
  if (v.pausedShown !== paused) {
    const had = v.runSlot.contains(document.activeElement);
    v.runSlot.replaceChildren(pauseButton(paused));
    v.pausedShown = paused;
    if (had) document.getElementById('lg-pause')?.focus({ preventScroll: true });
  }
}

function redrawList(): void {
  const v = view;
  if (!v) return;
  fill(v);
  showError();
  refreshMeta();
  if (stick) toBottom();
}

function appendLines(added: readonly LogLine[]): void {
  const v = view;
  if (!v) return;
  if (added.length) {
    const b = build(added, v.gapPending, v.lastDate);
    v.list.append(...b.els);
    v.gapPending = b.gap;
    v.lastDate = b.lastDate;
    // Drop the drawn lines the page no longer keeps (over the cap)
    const first = log.lines[0]?.seq ?? Infinity;
    while (v.list.firstElementChild && Number((v.list.firstElementChild as HTMLElement).dataset.seq) < first) v.list.firstElementChild.remove();
    if (stick) trim(v);
    firstSeq = firstLine(v);
  }
  showError();
  refreshMeta();
  if (stick) toBottom();
}

function showError(): void {
  const v = view;
  if (!v) return;
  v.err.hidden = readError == null;
  v.err.replaceChildren(...(readError == null ? [] : [
    h('p', null, t('logs.err', { reason: errorText(readError) })),
    poller.running ? h('p', { class: 'dim' }, t('logs.retrying')) : null,
  ].filter((x): x is HTMLParagraphElement => !!x)));
}

/** The lead and the note on what is kept as one plain text for the (i) tip (the `backtick` marks of the command are dropped) */
function tipText(): string {
  return `${t('logs.lead')} ${t('logs.note', { n: LOG_CAP.toLocaleString(localeTag()) }).replace(/`/g, '')}`;
}

// ---------------------------------------------------------------- page

function renderServiceLog(): HTMLElement {
  installOnce();
  phone = matches(PHONE_MQ);
  if (query.trim()) searchOpen = true;

  const segs: View['segs'] = LEVEL_FILTERS.map((f) => {
    const n = h('span', { class: 'lg-seg-n', 'aria-hidden': 'true' });
    const btn = h('button', {
      type: 'button', class: 'lg-segb', 'aria-pressed': String(level === f),
      onclick: () => {
        if (level === f) return;
        level = f;
        newWindow();
        for (const s of segs) s.btn.setAttribute('aria-pressed', String(s.f === level));
        redrawList();
      },
    }, miniIcon(FILTER_ICON[f], 'lg-seg-i'), h('span', { class: 'lg-seg-l' }, t(FILTER_LABEL[f])), n);
    return { btn, n, f };
  });

  const search = h('input', {
    type: 'search', class: 'lg-search', id: 'lg-search', value: query, placeholder: t('logs.search'), 'aria-label': t('logs.search'),
    autocomplete: 'off', spellcheck: 'false',
    oninput: () => {
      query = search.value;
      newWindow();
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(redrawList, SEARCH_WAIT_MS);
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        collapse();
      }
    },
  });
  keepInView(search);
  const openBtn = iconButton({
    icon: 'search', label: t('logs.search'), focusKey: 'lg-search-open',
    onClick: () => {
      searchOpen = true;
      syncSearch();
      search.focus();
    },
  });
  const closeBtn = iconButton({ icon: 'x', label: t('logs.search.close'), onClick: () => collapse() });
  const searchBox = h('div', { class: 'lg-searchbox' }, search, closeBtn);
  const syncSearch = (): void => {
    openBtn.hidden = searchOpen;
    searchBox.hidden = !searchOpen;
  };
  /** Closing the field also clears the search, so no filter is left that nobody sees */
  const collapse = (): void => {
    const had = query !== '';
    searchOpen = false;
    query = '';
    newWindow();
    search.value = '';
    syncSearch();
    if (had) redrawList();
    openBtn.focus({ preventScroll: true });
  };
  syncSearch();

  const statusText = h('span', { class: 'lg-status-t' });
  const status = h('span', { class: 'lg-status' }, h('span', { class: 'lg-dot', 'aria-hidden': 'true' }), statusText);
  const runSlot = h('span', { class: 'lg-run-btn' });
  const count = h('span', { class: 'lg-count' });
  const tip = infoTip('lg-tip', t('logs.tip.aria'), tipText(), 'lg-info');

  const list = h('ol', { class: 'lg-list' });
  const empty = h('p', { class: 'lg-empty', hidden: true });
  const earlier = h('button', { type: 'button', class: 'btn lg-earlier', id: 'lg-earlier', hidden: true, onclick: () => showEarlier() });
  // On a phone the box has no frame, no scroller and no tab stop: the lines use the page scroll (LG-1)
  const box = h('div', { class: 'lg-box', tabindex: phone ? null : '0', role: 'region', 'aria-label': t('logs.box') }, earlier, list, empty);
  const jump = iconButton({
    icon: 'down', label: t('logs.jump'), showLabel: !phone, focusKey: 'lg-jump',
    onClick: () => {
      stick = true;
      toBottom();
      refreshMeta();
    },
  });
  jump.classList.add('lg-jump');
  jump.hidden = true;
  box.addEventListener('scroll', () => {
    if (phone) return;
    const was = stick;
    stick = atBottom(box.scrollTop, box.clientHeight, box.scrollHeight);
    if (!stick) savedTop = box.scrollTop;
    if (was !== stick && view) view.jump.hidden = stick;
  }, { passive: true });
  const err = h('div', { class: 'err lg-err', role: 'alert', hidden: true });

  view = { box, list, empty, earlier, count, jump, status, statusText, runSlot, pausedShown: null, segs, err, gapPending: false, lastDate: '' };
  fill(view);
  showError();
  refreshMeta();

  const root = h('div', { class: 'page page-logs' },
    pageHead(t('logs.title')),
    h('section', { class: 'panel lg-panel', 'aria-label': t('logs.title') },
      h('div', { class: 'lg-bar' },
        h('div', { class: 'seg lg-seg', role: 'group', 'aria-label': t('logs.filter') }, segs.map((s) => s.btn)),
        h('div', { class: 'lg-searchslot' }, openBtn, searchBox),
        h('div', { class: 'lg-run' }, status, runSlot)),
      h('div', { class: 'lg-meta' }, count, tip.el),
      err,
      h('div', { class: 'lg-wrap' }, box, jump)));

  // After the page is in the document: back to where the list was (the end, or the saved position of the box), and keep reading
  queueMicrotask(() => {
    if (!box.isConnected) return;
    if (phone) {
      if (stick) toBottom();
      else jump.hidden = false;
    } else if (stick) toBottom();
    else box.scrollTop = savedTop;
  });
  poller.start();
  return root;
}

// ---------------------------------------------------------------- tabs (v1.3): Activity | Service log

const TAB_LABEL: Record<LogTab, MsgKey> = { activity: 'logs.tab.activity', service: 'logs.tab.service' };
let activity: ActivityView | null = null;

/** Shows a tab: the hash keeps it (`#/logs?tab=service`), replaced in place, so a reload stays there and Back does not walk through tabs */
function selectTab(k: LogTab): void {
  if (logTabOfHash(window.location.hash) === k) return;
  try {
    window.history.replaceState(window.history.state, '', hashOfLogTab(k));
    noteUrl();
  } catch {
    goHash(hashOfLogTab(k));
  }
  render();
  document.getElementById(`lg-tab-${k}`)?.focus({ preventScroll: true });
}

function tabBar(tab: LogTab): HTMLElement {
  return h('div', { class: 'seg lg-tabs', role: 'group', 'aria-label': t('logs.title') }, LOG_TABS.map((k) =>
    h('button', { type: 'button', id: `lg-tab-${k}`, 'aria-pressed': String(tab === k), onclick: () => selectTab(k) }, t(TAB_LABEL[k]))));
}

export function renderLogs(): HTMLElement {
  activity?.stop();
  activity = null;
  const tab = logTabOfHash(window.location.hash);
  if (tab === 'service') {
    const page = renderServiceLog();
    page.children[0]?.after(tabBar(tab));
    return page;
  }
  // The service log's poll belongs to its own tab
  poller.stop();
  view = null;
  activity = activityLog();
  return h('div', { class: 'page page-logs' }, pageHead(t('logs.title')), tabBar(tab), activity.el);
}
