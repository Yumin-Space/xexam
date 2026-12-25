// Activity tab of the log page (v1.3, administrators): who did what, from where. Filters (user, action group, result), the
// entries (a table-like grid on wide screens, one card per entry on phones, a tap opens the full entry), "load earlier",
// auto-refresh every 10 s while the tab is visible (pausable), and a settings popover (days to keep, visits of normal users).
// The address column (v1.4: "IP · place · device") shows IP and place only while the sign-in info eye (User management) is open;
// the device is not an address and always shows. The location is never made up.
// The component keeps its filters, entries and page between redraws of the app (the menu, the AI status): only leaving the page or
// a new sign-in reads afresh (`resetActivityLog`). Toolbar, settings and list are drawn apart, each only when it changed, so a
// refresh never takes away the focus, an open select or a number being typed.
import { fetchActivity, saveActivitySettings } from '../api/activity.ts';
import { miniSwitch } from './mini-switch.ts';
import { iconButton } from './icon-button.ts';
import { miniIcon } from './mini-icons.ts';
import { holdTip, infoTip } from './tooltip.ts';
import { ACTIVITY_GROUPS, ACTIVITY_PAGE_SIZE, ACTIVITY_REFRESH_MS, activityPage, actionFilter, addressText, deviceLabel, entryTime, looksLikeProxy, mergeWindow, userFilter } from '../domain/activity.ts';
import { pageList } from '../domain/paged-table.ts';
import { countryNameIn, placeText, shortPlace } from '../domain/geo.ts';
import { activityDetail, activityObject } from '../i18n/activity-detail.ts';
import { aiCodeText, errorText, knownAiCode } from '../i18n/errors.ts';
import { localizeServerMessage } from '../i18n/server-messages.ts';
import { hasKey, localeTag, t, uiLang, type MsgKey } from '../i18n/index.ts';
import type { ActivityEntry, ActivitySettings } from '../types/api.ts';
import { matches, PHONE_MQ } from '../utils/media.ts';
import { ask } from '../utils/dialog.ts';
import { toast } from '../utils/toast.ts';
import { h, keepFocus } from '../utils/dom.ts';
import { afterHold } from '../utils/pointer-hold.ts';
import '../styles/paged-table.css';

// ---------------------------------------------------------------- state (kept while the app runs)

let entries: ActivityEntry[] = [];
/** The filters the entries were read with (they stay on screen until the answer for new filters arrives) */
let entriesFor = '';
let next: number | null = null;
let facets: { id: number; username: string; deleted: boolean }[] = [];
let settings: ActivitySettings | null = null;
let loaded = false;
/** A read the person asked for runs (the first one, a filter, older entries) */
let loading = false;
/** The quiet refresh runs */
let refreshing = false;
let readError: unknown = null;
/** Which read failed: "Try again" repeats that one */
let failed: 'first' | 'older' = 'first';
let paused = false;
let settingsOpen = false;
let settingsBusy = false;
/** What is typed in "Days to keep" and not saved yet */
let daysDraft: string | null = null;
let proxyHint = false;
/** The page of the list on screen (1-based; the entries are paged on the client, 20 a page); a new filter goes back to 1 */
let page = 1;
const filters = { user: '', action: '', result: '' as '' | 'ok' | 'fail' };
const openIds = new Set<number>();
/** v1.4 (owner): the green eye in the toolbar opens every entry's details, also of entries loaded later; an entry closed by
 *  hand while it is on stays closed (closedIds) */
let allOpen = false;
const closedIds = new Set<number>();
const isOpen = (id: number): boolean => openIds.has(id) || (allOpen && !closedIds.has(id));
/** Bumped by every first read (new filter, refresh button): the answer of an older read is dropped */
let epoch = 0;
let timer: number | undefined;

/** The drawn tab. Reads and saves draw through this, so an answer that arrives after a redraw of the app reaches the new view */
interface Drawn {
  bar(): void;
  panel(): void;
  list(): void;
}
let drawn: Drawn | null = null;
function drawAll(): void {
  drawn?.bar();
  drawn?.panel();
  drawn?.list();
}
/** An answer arrived: drawn at once, but never under a pressed button (its click would be lost) */
const drawAnswer = (): void => afterHold(drawAll);

/** Forgets what was read (the page was left, or someone signed in): the next draw reads the newest entries. The filters stay. */
export function resetActivityLog(): void {
  epoch += 1;
  entries = [];
  entriesFor = '';
  next = null;
  page = 1;
  loaded = false;
  loading = false;
  refreshing = false;
  readError = null;
  daysDraft = null;
}

const key = (k: string): MsgKey => k as MsgKey;
const lbl = (k: string, fallback: string): string => (hasKey(uiLang(), k) ? t(key(k)) : fallback);

const actionLabel = (code: string): string => lbl(`act.a.${code}`, code);
function reasonText(r: string): string {
  if (hasKey(uiLang(), `act.reason.${r}`)) return t(key(`act.reason.${r}`));
  return knownAiCode(r) ? aiCodeText(r) : localizeServerMessage(r, uiLang());
}
function actorText(e: ActivityEntry): string {
  if (e.actor === 'system') return t('act.actor.system');
  if (e.actor === 'anon' && !e.username) return t('act.actor.anon');
  return (e.username ?? t('act.actor.anon')) + (e.deleted ? ` (${t('act.deleted')})` : '');
}
/** The object and the detail as one line; `full` in the opened entry (with the ids and the sign-in rule) */
function objectText(e: ActivityEntry, full = false): string {
  return [activityObject(e.action, e.object), activityDetail(e.action, e.detail, full)].filter(Boolean).join(' · ');
}
const ipOn = (): boolean => settings?.signinInfo === true;

// ---------------------------------------------------------------- reading

const filterKey = (): string => JSON.stringify(filters);

function query(extra: { before?: number; facets?: boolean } = {}): Parameters<typeof fetchActivity>[0] {
  const a = actionFilter(filters.action);
  const u = userFilter(filters.user);
  return { ...extra, ...(u !== undefined ? { user: u } : {}), ...(a.group ? { group: a.group } : {}), ...(a.action ? { action: a.action } : {}), ...(filters.result ? { result: filters.result } : {}) };
}

function keep(list: ActivityEntry[]): void {
  entries = list;
  proxyHint = looksLikeProxy(list.map((e) => e.ip));
}

/** The newest entries under the filters, page 1. `quiet` (the refresh): an error on screen stays until the answer is there */
async function readFirst(quiet = false): Promise<void> {
  const mine = ++epoch;
  loading = true;
  refreshing = false;
  if (!quiet) readError = null;
  page = 1;
  if (!quiet) drawn?.list();
  const forKey = filterKey();
  try {
    const a = await fetchActivity(query({ facets: true }));
    if (mine !== epoch) return;
    settings = a.settings;
    if (a.facets) facets = a.facets.users;
    keep(a.entries);
    entriesFor = forKey;
    next = a.next;
    loaded = true;
    readError = null;
  } catch (e) {
    if (mine !== epoch) return;
    // the same failure again in the background: the message on screen stays (and is not read out again)
    if (quiet && readError != null) {
      loading = false;
      return;
    }
    readError = e;
    failed = 'first';
  }
  loading = false;
  drawAnswer();
}

/** `after` runs when the answer is drawn */
async function readOlder(after?: () => void): Promise<void> {
  if (loading || next == null) return;
  const mine = epoch;
  loading = true;
  readError = null;
  drawn?.list();
  try {
    const a = await fetchActivity(query({ before: next }));
    if (mine !== epoch) return;
    settings = a.settings;
    const before = entries.length;
    const have = new Set(entries.map((e) => e.id));
    keep([...entries, ...a.entries.filter((e) => !have.has(e.id))]);
    next = a.next;
    // Step into the page that holds the first entry just read (stays on a partly filled last page)
    page = Math.floor(before / ACTIVITY_PAGE_SIZE) + 1;
  } catch (e) {
    if (mine !== epoch) return;
    readError = e;
    failed = 'older';
  }
  loading = false;
  afterHold(() => {
    drawAll();
    after?.();
  });
}

/**
 * The refresh of page 1: the newest window is read again, so new entries come in and the count of a repeated one (refused sign-ins,
 * visits) goes on; nothing is drawn when nothing changed. Entries read earlier and opened ones stay.
 */
async function readNewer(): Promise<void> {
  if (loading || refreshing) return;
  if (!loaded || entriesFor !== filterKey()) return readFirst(true);
  const mine = epoch;
  refreshing = true;
  try {
    const a = await fetchActivity(query());
    if (mine !== epoch) return;
    const m = mergeWindow(entries, a.entries, a.next != null);
    // More than one window came in: reload from the top instead of merging with a hole
    if (m.hole) {
      if (page === 1 && !loading) await readFirst(true);
      return;
    }
    const wasEmpty = entries.length === 0;
    const seen = JSON.stringify([settings, proxyHint]);
    settings = a.settings;
    keep(m.list);
    if (wasEmpty) next = a.next;
    const hadError = readError != null;
    if (!loading) readError = null;
    if (hadError || m.changed || seen !== JSON.stringify([settings, proxyHint])) drawAnswer();
  } catch {
    // the next round tries again; the list on screen stays
  } finally {
    if (mine === epoch) refreshing = false;
  }
}

// ---------------------------------------------------------------- drawing

function tag(e: ActivityEntry): HTMLElement {
  return h('span', { class: `act-tag ${e.result === 'ok' ? 'ok' : 'fail'}` }, t(e.result === 'ok' ? 'act.result.ok' : 'act.result.fail'));
}

function placeOf(e: ActivityEntry): string | null {
  return placeText(e.location, countryNameIn(uiLang()));
}

/** The detail lines under an opened entry (full device information, IP, place, the full object) */
function detail(e: ActivityEntry): HTMLElement {
  const place = placeOf(e);
  const object = objectText(e, true);
  return h('dl', { class: 'act-detail', 'aria-label': t('act.detail.title') },
    h('dt', null, t('act.detail.ua')), h('dd', null, e.ua ?? '—'),
    ipOn() ? h('dt', null, t('act.detail.ip')) : null, ipOn() ? h('dd', null, e.ip ?? '—') : null,
    ipOn() ? h('dt', null, t('act.detail.place')) : null, ipOn() ? h('dd', null, place ?? t('users.fact.noPlace')) : null,
    e.detail && object ? h('dt', null, t('act.col.object')) : null, e.detail && object ? h('dd', null, object) : null);
}

function row(e: ActivityEntry): HTMLElement {
  const open = isOpen(e.id);
  const dev = deviceLabel(e.ua);
  // v1.4: "IP · place · device" while the eye is open (the place is left out when there is none), the device alone while closed
  const short = ipOn() ? shortPlace(e.location, countryNameIn(uiLang())) : null;
  const full = ipOn() ? placeOf(e) : null;
  const ipLine = addressText(e.ip, short, dev, ipOn());
  const li = h('li', { class: `act-row${open ? ' open' : ''}` });
  // v1.4 (owner, iPhone): a tap opens / closes this entry IN PLACE. Redrawing the whole list replaced the tapped button, and
  // iOS then scrolled the page away from it; now nothing else is touched and the button keeps its focus.
  const main = h('button', {
    type: 'button', class: 'act-main', id: `act-row-${e.id}`, 'aria-expanded': String(open),
    onclick: () => {
      const nowOpen = !isOpen(e.id);
      if (nowOpen) {
        openIds.add(e.id);
        closedIds.delete(e.id);
      } else {
        openIds.delete(e.id);
        closedIds.add(e.id);
      }
      main.setAttribute('aria-expanded', String(nowOpen));
      li.classList.toggle('open', nowOpen);
      li.querySelector(':scope > .act-detail')?.remove();
      if (nowOpen) li.append(detail(e));
    },
  },
  h('span', { class: 'act-c act-time' }, entryTime(e), e.count > 1 ? h('span', { class: 'act-n' }, t('act.merged', { n: e.count })) : null),
  h('span', { class: 'act-c act-user' }, actorText(e)),
  h('span', { class: 'act-c act-act' }, actionLabel(e.action)),
  h('span', { class: 'act-c act-obj' }, objectText(e)),
  h('span', { class: 'act-c act-res' }, tag(e), e.result === 'fail' && e.reason ? h('span', { class: 'act-why' }, reasonText(e.reason)) : null),
  h('span', { class: 'act-c act-dev', ...(full ? { title: full } : {}) }, ipLine));
  li.append(main);
  if (open) li.append(detail(e));
  return li;
}

/** The pager (the look and the texts of the AI settings tables): arrows + page numbers + "Page x / y"; the arrows stay in place */
function pager(pages: number, cur: number, more: boolean, goTo: (p: number, key: string, keyboard: boolean) => void): HTMLElement {
  const num = (n: number): string => n.toLocaleString(localeTag());
  const step = (dir: -1 | 1): HTMLElement => {
    const target = cur + dir;
    const off = target < 1 || target > pages;
    return h('button', {
      type: 'button', id: `act-${dir < 0 ? 'prev' : 'next'}`, class: 'ptb-pg ptb-step', 'aria-disabled': off ? 'true' : null,
      'aria-label': t(dir < 0 ? 'ai.set.tbl.prev' : 'ai.set.tbl.next'), onclick: (ev: MouseEvent) => !off && goTo(target, dir < 0 ? 'prev' : 'next', ev.detail === 0),
    }, dir < 0 ? '‹' : '›');
  };
  // Phones: only the current page between the arrows (3 x 44 px + gaps fits at 320 px); the "Page x / y" text beside it
  const list: (number | 'gap')[] = matches(PHONE_MQ) ? [cur] : pageList(cur, pages, 1);
  const nums = list.map((p) => (p === 'gap'
    ? h('span', { class: 'ptb-gap', 'aria-hidden': 'true' }, '…')
    : h('button', {
      type: 'button', id: `act-p${p}`, class: 'ptb-pg' + (p === cur ? ' on' : ''), 'aria-current': p === cur ? 'page' : null,
      'aria-label': t('ai.set.tbl.goPage', { n: num(p) }), onclick: (ev: MouseEvent) => p !== cur && goTo(p, `p${p}`, ev.detail === 0),
    }, num(p))));
  return h('nav', { class: 'ptb-pager act-pager', 'aria-label': t('ai.set.tbl.pager') },
    h('div', { class: 'ptb-btns' }, step(-1), ...nums, step(1)),
    h('span', { class: 'ptb-of' }, t(more ? 'act.pageOfMore' : 'ai.set.tbl.pageOf', { p: num(cur), n: num(pages) })));
}

/** The green eye of the toolbar (the look of the sign-in eye in User management): pressed = every entry shows its details */
function allDetailsEye(onClick: () => void): HTMLElement {
  const b = h('button', {
    type: 'button', class: 'act-eye' + (allOpen ? ' on' : ''), id: 'act-alleye', 'aria-pressed': String(allOpen),
    'aria-label': t('act.allDetails'), onclick: onClick,
  }, h('span', { class: 'act-eye-ico' }, miniIcon(allOpen ? 'eye' : 'eyeOff', 'act-eye-svg')));
  holdTip(b, t(allOpen ? 'act.allDetails.on' : 'act.allDetails.off'));
  return b;
}

function headRow(): HTMLElement {
  return h('div', { class: 'act-head', role: 'presentation' },
    ...(['time', 'user', 'action', 'object', 'result'] as const).map((c) => h('span', { class: `act-c act-${c === 'action' ? 'act' : c === 'object' ? 'obj' : c === 'result' ? 'res' : c}` }, t(key(`act.col.${c}`)))),
    h('span', { class: 'act-c act-dev' }, t(ipOn() ? 'act.col.ip' : 'act.col.device')));
}

function select(id: string, label: string, value: string, options: [string, string][], onChange: (v: string) => void): HTMLElement {
  const sel = h('select', { id, class: 'act-sel', 'aria-label': label, onchange: () => onChange(sel.value) },
    options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
  return sel;
}

async function saveSettings(patch: { retentionDays?: number; userVisits?: boolean }): Promise<void> {
  if (settingsBusy) return;
  settingsBusy = true;
  drawn?.panel();
  try {
    const saved = await saveActivitySettings(patch);
    if (settings) settings = { ...settings, ...saved };
    if (patch.retentionDays !== undefined) daysDraft = null;
    toast(t('act.settings.saved'));
  } catch (e) {
    toast(errorText(e));
  } finally {
    settingsBusy = false;
  }
  drawAnswer();
}

/** Saves the days; fewer days than now delete entries for good, so that asks first (Cancel keeps what was typed) */
async function saveDays(typed: string): Promise<void> {
  if (!settings || settingsBusy) return;
  const n = /^\d{1,4}$/.test(typed.trim()) ? Number(typed) : NaN;
  if (!(n >= 7 && n <= 3650)) {
    toast(t('act.settings.days.range'));
    return;
  }
  if (n < settings.retentionDays) {
    const yes = await ask({
      title: t('act.settings.days.askTitle', { n }), body: t('act.settings.days.askBody', { n }), ok: t('act.settings.days.askOk'), danger: true,
    });
    if (!yes) return;
  }
  await saveSettings({ retentionDays: n });
}

function settingsPanel(): HTMLElement | null {
  if (!settingsOpen || !settings) return null;
  const s = settings;
  const days = h('input', {
    id: 'act-days', type: 'number', min: '7', max: '3650', value: daysDraft ?? String(s.retentionDays), class: 'act-days',
    'aria-describedby': 'act-days-h',
    oninput: () => {
      daysDraft = days.value;
    },
    onkeydown: (ev: KeyboardEvent) => {
      if (ev.key === 'Enter' && !ev.isComposing) void saveDays(days.value);
    },
  });
  // Busy is aria-disabled, never `disabled`: the pressed control keeps the focus
  const save = h('button', {
    type: 'button', class: 'btn', id: 'act-days-save', 'aria-disabled': settingsBusy ? 'true' : null, onclick: () => void saveDays(days.value),
  }, t('users.edit.save'));
  return h('div', { class: 'act-pop panel', role: 'group', 'aria-label': t('act.settings'), 'aria-busy': settingsBusy ? 'true' : null },
    h('div', { class: 'act-pop-row' },
      h('label', { for: 'act-days', class: 'fld-l' }, t('act.settings.days')), days, save),
    h('p', { class: 'fld-hint', id: 'act-days-h' }, t('act.settings.days.hint')),
    h('div', { class: 'act-pop-row' },
      h('span', { class: 'fld-l', id: 'act-visits-l' }, t('act.settings.visits')),
      miniSwitch({ id: 'act-visits', checked: s.userVisits, labelledBy: 'act-visits-l', describedBy: 'act-visits-h', blocked: settingsBusy, onToggle: (on) => void saveSettings({ userVisits: on }) })),
    h('p', { class: 'fld-hint', id: 'act-visits-h' }, t('act.settings.visits.hint')));
}

function readErrorBox(): HTMLElement {
  return h('div', { class: 'err act-err', role: 'alert' }, h('p', null, t('act.readError'), ' ', errorText(readError)),
    h('button', { type: 'button', class: 'btn', id: 'act-retry', onclick: () => void (failed === 'older' ? readOlder() : readFirst()) }, t('common.retry')));
}

export interface ActivityView {
  el: HTMLElement;
  stop(): void;
}

/** Draws the tab and starts its refresh; `stop()` ends the refresh (the page calls it when the tab or the page is left) */
export function activityLog(): ActivityView {
  const toolbar = h('div', { class: 'act-bar' });
  const panelHost = h('div', { class: 'act-pophost' });
  const body = h('div', { class: 'act-body' });
  const root = h('section', { class: 'panel act-panel', 'aria-label': t('logs.tab.activity') }, toolbar, panelHost, body);

  /** What the toolbar and the panel were last drawn from: the same again draws nothing */
  let barFrom = '';
  let panelFrom = '';
  /** The toolbar changed while one of its selects was in use: drawn when that one loses the focus */
  let barLate = false;

  const bar = (): void => {
    const from = JSON.stringify([facets, paused, allOpen, filters.result, settingsOpen, settings?.retentionDays, uiLang()]);
    if (from === barFrom) return;
    if (document.activeElement instanceof HTMLSelectElement && toolbar.contains(document.activeElement)) {
      barLate = true;
      return;
    }
    barLate = false;
    barFrom = from;
    keepFocus(drawBar);
  };
  // The select may lose the focus to a press on another control: that one is not drawn anew before its click
  const lateBar = (): void => {
    if (drawn === own) bar();
  };
  toolbar.addEventListener('focusout', () => {
    if (barLate) window.setTimeout(() => afterHold(lateBar), 0);
  });

  const drawBar = (): void => {
    const users: [string, string][] = [
      ['', t('act.filter.user.all')], ['system', t('act.filter.user.system')], ['anon', t('act.filter.user.anon')],
      ...facets.map((u): [string, string] => [String(u.id), u.username + (u.deleted ? ` (${t('act.deleted')})` : '')]),
    ];
    const actions: [string, string][] = [
      ['', t('act.filter.action.all')],
      ...ACTIVITY_GROUPS.map((g): [string, string] => [`g:${g}`, t(key(`act.group.${g}`))]),
    ];
    const results: Array<['' | 'ok' | 'fail', MsgKey]> = [['', 'act.filter.result.all'], ['ok', 'act.filter.result.ok'], ['fail', 'act.filter.result.fail']];
    const refilter = (): void => {
      bar();
      void readFirst();
    };
    const tool = (id: string, b: HTMLButtonElement): HTMLButtonElement => {
      b.id = id;
      return b;
    };
    const settingsBtn = tool('act-settings', iconButton({
      icon: 'more', label: t('act.settings'),
      onClick: () => {
        settingsOpen = !settingsOpen;
        daysDraft = null;
        bar();
        panel();
      },
    }));
    settingsBtn.setAttribute('aria-expanded', String(settingsOpen));
    toolbar.replaceChildren(
      select('act-user', t('act.filter.user'), filters.user, users, (v) => {
        filters.user = v;
        refilter();
      }),
      select('act-action', t('act.filter.action'), filters.action, actions, (v) => {
        filters.action = v;
        refilter();
      }),
      h('div', { class: 'seg act-seg', role: 'group', 'aria-label': t('act.col.result') }, results.map(([v, k]) =>
        h('button', {
          type: 'button', id: `act-res-${v || 'all'}`, 'aria-pressed': String(filters.result === v),
          onclick: () => {
            if (filters.result === v) return;
            filters.result = v;
            refilter();
          },
        }, t(k)))),
      h('span', { class: 'act-tools' },
        // Phones: what the log records is an (i) tip (the full text stays above the list on wide screens, logs.css)
        settings ? infoTip('act-tip', t('act.note.aria'), t('act.note', { n: settings.retentionDays }), 'act-info').el : null,
        allDetailsEye(() => {
          allOpen = !allOpen;
          openIds.clear();
          closedIds.clear();
          bar();
          list();
        }),
        tool('act-refresh', iconButton({ icon: 'refresh', label: t('act.refresh'), onClick: () => void readFirst() })),
        tool('act-pause', iconButton({
          icon: paused ? 'play' : 'pause', label: t(paused ? 'act.resume' : 'act.pause'),
          onClick: () => {
            paused = !paused;
            schedule();
            bar();
          },
        })),
        settingsBtn));
  };

  const panel = (): void => {
    const from = JSON.stringify([settingsOpen, settings, settingsBusy, uiLang()]);
    if (from === panelFrom) return;
    panelFrom = from;
    keepFocus(() => panelHost.replaceChildren(...[settingsPanel()].filter((x): x is HTMLElement => x != null)));
  };

  const list = (): void => {
    const kids: HTMLElement[] = [];
    if (settings) kids.push(h('p', { class: 'fld-hint act-note' }, t('act.note', { n: settings.retentionDays })));
    if (!ipOn() && loaded) kids.push(h('p', { class: 'act-ipoff', role: 'note' }, t('act.ipOff')));
    else if (proxyHint) kids.push(h('p', { class: 'act-ipoff', role: 'note' }, t('act.ipHint')));
    // A failed read never takes the entries away; after a filter change the old ones are not the answer, so only the error shows
    if (readError && failed === 'first') kids.push(readErrorBox());
    if (readError && failed === 'first' && (!loaded || entriesFor !== filterKey())) {
      // nothing to show under the error
    } else if (!loaded) {
      kids.push(h('p', { class: 'act-empty', role: 'status' }, t('common.loading')));
    } else if (!entries.length) {
      const filtered = filters.user !== '' || filters.action !== '' || filters.result !== '';
      kids.push(h('p', { class: 'act-empty' }, t(filtered ? 'act.noMatch' : 'act.empty')));
    } else {
      const pg = activityPage(entries.length, page);
      page = pg.page;
      kids.push(headRow(), h('ol', { class: 'act-list' }, entries.slice(pg.start, pg.end).map((e) => row(e))));
      if (pg.pages > 1) {
        kids.push(pager(pg.pages, pg.page, next != null, (p, key, keyboard) => {
          page = p;
          list();
          // Back on page 1: catch up with what came in meanwhile (the refresh reads only while page 1 is shown), unless paused
          if (p === 1 && !paused) void readNewer();
          // Show the top of the new page whenever the list starts above the screen (every width; phones keep the sticky-bar padding)
          if (root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' });
          // Focus only for keyboard use (a tap must not draw a focus ring on iPhone); the pressed control, or the current
          // page number when that control is now disabled
          if (keyboard) {
            let el = document.getElementById(`act-${key}`);
            if (!el || el.getAttribute('aria-disabled') === 'true') el = document.getElementById(`act-p${p}`);
            el?.focus({ preventScroll: true });
          }
        }));
      }
      // Older entries are read only from the last page on: the pager then walks into them
      if (next != null && pg.page === pg.pages) {
        if (readError && failed === 'older') kids.push(readErrorBox());
        kids.push(h('button', { type: 'button', id: 'act-more', class: 'btn act-more', 'aria-disabled': loading ? 'true' : null, onclick: (ev: MouseEvent) => {
          // Reading older entries may step into a new page: show its top, and move focus only for keyboard use
          const kb = ev.detail === 0;
          const was = page;
          void readOlder(() => {
            if (page === was) return;
            if (root.getBoundingClientRect().top < 0) root.scrollIntoView({ block: 'start' });
            if (kb) document.getElementById(`act-p${page}`)?.focus({ preventScroll: true });
          });
        } }, t('act.more')));
      }
    }
    // A refresh (every few seconds, Older, a filter) redraws the list: keep the page where it is and the focus on the same
    // entry, so nothing jumps on a phone (v1.4, owner)
    const y = window.scrollY;
    const focusId = body.contains(document.activeElement) ? document.activeElement?.id || null : null;
    body.classList.toggle('act-noip', !ipOn()); // the columns of the wide list (logs.css)
    body.replaceChildren(...kids);
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
    if (window.scrollY !== y) window.scrollTo(0, y);
  };

  function schedule(): void {
    window.clearTimeout(timer);
    if (paused || drawn !== own) return;
    timer = window.setTimeout(() => {
      if (drawn !== own) return;
      // Drawn but not in the document, or a hidden tab: never read. New entries are merged in only on page 1, so the rows on
      // page 2 and later never move under the reader
      const go = !root.isConnected || document.visibilityState === 'hidden' || page !== 1 ? Promise.resolve() : readNewer();
      void go.then(schedule);
    }, ACTIVITY_REFRESH_MS);
  }

  const own: Drawn = { bar, panel, list };
  drawn = own;
  drawAll();
  if (!loaded) {
    if (!loading) void readFirst();
  } else if (page === 1 && !paused) void readNewer();
  schedule();
  return {
    el: root,
    stop: () => {
      window.clearTimeout(timer);
      if (drawn === own) drawn = null;
    },
  };
}
