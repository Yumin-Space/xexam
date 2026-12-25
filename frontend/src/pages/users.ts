// User management (#/users, administrators only; the router sends everyone else home). One compact row per user with small
// actions, an inline form to add a user, small dialogs to edit a user and to reset a password, confirmations before disabling
// and deleting. The backend enforces every rule; this page shows the blocked actions disabled with the reason (your own
// account, the last enabled administrator) and always redraws the list from the server's answer.
// Every row shows the account status as tags: Normal (enabled, not locked), Disabled, and "Locked · N min left" while the
// login throttle locks the account (both when both apply), "N tries left" when it is past round 1 without a lock, plus "Must
// choose a new password". Both throttle states offer Unlock (back to round 1 with five tries; owner, v0.6.5), and a small
// visible note under the row says which browsers the state counts (those where the user signed in before are counted apart
// from all others), until when, and what gives the tries back (domain/lock.ts lockNote; visible text rather than a tooltip, so
// it can be read on a phone and with the keyboard).
// The time left is counted down here: each lock's end is fixed on the browser's monotonic clock when the list arrives
// (performance.now() + retryAfter, so the computer clocks of server and browser need not agree), a one-second timer rewrites the
// tags while the page is open and a lock runs, and when a lock ends the list is read again (the next round, tries left).
// The list is also read again quietly when the window comes back into view or gets the focus, and every 30 seconds while the
// page is visible, so a lock that starts while the page is open shows up (never while a form or dialog is open, a select is in use
// or a change runs, so nothing typed or focused is redrawn away); the page is drawn again only when the answer differs (listKey).
// v0.8: each plain user's row has an "AI+ service" switch (no confirmation; switching off keeps their AI data) and the AI+
// badge; the New user form has an AI+ box under the role. Round 2 (owner): the switches and the box exist only while AI+
// is available (ai-service connected and the AI+ service on in AI settings; `aiAvailable` of every list answer,
// domain/user-admin.ts); a switch shows its new position only after the server said yes, and a refusal of a page drawn
// before AI+ went away ("Turn on the AI+ service in AI settings first.") is shown as it is, never as a success. The badge
// follows domain/badge-state.ts: bright, dark with the reason in a tooltip, or none. The question-bank choice (New user form and the "Change" dialog) is the
// compact block the owner drew: one row "Manage banks · Select all · Deselect all" directly on top of the list, "Include
// banks imported later" as the first entry of the list, the explanations as tooltips (hover and keyboard focus).
// v1.0 (phones first): every row action is an icon button on every width (named with the user, the reason it is greyed as tip /
// toast), the row is compact (no default tags, no per-row sentences: the own-account / last-administrator reason and the lock
// explanation are (i) tips, the facts are one per line), the AI+ switch sits in the action row (never under a button), the bank line
// is one 44 px row that opens the bank dialog, a new user's row is scrolled into view and highlighted, and a paused AI+ tag links
// to AI settings.
// v3.1: a devices icon in every row opens a dialog with the user's signed-in devices (components/device-list.ts, administrator
// mode: the notification state is shown read-only) where an administrator signs out one device or all of them; the existing
// per-user facts stay as they are. The bank dialog groups the banks by category when categories exist (tri-state category box).
import '../styles/paged-table.css';
import '../styles/users.css';
import { fetchBanks } from '../api/bank.ts';
import { ApiError } from '../api/client.ts';
import { deleteGeo, enableGeo, fetchGeo, saveGeo, testGeo } from '../api/geo.ts';
import { fetchUserDevices, signOutUserDevice } from '../api/devices.ts';
import { clearSigninInfo, createUser, deleteUser, fetchPushUsers, fetchUsers, resetUserPassword, setGeoSource, setPushSettings, setSigninInfo, unlockUser, updateUser, type UsersList } from '../api/users.ts';
import { aiBadge, aiSetBadge } from '../components/ai-badge.ts';
import { pageHead } from '../components/common.ts';
import { deviceList } from '../components/device-list.ts';
import { groupBanks, triState } from '../domain/categories.ts';
import { signOutTargets } from '../domain/devices.ts';
import { pager } from '../components/pager.ts';
import { planeState } from '../domain/push-plane.ts';
import { FROM_HOURS, PUSH_KINDS, TO_HOURS, hourLabel, kindView, windowChange, windowIsAllDay, windowWraps } from '../domain/push-kinds.ts';
import { field, passwordLengthOk, usernameOk, type Field } from '../components/fields.ts';
import { looksLikeEmail } from '../domain/user-name.ts';
import { iconButton, shortLabel, withReason } from '../components/icon-button.ts';
import { miniIcon, type MiniIcon } from '../components/mini-icons.ts';
import { miniSwitch } from '../components/mini-switch.ts';
import { icon, ICONS, roleName } from '../components/shell.ts';
import { holdTip, infoTip, tipEl, withTip } from '../components/tooltip.ts';
import { badgeState, serviceReason } from '../domain/badge-state.ts';
import { deviceLabel } from '../domain/activity.ts';
import { countryNameIn, placeText } from '../domain/geo.ts';
import {
  GEO_PRESETS, MAPPING_FIELDS, blankForm, checkDraft, codeText, draftBody, failureText, formFromSettings, isInsecureHttp, isServiceDown,
  placeLocation, presetDraft, type GeoForm, type GeoProblem,
} from '../domain/geo-source.ts';
import { USER_TABS, hashOfUserTab, userTabOfHash, type UserTab } from '../domain/users-tabs.ts';
import { USERS_PAGE_SIZE, USERS_PAGE_SIZE_PHONE, USER_SORTS, inUsersArea, pageOfUser, pageUsers, viewQuery, viewSort, type UserSort } from '../domain/users-sort.ts';
import { lockNote, lockView } from '../domain/lock.ts';
import { SEARCH_FROM, aiLineKind, createAi, factPlan, isServiceOff, listKey, lockUntilLabel, fullAt } from '../domain/user-admin.ts';
import { secondsLeft } from '../domain/wait.ts';
import { errorText } from '../i18n/errors.ts';
import { t, tn, uiLang, type MsgKey } from '../i18n/index.ts';
import { goHash, noteUrl } from '../state/app-back.ts';
import { navigate, onRouteChange, onSignedIn, refreshAi, refreshLibrary, render } from '../state/actions.ts';
import {
  accessChange, accessOf, accessView, deselectAllBanks, draftOf, editChange, isTicked, ownedBankNames, ownerView, toggleAll,
  toggleBank, toolState, type AccessDraft,
} from '../state/bank-access.ts';
import { aiStatus } from '../state/ai.ts';
import { S } from '../state/store.ts';
import { notePushSwitches, pushFeatureOn } from '../state/push.ts';
import type { BankSummary, Device, GeoPlace, GeoPresetId, GeoSource, GeoState, PushKindId, PushSettingsBody, PushUsersResponse, Role, UserDevicesResponse, UserRow } from '../types/api.ts';
import { ask, dialogTitleId, formDialog } from '../utils/dialog.ts';
import { h, scrollToY, type Child } from '../utils/dom.ts';
import { PHONE_MQ, TOUCH_MQ, matches } from '../utils/media.ts';

/** Users per page: fewer on phones, where a card is tall */
const pageSize = (): number => (matches(PHONE_MQ) ? USERS_PAGE_SIZE_PHONE : USERS_PAGE_SIZE);
import { toast } from '../utils/toast.ts';

const ROLES: readonly Role[] = ['user', 'admin'];
const ROLE_DESC: Record<Role, 'users.role.userDesc' | 'users.role.adminDesc'> = { user: 'users.role.userDesc', admin: 'users.role.adminDesc' };

// ---------------------------------------------------------------- page-local state

let users: UserRow[] | null = null;
/** v0.8 round 2: AI+ is available, from the newest list answer (false until the first one) */
let aiAvailable = false;
/** v1.3: the sign-in info eye (IP + approximate location), from the newest list answer */
let signinInfo = false;
/** v1.4: where the place of a sign-in comes from, and whether ai-service is connected, from the newest list answer */
let geoSource: GeoSource = 'cloudflare';
let aiServiceUp = false;
/** v1.3: the list order (sort select) */
let sortBy: UserSort = 'name';
/** The sign-in info eye request runs */
let signinBusy = false;
let loading = false;
let loadError: unknown = null;
/** v3.1: the notification tab: the two switches; the same answer (`GET /api/users/push`) feeds the plane icon of every row */
let pushData: PushUsersResponse | null = null;
let pushLoading = false;
let pushError: unknown = null;
/** A switch request runs */
let pushBusy = false;
/** Read the answer again on the next render of the list or the tab (set whenever the page is opened or a switch changed) */
let pushWanted = true;
let pushSeq = 0;
/** Read the list again on the next render (set whenever the page is opened) */
let wanted = true;
let seq = 0;
/** Why the last row action failed (shown above the list) */
let actionError: unknown = null;
/** The user whose row action is running */
let busyId: number | null = null;
/** A dialog or confirmation is open */
let asking = false;
/** The inline "Add user" form */
const add = {
  open: false, username: '', password: '', role: 'user' as Role, shown: false, busy: false, error: null as string | null,
  /** The field `error` is about: marked, with the text under it (null: the text stands above the buttons) */
  errorField: null as 'us-add-name' | 'us-add-pass' | null,
  /**
   * The question banks the new user sees: nothing ticked and "Include banks imported later" off by default (owner, v0.6.5),
   * so they see none until chosen; with (v0.8) "Manage banks", the bank-manager permission (off by default)
   */
  banks: draftOf([], false),
  /** v0.8: the AI+ service (off by default; sent only while the box is drawn, i.e. while AI+ is available) */
  ai: false,
};
/** The element to focus after the next render */
let focusNext: string | null = null;
/** Also scroll it into the free area under the top bar (a refused form: its field may be far above the button) */
let focusScroll = false;
/** US-8: the row of the user just created: scrolled into view, highlighted for 2 s, its name focused (after the next render) */
let newRowId: number | null = null;
let newRowShown = false;
/** US-11: the search text (a list of more than SEARCH_FROM users has a search field) */
let searchText = '';
/** v2.6: the page of the user list (1-based; clamped when drawn, so deleting users never leaves an empty page) */
let listPage = 1;
/** User id → when their sign-in lock ends (performance.now() milliseconds), for the users whose lock runs */
const lockEnds = new Map<number, number>();
/** User id → when the shorter lock of their other browsers ends, while both are locked (the note then changes) */
const otherEnds = new Map<number, number>();
/** The one-second timer that counts the locks down while the page is open */
let ticker: ReturnType<typeof setInterval> | null = null;
/** The quiet re-read of the list while the page is open and visible */
let poller: ReturnType<typeof setInterval> | null = null;
const POLL_MS = 30_000;

function resetAdd(): void {
  Object.assign(add, {
    open: false, username: '', password: '', role: 'user', shown: false, busy: false, error: null, errorField: null, banks: draftOf([], false), ai: false,
  });
}

/** Scroll position of the list when an administrator drills into a user's records; restored once the rows are drawn again */
let usersY: number | null = null;
/** The user whose records icon takes the focus when the list comes back */
let returnUser: number | null = null;
/** The user dropped the saved position by scrolling on their own before the rows were back */
const dropUsersY = (): void => { usersY = null; };

onRouteChange((from, to) => {
  if (to.name === 'users') {
    wanted = true;
    pushWanted = true;
  }
  // The hooks run before render() and the scroll to the top, so scrollY is still the list's position here
  if (from.name === 'users' && to.name === 'userRecords') {
    usersY = window.scrollY;
    returnUser = to.user;
  }
  // Back on the list with a saved position: a scroll by the user before the rows are drawn drops it
  if (to.name === 'users' && from.name !== 'users' && usersY != null) {
    window.addEventListener('wheel', dropUsersY, { once: true, passive: true });
    window.addEventListener('touchmove', dropUsersY, { once: true, passive: true });
  }
  // Kept through users -> user's records -> record -> back; dropped once the users area is left
  if (!inUsersArea(to.name)) {
    usersY = null;
    returnUser = null;
  }
  // v2.7: the list page, search and sort stay while an administrator looks into a user's study records and comes back
  if (!inUsersArea(to.name)) {
    searchText = '';
    listPage = 1;
  }
  if (from.name === 'users' && to.name !== 'users') {
    resetAdd();
    actionError = null;
    geoReset();
    stopTicker();
    stopPoller();
  }
});
// Signed in again (the session had ended): read the list afresh instead of showing the failure of the lost session
onSignedIn(() => {
  wanted = true;
  pushWanted = true;
  pushData = null;
  pushError = null;
  loadError = null;
  actionError = null;
  // a key typed by the administrator before must not be shown to the next one
  geoReset();
});

const onUsersPage = (): boolean => S.route.name === 'users';

/** Fixes the end of every running lock of a list that just arrived */
function noteLocks(list: readonly UserRow[]): void {
  const now = performance.now();
  lockEnds.clear();
  otherEnds.clear();
  for (const u of list) {
    if (u.lock && u.lock.retryAfter > 0) lockEnds.set(u.id, now + u.lock.retryAfter * 1000);
    if (u.lock?.otherRetryAfter) otherEnds.set(u.id, now + u.lock.otherRetryAfter * 1000);
  }
}

/** Seconds left of `u`'s lock (0 = not locked) */
function lockLeft(u: UserRow): number {
  const end = lockEnds.get(u.id);
  return end == null ? 0 : secondsLeft(end, performance.now());
}

function stopTicker(): void {
  if (ticker != null) clearInterval(ticker);
  ticker = null;
}

/** Watches the running locks (the tag names the end time, so nothing is rewritten); reads the list again when a lock ends. */
function tick(): void {
  if (!onUsersPage() || lockEnds.size === 0) {
    stopTicker();
    return;
  }
  const now = performance.now();
  let ended = false;
  for (const [id, end] of lockEnds) {
    const left = secondsLeft(end, now);
    if (left <= 0) {
      lockEnds.delete(id);
      ended = true;
      continue;
    }
  }
  // The other browsers' shorter lock ended: the note no longer says every browser is locked (read the list again)
  for (const [id, end] of otherEnds) {
    if (secondsLeft(end, now) <= 0) {
      otherEnds.delete(id);
      ended = true;
    }
  }
  if (ended) {
    if (lockEnds.size === 0) stopTicker();
    // The next round (tries left) comes from the server; until it arrives the row shows the lock has ended
    if (!loading && busyId == null && !asking) void load();
    else render();
  }
}

function startTicker(): void {
  if (ticker == null && lockEnds.size > 0) ticker = setInterval(tick, 1000);
}

/**
 * Reads the list again without disturbing the administrator: only on this page, with the window visible, the list loaded,
 * and no form, dialog or change open (a redraw would lose what is being typed or where the focus is in it).
 */
function quietRefresh(): void {
  if (!onUsersPage() || S.authView || document.visibilityState !== 'visible') return;
  if (!users || loading || busyId != null || asking || add.open) return;
  // the list of a select may be open: a redraw would close it while the person chooses
  if (document.activeElement instanceof HTMLSelectElement && document.activeElement.closest('.page-users')) return;
  void load(true);
}

function stopPoller(): void {
  if (poller != null) clearInterval(poller);
  poller = null;
}

function startPoller(): void {
  if (poller == null) poller = setInterval(quietRefresh, POLL_MS);
}

// Back from another window or tab: someone may have been locked out meanwhile (the admin is often told on the phone)
document.addEventListener('visibilitychange', quietRefresh);
window.addEventListener('focus', quietRefresh);

/** What the page is drawn from (without the seconds of the locks, which run on every read) */
const pageKey = (): string => JSON.stringify([
  users && listKey({ users, aiAvailable, signinInfo, geoSource, aiServiceUp }), pushData, pushError == null ? null : errorText(pushError),
]);
/** The key of what is on screen (renderUsers): memory may be newer, a read or a change can fill it without a draw */
let shownKey = '';

/**
 * Reads the list and draws the page when something on it differs from the screen. `quiet` (the poll, the window coming back): the notification data
 * is read at the same time, so the page is drawn once at most.
 */
async function load(quiet = false): Promise<void> {
  wanted = false;
  loading = true;
  const mine = ++seq;
  const push = quiet && !pushLoading && (pushFeatureOn() || pushData != null) ? readPush() : null;
  if (!push) pushWanted = true;
  let changed = false;
  try {
    const answer = await fetchUsers();
    if (mine === seq) {
      // (geo: the location settings are read again by the next draw, see take)
      changed = loadError != null;
      take(answer);
      loadError = null;
      changed ||= !geo.loaded;
    }
  } catch (e) {
    if (mine === seq) {
      loadError = e;
      changed = true;
    }
  }
  if (mine === seq) loading = false;
  // A newer list took over: only the notification data of this read is left to draw
  else if (!push) return;
  await push;
  if (!onUsersPage()) return;
  if (changed || pageKey() !== shownKey) render();
  else if (pushWanted && !pushLoading && pushFeatureOn()) void loadPush();
}

/** The list and the AI+ availability of an answer (every answer has both) */
function take(answer: UsersList): void {
  users = answer.users;
  aiAvailable = answer.aiAvailable;
  signinInfo = answer.signinInfo;
  geoSource = answer.geoSource;
  aiServiceUp = answer.aiServiceUp;
  // ai-service is back: the location settings, shown as "not reachable" until now, can be read
  if (aiServiceUp && geo.noService) geo.loaded = false;
  noteLocks(answer.users);
}

/** The list from a change's answer (newer than any list still being read) */
function adopt(answer: UsersList): void {
  seq += 1;
  loading = false;
  take(answer);
  const list = answer.users;
  loadError = null;
  // The signed-in administrator may have renamed themselves
  const me = S.user && list.find((u) => u.id === S.user?.id);
  if (me && S.user && (me.username !== S.user.username || (me.displayName ?? null) !== (S.user.displayName ?? null))) {
    S.user = { ...S.user, username: me.username, displayName: me.displayName ?? null };
  }
}

/** A refused change about a user that no longer exists: show the real list */
function refreshAfter(e: unknown): void {
  if (e instanceof ApiError && e.status === 404) void load();
}

function focusAfter(root: HTMLElement): void {
  const id = focusNext;
  const scroll = focusScroll;
  focusNext = null;
  focusScroll = false;
  if (!id) return;
  queueMicrotask(() => {
    const el = root.isConnected ? document.getElementById(id) : null;
    el?.focus({ preventScroll: true });
    if (el && scroll) showField(el);
  });
}

/** Scrolls a field with its label and message into the free area under the top bar, unless it is there already */
function showField(el: HTMLElement): void {
  const box = (el.closest('.fld') ?? el).getBoundingClientRect();
  const topH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0;
  if (box.top >= topH && box.bottom <= window.innerHeight) return;
  scrollToY(Math.max(0, box.top + window.scrollY - topH - 12), true);
}

/**
 * After a dialog: when the focus was lost (the list was drawn again behind it, so the button that opened it is gone), it goes to the
 * same button of the new list, else to the row's name, else to the heading of the list
 */
function refocus(opener: string): void {
  if (!onUsersPage() || focusNext) return;
  const now = document.activeElement;
  if (now && now !== document.body && now.isConnected) return;
  const row = /-(\d+)$/.exec(opener)?.[1];
  const usable = (id: string): HTMLElement | null => {
    const el = id ? document.getElementById(id) : null;
    return el instanceof HTMLButtonElement && el.disabled ? null : el;
  };
  (usable(opener) ?? usable(row ? `us-name-${row}` : '') ?? usable('us-list-h'))?.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- the rules the backend enforces, shown in advance

function enabledAdmins(list: readonly UserRow[]): number {
  return list.filter((u) => u.role === 'admin' && !u.disabled).length;
}

interface Limits {
  self: boolean;
  /** The last enabled administrator: cannot be disabled, deleted or made a user */
  lastAdmin: boolean;
  why: string | null;
}

function limitsOf(u: UserRow, list: readonly UserRow[]): Limits {
  const self = u.id === S.user?.id;
  const lastAdmin = u.role === 'admin' && !u.disabled && enabledAdmins(list) <= 1;
  return { self, lastAdmin, why: self ? t('users.why.self') : lastAdmin ? t('users.why.lastAdmin') : null };
}

// ---------------------------------------------------------------- role choice (radio semantics, segmented look)

function roleChoice(name: string, value: Role, disabled: boolean, onPick: (r: Role) => void, describedBy?: string): HTMLElement {
  const hint = h('p', { class: 'fld-hint', id: `${name}-hint` }, t(ROLE_DESC[value]));
  return h('fieldset', { class: 'fld us-rolefld', disabled, 'aria-describedby': [`${name}-hint`, describedBy].filter(Boolean).join(' ') },
    h('legend', { class: 'fld-l' }, t('users.field.role')),
    h('div', { class: 'us-seg' }, ROLES.map((r) => h('label', { class: 'us-seg-o' },
      h('input', {
        type: 'radio', name, value: r, checked: r === value,
        onchange: () => {
          hint.textContent = t(ROLE_DESC[r]);
          onPick(r);
        },
      }),
      h('span', null, roleName(r))))),
    hint);
}

// ---------------------------------------------------------------- question banks and the bank-manager permission (v0.6.5)

/** US-6: on a touch screen, holding an option shows its tip without toggling it (the hover / focus tip stays for the mouse) */
function holdOnTouch<T extends HTMLElement>(el: T, text: string): T {
  return matches(TOUCH_MQ) ? holdTip(el, text) : el;
}

interface ChecklistOptions {
  /** Prefix of the element ids */
  id: string;
  banks: readonly BankSummary[];
  get: () => AccessDraft;
  set: (d: AccessDraft) => void;
  /** A request runs: every control off */
  disabled: boolean;
  /** The role the choice is for: an administrator always sees and manages every bank (Manage banks hidden, the list off) */
  role: Role;
  /** A short line under a bank's name (who uploaded it), or null */
  noteOf?: (b: BankSummary) => string | null;
}

interface Checklist {
  el: HTMLFieldSetElement;
  setDisabled: (off: boolean) => void;
  setRole: (r: Role) => void;
  /** Where a dialog puts the focus: the first bank's box, or "Include banks imported later" when there are no banks */
  first: HTMLInputElement;
}

/**
 * The question-bank choice (v0.8, as the owner drew it), in the New user form and the "Change" dialog:
 *   ┌ ☐ Manage banks   ☐ Select all   ☐ Deselect all ┐   one row directly on top of the list, sharing its border
 *   │ ☐ Include banks imported later                  │   the first entry of the list, with an icon and a thin divider
 *   │ ☐ General knowledge   uploaded by …             │
 *   └ …                                               ┘
 * The explanations are tooltips (hover and keyboard focus), no paragraphs. "Select all" / "Deselect all" change only the
 * listed banks; "Include banks imported later" and "Manage banks" stay as they are. "Deselect all" with nothing ticked shows
 * ticked and refuses the click (still focusable, so its tip can be read). For an administrator Manage banks is hidden and
 * the rest is off (administrators always see and manage every bank; the legend's tip then says so). Clicks change the boxes
 * in place (no redraw), so the keyboard focus stays where it is.
 */
function bankChecklist(o: ChecklistOptions): Checklist {
  let busy = o.disabled;
  let role = o.role;
  const id = o.id;
  const listId = `${id}-list`;
  const boxes: Array<[number, HTMLInputElement]> = [];

  // The legend's explanation: a small info button next to the legend (not inside it)
  const legendTip = tipEl(`${id}-tip-banks`, '');
  const legendBtn = h('button', {
    type: 'button', class: 'tip-btn', 'aria-label': t('users.tip.banksBtn'), 'aria-describedby': legendTip.id,
  }, miniIcon('info'));

  const manage = h('input', {
    type: 'checkbox', id: `${id}-manage`, 'aria-describedby': `${id}-tip-manage`,
    onchange: () => o.set({ ...o.get(), manage: manage.checked }),
  });
  const manageWrap = withTip(
    holdOnTouch(h('label', { class: 'us-tool', for: manage.id }, manage, miniIcon('key'), h('span', null, shortLabel('users.banks.manage', 'users.tools.manageShort'))), t('users.tip.manage')),
    tipEl(`${id}-tip-manage`, t('users.tip.manage')));
  manageWrap.id = `${id}-manage-wrap`;

  // v1.6: "Download banks", right after "Manage banks"
  const download = h('input', {
    type: 'checkbox', id: `${id}-download`, 'aria-describedby': `${id}-tip-download`,
    onchange: () => o.set({ ...o.get(), download: download.checked }),
  });
  const downloadWrap = withTip(
    holdOnTouch(h('label', { class: 'us-tool', for: download.id }, download, miniIcon('download'), h('span', null, shortLabel('users.banks.download', 'users.tools.downloadShort'))), t('users.tip.download')),
    tipEl(`${id}-tip-download`, t('users.tip.download')));
  downloadWrap.id = `${id}-download-wrap`;

  const all = h('input', {
    type: 'checkbox', id: `${id}-all`, 'aria-controls': listId, 'aria-describedby': `${id}-tip-all`,
    onchange: () => {
      o.set(toggleAll(o.get(), o.banks));
      sync();
    },
  });
  const none = h('input', {
    type: 'checkbox', id: `${id}-none`, 'aria-controls': listId, 'aria-describedby': `${id}-tip-none`,
    // Nothing is ticked: the box shows ticked and does nothing (aria-disabled, still focusable)
    onclick: (e: MouseEvent) => {
      if (none.getAttribute('aria-disabled') === 'true') e.preventDefault();
    },
    onchange: () => {
      o.set(deselectAllBanks(o.get()));
      sync();
    },
  });
  const later = h('input', {
    type: 'checkbox', id: `${id}-later`, 'aria-describedby': `${id}-tip-later`,
    onchange: () => o.set({ ...o.get(), later: later.checked }),
  });

  // v3.1: the category boxes (tri-state; a category ticks / unticks every bank of its group in the draft)
  const catBoxes: Array<{ box: HTMLInputElement; ids: number[] }> = [];

  const rows = o.banks.map((b) => {
    const box = h('input', {
      type: 'checkbox', id: `${id}-b${b.id}`, value: String(b.id),
      onchange: () => {
        o.set(toggleBank(o.get(), b.id, box.checked));
        sync();
      },
    });
    boxes.push([b.id, box]);
    const note = o.noteOf?.(b) ?? null;
    // v1.1 (GB-6, P2): the AI+题集 marker after an AI bank's name, outside the label so a tap on it never ticks the box
    return h('li', { class: b.ai ? 'us-bank-li' : null }, h('label', { class: 'us-bank', for: box.id }, box,
      h('span', { class: 'us-bank-t' }, h('span', { class: 'us-bank-n' }, b.name), note ? h('span', { class: 'us-bank-h' }, note) : null)),
    b.ai ? aiSetBadge(b.ai) : null);
  });

  const sync = (): void => {
    const d = o.get();
    const admin = role === 'admin';
    const off = busy || admin;
    const noBanks = o.banks.length === 0;
    legendTip.textContent = t(admin ? 'users.tip.adminBanks' : 'users.tip.banks');
    manageWrap.hidden = admin;
    manage.checked = d.manage;
    manage.disabled = busy;
    downloadWrap.hidden = admin;
    download.checked = d.download;
    download.disabled = busy;
    later.checked = d.later;
    later.disabled = off;
    for (const [bankId, box] of boxes) {
      box.checked = isTicked(d, bankId);
      box.disabled = off;
    }
    for (const c of catBoxes) {
      const st = triState(c.ids.map(String), new Set(c.ids.filter((bankId) => isTicked(d, bankId)).map(String)));
      c.box.checked = st === 'all';
      c.box.indeterminate = st === 'some';
      c.box.disabled = off || c.ids.length === 0;
    }
    const state = toolState(d, o.banks);
    all.checked = !noBanks && state === 'all';
    all.indeterminate = state === 'some';
    all.disabled = off || noBanks;
    none.checked = state === 'none';
    none.disabled = off || noBanks;
    if (state === 'none' && !none.disabled) none.setAttribute('aria-disabled', 'true');
    else none.removeAttribute('aria-disabled');
  };

  // v3.1: with categories, each group is a header row (tri-state box, name, count, fold button) and its banks (unchanged rows)
  const rowOf = new Map<number, HTMLElement>(o.banks.map((b, i) => [b.id, rows[i] as HTMLElement]));
  const groups = groupBanks(o.banks, S.categories);
  const groupRows = (g: { category: { id: number; name: string } | null; banks: readonly BankSummary[] }): HTMLElement[] => {
    const ids = g.banks.map((b) => b.id);
    const name = g.category ? g.category.name : t('banks.cat.none' as MsgKey);
    const members = ids.map((id) => rowOf.get(id)).filter((li): li is HTMLElement => li != null);
    // (owner) the banks of a category hang off a green rail under its head (styles/users.css)
    for (const li of members) li.classList.add('us-cat-member');
    const box = h('input', {
      type: 'checkbox', class: 'us-cat-box', 'aria-label': t('banks.cat.selectAll' as MsgKey, { name }),
      onchange: () => {
        let d = o.get();
        for (const id of ids) d = toggleBank(d, id, box.checked);
        o.set(d);
        sync();
      },
    });
    catBoxes.push({ box, ids });
    const fold = h('button', {
      type: 'button', class: 'us-cat-fold', 'aria-expanded': 'true', 'aria-label': t('banks.cat.fold' as MsgKey, { name }),
      onclick: () => {
        const open = fold.getAttribute('aria-expanded') !== 'true';
        fold.setAttribute('aria-expanded', String(open));
        fold.setAttribute('aria-label', t((open ? 'banks.cat.fold' : 'banks.cat.unfold') as MsgKey, { name }));
        for (const li of members) li.hidden = !open;
      },
    }, miniIcon('chevDown', 'us-cat-chev'));
    // (owner) a row that can fold folds when tapped; only its own checkbox ticks (the bank rows under it are the last level and
    // still tick anywhere)
    const head = h('li', { class: 'us-cat-row' },
      h('div', { class: 'us-cat-l' }, h('label', { class: 'tapbox' }, box),
        h('span', { class: 'us-cat-n cat-folder' }, name),
        h('span', { class: 'us-cat-c' }, tn('banks.cat.count' as MsgKey, ids.length))),
      fold);
    head.addEventListener('click', (e) => {
      if (!(e.target instanceof Element) || e.target.closest('input, label.tapbox, button, a')) return;
      fold.click();
    });
    return [head, ...members];
  };
  // A category without a bank has nothing to tick: it is left out (as on the Exam & practice page)
  const listRows: HTMLElement[] = groups.hasCategories ? groups.groups.filter((g) => g.banks.length > 0).flatMap(groupRows) : rows;

  const el = h('fieldset', { class: 'fld us-banksfld' },
    h('legend', { class: 'fld-l' }, t('users.field.banks')),
    withTip(legendBtn, legendTip, 'us-legend-tip'),
    h('div', { class: 'us-banktools' },
      manageWrap,
      downloadWrap,
      // Select all / Deselect all are one pair: they stay together at the right end, and wrap to the next line together
      h('span', { class: 'us-tool-end' },
        withTip(holdOnTouch(h('label', { class: 'us-tool', for: all.id }, all, miniIcon('checkAll'),
          h('span', null, shortLabel('users.banks.selectAll', 'users.tools.allShort'))), t('users.tip.selectAll')),
        tipEl(`${id}-tip-all`, t('users.tip.selectAll'))),
        withTip(holdOnTouch(h('label', { class: 'us-tool', for: none.id }, none, miniIcon('squareMinus'),
          h('span', null, shortLabel('users.banks.deselectAll', 'users.tools.noneShort'))), t('users.tip.deselectAll')),
        tipEl(`${id}-tip-none`, t('users.tip.deselectAll'))))),
    h('ul', { class: 'us-banklist', id: listId },
      // Always the first entry, also when there are no banks yet
      h('li', { class: 'us-later-row' }, withTip(
        holdOnTouch(h('label', { class: 'us-bank us-later', for: later.id }, later, miniIcon('clockPlus'),
          h('span', { class: 'us-bank-n' }, t('users.banks.later'))), t('users.tip.later')),
        tipEl(`${id}-tip-later`, t('users.tip.later')))),
      listRows,
      o.banks.length ? null : h('li', { class: 'us-banks-empty' }, t('users.banks.noneYet'))));
  sync();
  return {
    el,
    first: boxes[0]?.[1] ?? later,
    setDisabled: (v: boolean) => {
      busy = v;
      sync();
    },
    setRole: (r: Role) => {
      role = r;
      sync();
    },
  };
}

/** Who uploaded a bank, as the checklist of `u` says it: their own upload (a bank manager sees it anyway), or the owner's name */
function bankNoteFor(u: Pick<UserRow, 'id' | 'canManageBanks' | 'role'> | null): (b: BankSummary) => string | null {
  return (b) => {
    if (u && b.ownerId === u.id && u.role === 'user' && u.canManageBanks) return t('users.banks.theirOwn');
    const o = ownerView(b, S.user?.id);
    return o.kind === 'you' ? t('users.banks.uploadedByYou') : o.kind === 'other' ? t('users.banks.uploadedBy', { name: o.name }) : null;
  };
}

/**
 * v0.8: the New user form's AI+ service box, on its own line under the role (never inside the bank choice); its
 * explanation is a tooltip. Hidden for an administrator (administrators always have AI while AI+ is available). Round 2:
 * drawn only while AI+ is available (null otherwise; the form then creates the user without the service).
 */
function aiBox(): { el: HTMLElement; setRole: (r: Role) => void } | null {
  if (!aiAvailable) return null;
  const box = h('input', {
    type: 'checkbox', id: 'us-add-ai', checked: add.ai, disabled: add.busy, 'aria-describedby': 'us-add-ai-tip',
    onchange: () => {
      add.ai = box.checked;
    },
  });
  const el = withTip(
    h('label', { class: 'dlg-check us-check us-aibox', for: box.id }, box, miniIcon('sparkle'), h('span', { class: 'dlg-check-l' }, t('users.field.ai'))),
    tipEl('us-add-ai-tip', t('users.tip.ai')), 'us-aiwrap');
  const setRole = (r: Role): void => {
    el.hidden = r === 'admin';
  };
  setRole(add.role);
  return { el, setRole };
}

// ---------------------------------------------------------------- add a user

/** The form is refused because of one field: it is marked, says why, gets the focus and is scrolled into view */
function refuseAdd(fieldId: 'us-add-name' | 'us-add-pass', text: string): void {
  add.error = text;
  add.errorField = fieldId;
  focusNext = fieldId;
  focusScroll = true;
}

/** Marks the field the form was refused for, with the reason under it; typing takes the mark away */
function markRefused(f: Field, id: 'us-add-name' | 'us-add-pass'): void {
  if (add.errorField !== id || !add.error) return;
  const why = h('p', { class: 'us-ferr', id: `${id}-err` }, add.error);
  const described = f.input.getAttribute('aria-describedby');
  f.input.setAttribute('aria-invalid', 'true');
  f.input.setAttribute('aria-describedby', [why.id, described].filter(Boolean).join(' '));
  (f.input.closest('.fld-pw') ?? f.input).after(why);
  f.input.addEventListener('input', () => {
    add.error = null;
    add.errorField = null;
    f.input.removeAttribute('aria-invalid');
    if (described) f.input.setAttribute('aria-describedby', described);
    else f.input.removeAttribute('aria-describedby');
    why.remove();
  }, { once: true });
}

async function submitAdd(): Promise<void> {
  if (add.busy) return;
  const name = add.username.trim();
  // v2.6: the login is an e-mail address (the server keeps accepting the old plain names; this form asks for the e-mail shape)
  if (!usernameOk(name) || !looksLikeEmail(name)) {
    refuseAdd('us-add-name', t(usernameOk(name) ? 'users.check.email' : 'users.check.username'));
    render();
    return;
  }
  if (!passwordLengthOk(add.password)) {
    refuseAdd('us-add-pass', t('auth.check.length'));
    render();
    return;
  }
  add.busy = true;
  add.error = null;
  add.errorField = null;
  render();
  try {
    const access = accessOf(add.banks, S.banks);
    const admin = add.role === 'admin';
    // v0.8 round 2: the AI+ service only when its box is drawn (AI+ available, a plain user) and ticked
    const ai = createAi(aiAvailable, add.role, add.ai);
    // An administrator always sees and manages every bank and has AI while AI+ is available: nothing of that is stored
    const answer = await createUser({
      username: name, password: add.password, role: add.role, banks: access.banks, newBanks: access.newBanks,
      canManageBanks: admin ? false : access.canManageBanks, canDownloadBanks: admin ? false : access.canDownloadBanks, ai,
    });
    adopt(answer);
    if (ai) void refreshAi(true);
    toast(t('users.created', { name }));
    resetAdd();
    // US-8: the new row is scrolled into view, highlighted for 2 s and its name focused (renderUsers)
    newRowId = answer.users.find((u) => u.username === name)?.id ?? null;
    newRowShown = false;
    searchText = '';
    // The new user may be on another page: show that page
    listPage = newRowId == null ? 1 : pageOfUser(answer.users, { query: '', sort: sortBy, page: 1 }, newRowId, pageSize());
    focusNext = newRowId == null ? 'us-add-btn' : null;
  } catch (e) {
    add.error = errorText(e);
    add.busy = false;
    // AI+ went away while the form was open (409 ai.serviceOff, nothing created): the list is read again, so the AI+ box
    // disappears and the form can be sent again without it. Any other 409 is a username that is taken.
    const serviceOff = isServiceOff(e);
    if (serviceOff) void load();
    focusNext = null;
    if (e instanceof ApiError && e.status === 409 && !serviceOff) refuseAdd('us-add-name', errorText(e));
    // A chosen bank was deleted meanwhile: show the banks as they are now (the boxes of the others stay ticked)
    if (e instanceof ApiError && e.status === 400) refreshLibrary().then(() => onUsersPage() && render(), () => {});
  }
  if (onUsersPage()) render();
}

function addForm(): HTMLElement {
  // maxlength 200: a pasted address that is too long is refused with a message, never cut to 40 characters without a word
  const name = field({
    id: 'us-add-name', label: t('users.field.username'), value: add.username, hint: t('users.field.usernameHint'), inputmode: 'email', maxlength: 200,
    autocomplete: 'off', disabled: add.busy,
    onInput: (v) => {
      add.username = v;
    },
  });
  const pass = field({
    id: 'us-add-pass', label: t('users.field.password'), type: 'password', value: add.password, autocomplete: 'new-password',
    hint: t('users.field.passwordHint'), shown: add.shown, disabled: add.busy,
    onInput: (v) => {
      add.password = v;
    },
    onShow: (v) => {
      add.shown = v;
    },
  });
  markRefused(name, 'us-add-name');
  markRefused(pass, 'us-add-pass');
  // The bank choice, Manage banks and AI+ only matter for plain users (administrators always have all of it)
  const banks = bankChecklist({
    id: 'us-add-banks', banks: S.banks, disabled: add.busy, role: add.role,
    get: () => add.banks,
    set: (d) => {
      add.banks = d;
    },
    noteOf: bankNoteFor(null),
  });
  const ai = aiBox();
  return h('form', {
    class: 'us-add', id: 'us-add', novalidate: true, 'aria-labelledby': 'us-add-h', 'aria-busy': add.busy ? 'true' : null,
    onsubmit: (e: SubmitEvent) => {
      e.preventDefault();
      void submitAdd();
    },
  },
  h('h3', { id: 'us-add-h' }, t('users.add.title')),
  h('div', { class: 'us-add-grid' }, name.el, pass.el, h('div', { class: 'us-rolecol' }, roleChoice('us-add-role', add.role, add.busy, (r) => {
    add.role = r;
    banks.setRole(r);
    ai?.setRole(r);
  }), ai?.el ?? null)),
  h('div', { class: 'us-add-access' }, banks.el),
  h('p', { class: 'us-add-note' }, t('users.add.note')),
  add.error && !add.errorField ? h('div', { class: 'err', role: 'alert' }, h('p', null, add.error)) : null,
  h('div', { class: 'acts' },
    h('button', { class: 'btn primary', type: 'submit', disabled: add.busy }, t(add.busy ? 'users.creating' : 'users.create')),
    h('button', {
      class: 'btn', type: 'button', disabled: add.busy,
      onclick: () => {
        resetAdd();
        focusNext = 'us-add-btn';
        render();
      },
    }, t('common.cancel'))));
}

// ---------------------------------------------------------------- row actions

/**
 * Where the keyboard focus goes after a change of `id`'s row: the same control when it still exists and can be used (the
 * toggle now says Enable / Disable), else the row's name; when the row is gone (deleted), the name of the row that took its
 * place, else the one before it, else the list heading.
 */
function focusAfterChange(id: number, before: readonly UserRow[] | null, control: string): string {
  const list = users ?? [];
  if (list.some((u) => u.id === id)) {
    // The control may be gone (Unlock disappears with the lock) or disabled now
    const el = document.getElementById(control);
    return el instanceof HTMLButtonElement && !el.disabled ? control : `us-name-${id}`;
  }
  const at = before?.findIndex((u) => u.id === id) ?? -1;
  const next = at >= 0 ? before?.slice(at + 1).find((u) => list.some((x) => x.id === u.id)) ?? null : null;
  const prev = at > 0 ? before?.slice(0, at).reverse().find((u) => list.some((x) => x.id === u.id)) ?? null : null;
  const near = next ?? prev;
  return near ? `us-name-${near.id}` : 'us-list-h';
}

/**
 * Runs one change of a user's row: the row shows it is busy, the answer replaces the list, a failure is shown above it.
 * The success toast comes only with the server's yes. v0.8 round 2: an AI+ switch of a page drawn before AI+ went away is
 * refused (409 ai.serviceOff): that refusal is the toast, and the list is read again (its answer has no AI+ switches).
 */
async function change(u: UserRow, run: () => Promise<UsersList>, done: string, control: string): Promise<void> {
  if (busyId != null) return;
  const before = users;
  busyId = u.id;
  actionError = null;
  render();
  let serviceOff = false;
  try {
    adopt(await run());
    toast(done);
  } catch (e) {
    serviceOff = isServiceOff(e);
    if (serviceOff) {
      toast(errorText(e));
      void load();
    } else {
      actionError = e;
      refreshAfter(e);
    }
  }
  busyId = null;
  // Decided after the redraw, when the buttons show their new state
  focusNext = null;
  if (!onUsersPage()) return;
  render();
  // (the AI+ switch disappears with the list that is being read again: the row's name keeps the focus)
  const target = serviceOff ? `us-name-${u.id}` : focusAfterChange(u.id, before, control);
  (document.getElementById(target) ?? document.getElementById('us-list-h'))?.focus({ preventScroll: true });
}

async function guarded(fn: () => Promise<void>): Promise<void> {
  if (asking || busyId != null) return;
  asking = true;
  const opener = document.activeElement?.id ?? '';
  try {
    await fn();
  } finally {
    asking = false;
    refocus(opener);
  }
}

/**
 * v3.1: the devices dialog of one user (administrators): the list with a sign-out icon per signed-in / expired device and
 * "Sign out all devices" in the footer. Notifications are shown read-only (they are the user's own choice). The dialog stays
 * open after a change and shows the answer; `changed` is called after each successful change so the list behind is read again
 * once the dialog is closed (nothing is redrawn behind it meanwhile).
 */
function devicesDialog(u: UserRow, changed: () => void): Promise<void> {
  return new Promise((resolve) => {
    let data: UserDevicesResponse | null = null;
    let error: string | null = null;
    let busyDev: number | null = null;
    let allBusy = false;
    let gone = false;
    const titleId = dialogTitleId();
    // A failed sign-out stays readable here while the list below is read again; the next try clears it
    const fail = h('p', { class: 'us-dev-fail err', role: 'alert' });
    const body = h('div', { class: 'us-devbody', tabindex: '-1' });
    const acts = h('div', { class: 'acts' });
    const dlg = h('dialog', { class: 'dlg dlg-wide us-devdlg', 'aria-labelledby': titleId },
      h('h3', { id: titleId, tabindex: '-1' }, t('users.devices.title', { name: u.username })),
      h('p', { class: 'us-dev-note' }, t('users.devices.note')),
      fail, body, acts);

    const close = h('button', { class: 'btn', type: 'button', id: 'us-dev-close', onclick: () => dlg.close('cancel') }, t('common.close'));

    function draw(): void {
      dlg.setAttribute('aria-busy', busyDev != null || allBusy || (!data && !error) ? 'true' : 'false');
      if (data) {
        body.replaceChildren(deviceList({ devices: data.devices, signinInfo: data.signinInfo, mode: 'admin', busyId: busyDev, onSignOut: (d) => void signOutOne(d) }));
      } else if (error) {
        body.replaceChildren(h('div', { class: 'err', role: 'alert' }, h('p', null, t('users.devices.loadFailed', { reason: error })),
          h('button', {
            class: 'btn', type: 'button', id: 'us-dev-retry',
            onclick: () => {
              error = null;
              draw();
              void load();
            },
          }, t('common.retry'))));
      } else {
        body.replaceChildren(h('p', { class: 'us-dev-loading', role: 'status' }, t('common.loading')));
      }
      const any = data != null && signOutTargets(data.devices).length > 0;
      const allOut = h('button', {
        class: 'btn danger', type: 'button', id: 'us-dev-allout', disabled: allBusy || busyDev != null, onclick: () => void signOutAll(),
      }, t('users.devices.allOut'));
      acts.replaceChildren(...(any ? [allOut, close] : [close]));
    }

    async function load(): Promise<void> {
      try {
        data = await fetchUserDevices(u.id);
        error = null;
      } catch (e) {
        error = errorText(e);
      }
      if (!gone) draw();
    }

    async function signOutOne(d: Device): Promise<void> {
      if (busyDev != null || allBusy) return;
      const stop = d.state === 'expired';
      busyDev = d.id;
      fail.textContent = '';
      draw();
      try {
        data = await signOutUserDevice(u.id, d.id);
        changed();
        toast(t(stop ? 'devices.stop.done' : 'devices.signOut.done'));
      } catch (e) {
        fail.textContent = t('devices.signOut.failed', { reason: errorText(e) });
        data = null;
        void load();
      } finally {
        busyDev = null;
      }
      if (gone) return;
      draw();
      body.focus({ preventScroll: true });
    }

    async function signOutAll(): Promise<void> {
      if (busyDev != null || allBusy || !data) return;
      const yes = await ask({
        title: t('users.devices.allOut.confirmTitle', { name: u.username }),
        body: t('users.devices.allOut.confirmBody'),
        ok: t('devices.signOut.ok'),
        cancel: t('common.cancel'),
        danger: true,
      });
      if (!yes || gone || !data) return;
      const n = signOutTargets(data.devices).length;
      allBusy = true;
      fail.textContent = '';
      draw();
      try {
        data = await signOutUserDevice(u.id, null);
        changed();
        toast(tn('users.devices.allOut.done', n, { name: u.username }));
      } catch (e) {
        fail.textContent = t('devices.signOut.failed', { reason: errorText(e) });
        data = null;
        void load();
      } finally {
        allBusy = false;
      }
      if (gone) return;
      draw();
      body.focus({ preventScroll: true });
    }

    // Esc while a sign-out runs: wait for it
    dlg.addEventListener('cancel', (e) => {
      if (busyDev != null || allBusy) e.preventDefault();
    });
    dlg.addEventListener('close', () => {
      gone = true;
      dlg.remove();
      resolve();
    });
    draw();
    document.body.append(dlg);
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
    dlg.querySelector<HTMLElement>('#' + titleId)?.focus({ preventScroll: true });
    void load();
  });
}

/**
 * The devices icon (or, v3.1, the paper plane) of a row: opens the dialog, refreshes the list quietly afterwards when something
 * changed (guarded gives the focus back to the icon that opened it)
 */
async function openDevices(u: UserRow): Promise<void> {
  let changed = false;
  await guarded(() => devicesDialog(u, () => {
    changed = true;
  }));
  if (changed) quietRefresh();
}

function editUser(u: UserRow, lim: Limits): Promise<void> {
  return guarded(async () => {
    // (v0.8: "Manage banks" moved into the bank choice of the "Change" dialog; the stored flag is kept as it is here)
    const draft = { username: u.username, role: u.role, enabled: !u.disabled, canManageBanks: u.canManageBanks };
    const locked = lim.self || lim.lastAdmin;
    const name = field({
      id: 'us-edit-name', label: t('users.field.username'), value: u.username, hint: t('users.field.usernameHint'), inputmode: 'email', maxlength: 200,
      onInput: (v) => {
        draft.username = v;
      },
    });
    const enabled = h('input', {
      type: 'checkbox', id: 'us-edit-enabled', checked: draft.enabled, disabled: locked,
      onchange: () => {
        draft.enabled = enabled.checked;
      },
    });
    const content: Child = [
      name.el,
      roleChoice('us-edit-role', u.role, locked, (r) => {
        draft.role = r;
      }, locked ? 'us-edit-why' : undefined),
      h('label', { class: 'dlg-check us-check us-enabled' }, enabled,
        h('span', null, h('span', { class: 'dlg-check-l' }, t('users.field.enabled')), h('span', { class: 'dlg-check-h' }, t('users.field.enabledHint')))),
      locked ? h('p', { class: 'us-why', id: 'us-edit-why' }, lim.why) : h('p', { class: 'us-dlg-note' }, t('users.edit.signOutNote')),
    ];
    let saved: string | null = null;
    const ok = await formDialog({
      title: t('users.edit.title', { name: u.username }),
      content,
      ok: t('users.edit.save'),
      busy: t('users.edit.saving'),
      submit: async () => {
        const next = draft.username.trim();
        if (!usernameOk(next)) return t('users.check.username');
        // An unchanged legacy login (a plain name such as the default admin) may stay; a changed one must be an e-mail
        if (next !== u.username && !looksLikeEmail(next)) return t('users.check.email');
        const body = editChange(u, { ...draft, username: next });
        if (!body) {
          saved = t('users.edit.nothing');
          return null;
        }
        try {
          adopt(await updateUser(body));
          saved = t('users.edit.done', { name: next });
          return null;
        } catch (e) {
          refreshAfter(e);
          return errorText(e);
        }
      },
    });
    if (ok && saved) toast(saved);
    focusNext = `us-edit-${u.id}`;
    if (onUsersPage()) render();
  });
}

function resetPassword(u: UserRow): Promise<void> {
  return guarded(async () => {
    const draft = { password: '' };
    const pass = field({
      id: 'us-reset-pass', label: t('users.reset.field'), type: 'password', autocomplete: 'new-password', hint: t('users.field.passwordHint'),
      onInput: (v) => {
        draft.password = v;
      },
    });
    const ok = await formDialog({
      title: t('users.reset.title', { name: u.username }),
      body: t('users.reset.body', { name: u.username }),
      content: pass.el,
      ok: t('users.reset.ok'),
      busy: t('users.reset.busy'),
      submit: async () => {
        if (!passwordLengthOk(draft.password)) return t('auth.check.length');
        try {
          adopt(await resetUserPassword(u.id, draft.password));
          return null;
        } catch (e) {
          refreshAfter(e);
          return errorText(e);
        }
      },
    });
    if (ok) toast(t('users.reset.done', { name: u.username }));
    focusNext = `us-reset-${u.id}`;
    if (onUsersPage()) render();
  });
}

/**
 * The current bank list for a dialog: read afresh (an administrator may have imported or deleted a bank in another tab), or
 * the list in memory when that fails. Only the summaries are read, not the questions.
 */
async function currentBanks(): Promise<BankSummary[]> {
  try {
    return await fetchBanks();
  } catch {
    return S.banks;
  }
}

/** v3.5: the user's row read afresh (a bank imported meanwhile may have been added to it), or the one in memory when that fails */
async function currentRow(u: UserRow): Promise<UserRow> {
  const at = seq;
  try {
    const answer = await fetchUsers();
    // a newer list may have arrived meanwhile (this read may come back after the dialog gave up waiting for it)
    if (at === seq) {
      adopt(answer);
      // that late, the dialog may be closed already and nothing else draws the list
      if (!asking && onUsersPage() && pageKey() !== shownKey) render();
    }
    return answer.users.find((x) => x.id === u.id) ?? u;
  } catch {
    return u;
  }
}

/** The dialog waits this long for the current banks and row, then opens with the ones in memory */
const BANKS_READ_MS = 8000;
/** The row says it is busy only when the reads take longer than this (no flicker on a fast connection) */
const BUSY_AFTER_MS = 150;

/** `p`, or `fallback` when it takes longer than BANKS_READ_MS (neither of the two reads rejects) */
function within<T>(p: Promise<T>, fallback: () => T): Promise<T> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(fallback()), BANKS_READ_MS);
    void p.then((v) => {
      window.clearTimeout(timer);
      resolve(v);
    });
  });
}

/** The two reads of the bank dialog; a slow connection shows the row busy meanwhile */
async function readForBanks(row: UserRow): Promise<[BankSummary[], UserRow]> {
  const timer = window.setTimeout(() => {
    busyId = row.id;
    if (onUsersPage()) render();
  }, BUSY_AFTER_MS);
  try {
    return await Promise.all([within(currentBanks(), () => S.banks), within(currentRow(row), () => row)]);
  } finally {
    window.clearTimeout(timer);
    if (busyId === row.id) {
      busyId = null;
      if (onUsersPage()) render();
    }
  }
}

/**
 * "Change" in a plain user's bank line: the bank choice in a dialog (the chosen banks, whether later ones are included and,
 * v0.8, Manage banks). It opens with the focus on the first bank (never on Manage banks).
 */
function chooseBanks(row: UserRow): Promise<void> {
  return guarded(async () => {
    const [banks, u] = await readForBanks(row);
    if (!onUsersPage()) return;
    let draft = draftOf(u.banks, u.newBanks, u.canManageBanks, u.canDownloadBanks);
    const list = bankChecklist({
      id: 'us-bdlg', banks, disabled: false, role: u.role,
      get: () => draft,
      set: (d) => {
        draft = d;
      },
      noteOf: bankNoteFor(u),
    });
    let saved: string | null = null;
    const ok = await formDialog({
      title: t('users.banks.title', { name: u.username }),
      content: list.el,
      focus: list.first,
      ok: t('users.edit.save'),
      busy: t('users.edit.saving'),
      submit: async () => {
        const ch = accessChange(u, draft, banks);
        if (!ch.body) {
          saved = t('users.edit.nothing');
          return null;
        }
        try {
          adopt(await updateUser(ch.body));
          const kinds = [ch.banks, ch.manage, ch.download].filter(Boolean).length;
          saved = ch.banks || kinds > 1
            ? t('users.banks.done', { name: u.username })
            : ch.manage
              ? t(draft.manage ? 'users.banks.manageOn' : 'users.banks.manageOff', { name: u.username })
              : t(draft.download ? 'users.banks.downloadOn' : 'users.banks.downloadOff', { name: u.username });
          return null;
        } catch (e) {
          refreshAfter(e);
          // A ticked bank was deleted meanwhile (400): the page's bank names follow the server again
          if (e instanceof ApiError && e.status === 400) void refreshLibrary().catch(() => {});
          return errorText(e);
        }
      },
    });
    if (ok && saved) toast(saved);
    focusNext = `us-banks-${u.id}`;
    if (onUsersPage()) render();
  });
}

/**
 * v1.3: the sign-in info eye toggle (IP + approximate location, administrators only). Closing it hides the saved values and the
 * server records nothing new; nothing is deleted, but both directions ask first because they change what is recorded
 * and shown. Cancel changes nothing. The answer is the whole list, which carries the new state.
 */
async function setSignin(on: boolean): Promise<void> {
  if (asking || signinBusy || busyId != null) return;
  asking = true;
  try {
    const k = on ? 'users.signinInfo.on.ask' : 'users.signinInfo.off.ask';
    const yes = await ask({ title: t(`${k}.title` as MsgKey), body: t(`${k}.body` as MsgKey), ok: t(`${k}.ok` as MsgKey) });
    if (!yes) {
      document.getElementById('us-signin')?.focus({ preventScroll: true });
      return;
    }
  } finally {
    asking = false;
  }
  signinBusy = true;
  actionError = null;
  render();
  try {
    adopt(await setSigninInfo(on));
  } catch (e) {
    actionError = e;
  } finally {
    signinBusy = false;
  }
  if (onUsersPage()) render();
  document.getElementById('us-signin')?.focus({ preventScroll: true });
}

/** v1.3: clears every saved sign-in IP and location after a confirmation (it cannot be undone); works with the eye open or closed */
async function clearSignin(): Promise<void> {
  if (asking || signinBusy || busyId != null) return;
  asking = true;
  let done = false;
  try {
    const yes = await ask({ title: t('users.signinInfo.clear'), body: t('users.signinInfo.clear.ask'), ok: t('users.signinInfo.clear.ok'), danger: true });
    if (!yes) {
      refocus('us-signin-clear');
      return;
    }
    signinBusy = true;
    actionError = null;
    render();
    try {
      adopt(await clearSigninInfo());
      done = true;
    } catch (e) {
      actionError = e;
    }
  } finally {
    asking = false;
    signinBusy = false;
  }
  if (done) toast(t('users.signinInfo.clear.done'));
  if (onUsersPage()) render();
  document.getElementById('us-signin-clear')?.focus({ preventScroll: true });
}

function signinPanel(): HTMLElement | null {
  if (!users || loadError) return null;
  const state = signinInfo ? t('users.signinInfo') : t('users.signinInfo.hidden');
  return h('section', { class: 'panel us-signin-box', 'aria-labelledby': 'us-signin-t' },
    h('h2', { id: 'us-signin-t' }, t('users.signinInfo.title')),
    h('p', { class: 'us-signin-desc', id: 'us-signin-d' }, t('users.signinInfo.desc')),
    h('div', { class: 'us-signin-row' },
      // The eye is a persistent setting (aria-pressed): open eye = shown, slashed eye = hidden
      h('button', {
        class: 'us-eye' + (signinInfo ? ' on' : ''), id: 'us-signin', type: 'button', 'aria-pressed': String(signinInfo),
        'aria-describedby': 'us-signin-d', title: state, disabled: signinBusy, onclick: () => void setSignin(!signinInfo),
      },
      h('span', { class: 'us-eye-ico' }, miniIcon(signinInfo ? 'eye' : 'eyeOff', 'us-eye-svg')),
      // Visible status text (part of the button, hidden from assistive tech): the accessible name stays fixed, the state is aria-pressed
      h('span', { class: 'us-eye-txt', 'aria-hidden': 'true' },
        h('span', { class: 'us-eye-lbl' }, t('users.signinInfo.state.label')),
        h('span', { class: 'us-eye-val' }, signinInfo ? t('users.signinInfo.state.on') : t('users.signinInfo.state.off'))),
      h('span', { class: 'sr-only', id: 'us-signin-l' }, t('users.signinInfo.name'))),
      h('button', {
        class: 'btn danger us-signin-clear', id: 'us-signin-clear', type: 'button', disabled: signinBusy,
        'aria-label': t('users.signinInfo.clear.name'), title: t('users.signinInfo.clear.tip'), onclick: () => void clearSignin(),
      }, miniIcon('trash', 'us-del-svg'), h('span', null, t('users.signinInfo.clear')))),
    geoBlock());
}

// ---------------------------------------------------------------- v1.4: location source (Cloudflare headers / external lookup API)

/**
 * The state of the "Location source" block. The draft (form values, typed key, "remove key" flag, open states, last result)
 * lives here, so it survives every redraw of the page and the quiet re-read of the list (leaving the page or a new sign-in drops it); the inputs are rebuilt from it and the
 * focus is restored by id.
 */
const geo = {
  loaded: false,
  loading: false,
  /** ai-service cannot be reached: the form and the API radio are disabled, the Cloudflare radio works */
  noService: false,
  state: null as GeoState | null,
  form: null as GeoForm | null,
  /** The form holds edits that are not saved (a reload of the saved settings leaves it alone) */
  dirty: false,
  keyInput: '',
  keyCleared: false,
  /** `null` = automatic (open while the source is the external API) */
  cfgOpen: null as boolean | null,
  mapOpen: false,
  busy: null as null | 'test' | 'save' | 'enable' | 'cf' | 'delete',
  result: null as { kind: 'ok' | 'fail' | 'info'; text: string } | null,
  problem: null as GeoProblem | null,
  /** Bumped by geoReset: an answer from before is dropped */
  seq: 0,
};

const geoForm = (): GeoForm => (geo.form ??= blankForm(uiLang()));

function geoReset(): void {
  geo.loaded = false;
  geo.loading = false;
  geo.result = null;
  geo.problem = null;
  geo.busy = null;
  geo.form = null;
  geo.dirty = false;
  geo.keyInput = '';
  geo.keyCleared = false;
  geo.cfgOpen = null;
  geo.mapOpen = false;
  geo.seq += 1;
}

/** The text of a refused or failed geo call: the `ai.geo.*` texts by code, else the generic error text */
function geoErrorText(e: unknown): string {
  const code = e instanceof ApiError ? e.code : undefined;
  const k = codeText(code);
  return k ? t(k) : errorText(e);
}

/** A server refusal that names a field: the field is marked (aria-invalid) and focused */
function geoProblemOf(e: unknown): GeoProblem | null {
  if (!(e instanceof ApiError) || !e.field) return null;
  const k = codeText(e.code);
  return k ? { field: e.field, i18nKey: k } : null;
}

function geoFieldId(field: string): string {
  if (field === 'urlTemplate') return 'us-geo-url';
  if (field === 'keyHeaderName') return 'us-geo-hname';
  if (field === 'keyHeaderValue') return 'us-geo-hval';
  if (field === 'key') return 'us-geo-key';
  return `us-geo-m-${field.replace(/^mapping\./, '')}`;
}

async function loadGeo(): Promise<void> {
  if (geo.loading) return;
  geo.loading = true;
  const mine = geo.seq;
  try {
    const st = await fetchGeo();
    if (mine !== geo.seq) return;
    geo.state = st;
    geo.noService = false;
    if (st.settings && !geo.dirty) {
      geo.form = formFromSettings(st.settings);
      geo.keyCleared = false;
    }
  } catch (e) {
    if (mine !== geo.seq) return;
    geo.state = null;
    geo.noService = isServiceDown(e instanceof ApiError ? e : null);
    if (!geo.noService) geo.result = { kind: 'fail', text: geoErrorText(e) };
  } finally {
    if (mine === geo.seq) {
      geo.loading = false;
      geo.loaded = true;
    }
  }
  if (onUsersPage()) render();
}

/** A toggle by the person is remembered; the first automatic opening (source = API) is not */
function keepOpen(open: boolean): void {
  if (geo.cfgOpen !== null || open !== (geoSource === 'api')) geo.cfgOpen = open;
}

function geoPlaceText(p: GeoPlace): string {
  return placeText(placeLocation(p), countryNameIn(uiLang())) ?? '—';
}

/** Test (`save` false) or test and save (`save` true) the draft */
async function geoRun(save: boolean): Promise<void> {
  if (geo.busy || asking) return;
  const form = geoForm();
  const problem = checkDraft(form, { typed: geo.keyInput, saved: geo.state?.settings?.key.set === true, cleared: geo.keyCleared });
  if (problem) {
    geo.problem = problem;
    geo.result = { kind: 'fail', text: t(problem.i18nKey) };
    geo.cfgOpen = true;
    if (problem.field.startsWith('mapping.')) geo.mapOpen = true;
    focusNext = geoFieldId(problem.field);
    render();
    return;
  }
  geo.problem = null;
  geo.result = null;
  geo.busy = save ? 'save' : 'test';
  const body = draftBody(form, geo.keyInput, geo.keyCleared);
  render();
  try {
    if (save) {
      const a = await saveGeo(body);
      if (a.ok) {
        const st = geo.state;
        geo.state = { settings: a.settings, testIp: st?.testIp ?? '8.8.8.8', perMinute: st?.perMinute ?? 30, timeoutMs: st?.timeoutMs ?? 3000 };
        geo.form = formFromSettings(a.settings);
        geo.keyInput = '';
        geo.keyCleared = false;
        geo.dirty = false;
        geo.noService = false;
        geo.result = { kind: 'ok', text: t('users.geo.test.ok', { ip: st?.testIp ?? '8.8.8.8', place: geoPlaceText(a.place) }) };
        toast(t('users.geo.saved'));
      } else {
        const f = failureText(a.failure);
        geo.result = { kind: 'fail', text: t('users.geo.test.fail', { reason: t(f.key, f.params) }) };
      }
    } else {
      const a = await testGeo(body);
      if (a.ok) {
        geo.result = { kind: 'ok', text: t('users.geo.test.ok', { ip: a.testIp, place: geoPlaceText(a.place) }) };
      } else {
        const f = failureText(a.failure);
        geo.result = { kind: 'fail', text: t('users.geo.test.fail', { reason: t(f.key, f.params) }) };
      }
    }
  } catch (e) {
    geo.problem = geoProblemOf(e);
    geo.result = { kind: 'fail', text: geoErrorText(e) };
    if (geo.problem) focusNext = geoFieldId(geo.problem.field);
  } finally {
    geo.busy = null;
  }
  if (!focusNext) focusNext = save ? 'us-geo-save' : 'us-geo-test';
  if (onUsersPage()) render();
}

/** The API radio: switches to the saved external lookup; without saved settings it only points at the form */
async function geoPickApi(): Promise<void> {
  if (geo.busy || asking || geoSource === 'api') return;
  if (!geo.state?.settings) {
    geo.cfgOpen = true;
    geo.result = { kind: 'info', text: t('users.geo.needSave') };
    focusNext = 'us-geo-url';
    render();
    return;
  }
  geo.busy = 'enable';
  geo.result = null;
  render();
  let done = false;
  try {
    await enableGeo();
    adopt(await fetchUsers());
    done = true;
  } catch (e) {
    geo.result = { kind: 'fail', text: geoErrorText(e) };
  } finally {
    geo.busy = null;
  }
  if (done) toast(t('users.geo.toApi'));
  focusNext = 'us-geo-api';
  if (onUsersPage()) render();
}

/** The Cloudflare radio while the source is the external API: goes to the main service, so it works without ai-service */
async function geoPickCloudflare(): Promise<void> {
  if (geo.busy || asking || geoSource === 'cloudflare') return;
  geo.busy = 'cf';
  geo.result = null;
  render();
  let done = false;
  try {
    adopt(await setGeoSource('cloudflare'));
    done = true;
  } catch (e) {
    geo.result = { kind: 'fail', text: geoErrorText(e) };
  } finally {
    geo.busy = null;
  }
  if (done) toast(t('users.geo.toCf'));
  focusNext = 'us-geo-cf';
  if (onUsersPage()) render();
}

async function geoDelete(): Promise<void> {
  if (geo.busy || asking) return;
  asking = true;
  let done = false;
  try {
    const yes = await ask({ title: t('users.geo.delete'), body: t('users.geo.delete.ask'), ok: t('users.geo.delete'), danger: true });
    if (!yes) {
      refocus('us-geo-del');
      return;
    }
    geo.busy = 'delete';
    geo.result = null;
    render();
    try {
      await deleteGeo();
      geo.state = geo.state ? { ...geo.state, settings: null } : null;
      geo.form = blankForm(uiLang());
      geo.keyInput = '';
      geo.keyCleared = false;
      geo.dirty = false;
      adopt(await fetchUsers());
      done = true;
    } catch (e) {
      geo.result = { kind: 'fail', text: geoErrorText(e) };
    }
  } finally {
    asking = false;
    geo.busy = null;
  }
  if (done) toast(t('users.geo.delete.done'));
  focusNext = 'us-geo-cfg-sum';
  if (onUsersPage()) render();
}

function geoText(
  id: string, label: string, value: string, onInput: (v: string) => void,
  o: { hint?: string; disabled?: boolean; type?: string; placeholder?: string; invalid?: boolean; describedBy?: string; mono?: boolean } = {},
): HTMLElement {
  const hintId = o.hint ? `${id}-hint` : null;
  const input = h('input', {
    id, name: id, type: o.type ?? 'text', value, autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false',
    placeholder: o.placeholder ?? null, disabled: !!o.disabled, class: o.mono ? 'us-geo-mono' : null,
    'aria-invalid': o.invalid ? 'true' : null,
    'aria-describedby': [hintId, o.describedBy].filter(Boolean).join(' ') || null,
    oninput: () => {
      geo.dirty = true;
      geo.problem = null;
      onInput(input.value);
    },
  });
  return h('div', { class: 'fld us-geo-fld' }, h('label', { class: 'fld-l', for: id }, label), input, o.hint ? h('p', { class: 'fld-hint', id: hintId }, o.hint) : null);
}

function geoSourceBlock(): HTMLElement {
  const disabledAll = geo.busy != null || signinBusy;
  const radio = (id: string, value: GeoSource, label: string, on: () => void, disabled: boolean, hintId: string): HTMLElement =>
    h('label', { class: 'us-geo-opt' },
      h('input', {
        type: 'radio', name: 'us-geo-src', id, value, checked: geoSource === value, disabled, 'aria-describedby': hintId,
        onchange: (e: Event) => {
          if ((e.target as HTMLInputElement).checked) on();
        },
      }),
      h('span', null, label));
  return h('fieldset', { class: 'us-geo-src', id: 'us-geo-src' },
    h('legend', null, t('users.geo.title')),
    radio('us-geo-cf', 'cloudflare', t('users.geo.cf'), () => void geoPickCloudflare(), disabledAll, 'us-geo-cf-hint'),
    h('p', { class: 'us-geo-hint', id: 'us-geo-cf-hint' }, t('users.geo.cf.hint')),
    radio('us-geo-api', 'api', t('users.geo.api'), () => void geoPickApi(), disabledAll || geo.noService, 'us-geo-privacy'),
    h('p', { class: 'us-geo-hint', id: 'us-geo-privacy' }, t('users.geo.api.hint')));
}

function geoNote(): HTMLElement | null {
  const text = geo.noService ? t('users.geo.noService')
    : geoSource === 'api' && !aiServiceUp ? t('users.geo.paused')
      : !signinInfo ? t('users.geo.eyeOff') : null;
  return text ? h('p', { class: 'us-geo-note', role: 'note' }, text) : null;
}

/** scheme + host + port of a URL template (placeholders filled with dummies); null when it does not parse. */
function geoOrigin(template: string): string | null {
  try {
    const u = new URL(template.split('{ip}').join('203.0.113.5').split('{key}').join('k'));
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.protocol}//${u.hostname}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`;
  } catch {
    return null;
  }
}

/** A saved key never follows the form to another origin: show it as removed instead of silently keeping it. */
function geoKeyMoves(template: string): void {
  const saved = geo.state?.settings;
  if (!saved?.key.set || geo.keyInput !== '') return;
  if (geoOrigin(template) !== geoOrigin(saved.urlTemplate)) geo.keyCleared = true;
}

function geoConfig(): HTMLElement {
  const form = geoForm();
  const saved = geo.state?.settings ?? null;
  const frozen = geo.busy != null || geo.noService;
  const bad = (field: string): boolean => geo.problem?.field === field;
  const key = saved?.key;
  const keyHolder = geo.keyCleared ? t('users.geo.key.cleared')
    : key?.unreadable ? t('users.geo.key.unreadable')
      : key?.set ? (key.hint ? t('users.geo.key.set', { hint: key.hint }) : t('users.geo.key.setNoHint')) : '';
  const http = h('p', { class: 'us-geo-http', id: 'us-geo-http', role: 'note', hidden: !isInsecureHttp(form.urlTemplate) }, t('users.geo.http'));
  const url = geoText('us-geo-url', t('users.geo.url'), form.urlTemplate, (v) => {
    form.urlTemplate = v;
    http.hidden = !isInsecureHttp(v);
    geoKeyMoves(v);
  }, { hint: t('users.geo.url.hint'), disabled: frozen, invalid: bad('urlTemplate'), describedBy: 'us-geo-http', mono: true });
  const preset = h('select', {
    id: 'us-geo-preset', class: 'us-geo-preset', disabled: frozen,
    onchange: () => {
      geo.dirty = true;
      geo.problem = null;
      geo.form = presetDraft(preset.value as GeoPresetId, uiLang(), form);
      geoKeyMoves(geo.form.urlTemplate);
      focusNext = 'us-geo-preset';
      render();
    },
  }, GEO_PRESETS.map((p) => h('option', { value: p.id, selected: p.id === form.preset }, p.label ?? t('users.geo.preset.custom'))));
  const keyField = geoText('us-geo-key', t('users.geo.key'), geo.keyInput, (v) => {
    geo.keyInput = v;
    if (v !== '') geo.keyCleared = false;
  }, { type: 'password', placeholder: keyHolder, disabled: frozen, invalid: bad('key') });
  const keyClear = key?.set || geo.keyCleared
    ? h('button', {
      class: 'btn quiet us-geo-keyclear', id: 'us-geo-key-clear', type: 'button', disabled: frozen, 'aria-pressed': String(geo.keyCleared),
      onclick: () => {
        geo.dirty = true;
        geo.keyCleared = !geo.keyCleared;
        geo.keyInput = '';
        focusNext = 'us-geo-key-clear';
        render();
      },
    }, t('users.geo.key.clear'))
    : null;
  const inHdr = h('label', { class: 'us-geo-check' },
    h('input', {
      type: 'checkbox', id: 'us-geo-inhdr', checked: form.inHeader, disabled: frozen,
      onchange: (e: Event) => {
        geo.dirty = true;
        form.inHeader = (e.target as HTMLInputElement).checked;
        focusNext = 'us-geo-inhdr';
        render();
      },
    }),
    h('span', null, t('users.geo.inHeader')));
  const hdr = form.inHeader
    ? h('div', { class: 'us-geo-hdr' },
      geoText('us-geo-hname', t('users.geo.hname'), form.headerName, (v) => { form.headerName = v; }, { disabled: frozen, invalid: bad('keyHeaderName'), mono: true }),
      geoText('us-geo-hval', t('users.geo.hval'), form.headerValue, (v) => { form.headerValue = v; }, { disabled: frozen, invalid: bad('keyHeaderValue'), mono: true }))
    : null;
  const mapInputs = MAPPING_FIELDS.map((f) =>
    geoText(`us-geo-m-${f}`, t(`users.geo.map.${f}` as MsgKey), form.mapping[f], (v) => { form.mapping[f] = v; },
      { disabled: frozen, invalid: bad(`mapping.${f}`), mono: true }));
  const map = h('details', {
    class: 'us-geo-map', id: 'us-geo-map', open: geo.mapOpen,
    ontoggle: (e: Event) => { geo.mapOpen = (e.target as HTMLDetailsElement).open; },
  },
  h('summary', { id: 'us-geo-map-sum' }, t('users.geo.map')),
  h('p', { class: 'us-geo-hint' }, t('users.geo.map.hint')),
  h('div', { class: 'us-geo-maps' }, mapInputs));
  const result = h('p', { class: `us-geo-result ${geo.result?.kind ?? ''}`, id: 'us-geo-result', role: 'status', 'aria-live': 'polite' },
    geo.busy === 'test' || geo.busy === 'save' ? t('users.geo.testing') : (geo.result?.text ?? ''));
  const open = geo.cfgOpen ?? geoSource === 'api';
  return h('details', {
    class: 'us-geo-cfg', id: 'us-geo-cfg', open,
    ontoggle: (e: Event) => keepOpen((e.target as HTMLDetailsElement).open),
  },
  h('summary', { id: 'us-geo-cfg-sum' }, t('users.geo.cfg')),
  h('div', { class: 'fld us-geo-fld' }, h('label', { class: 'fld-l', for: 'us-geo-preset' }, t('users.geo.preset')), preset),
  url, http,
  h('div', { class: 'us-geo-keyrow' }, keyField, keyClear),
  inHdr, hdr, map,
  h('div', { class: 'us-geo-acts' },
    h('button', { class: 'btn', id: 'us-geo-test', type: 'button', disabled: frozen, onclick: () => void geoRun(false) }, t('users.geo.test')),
    h('button', { class: 'btn primary', id: 'us-geo-save', type: 'button', disabled: frozen, onclick: () => void geoRun(true) }, t('users.geo.save')),
    saved ? h('button', { class: 'btn danger', id: 'us-geo-del', type: 'button', disabled: frozen, onclick: () => void geoDelete() }, t('users.geo.delete')) : null),
  result);
}

function geoBlock(): HTMLElement {
  return h('div', { class: 'us-geo', id: 'us-geo' }, geoSourceBlock(), geoNote(), geoConfig());
}

/** The focused geo control (id and text selection), to give the focus back after the page is redrawn */
function geoFocus(): { id: string; start: number | null; end: number | null } | null {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !el.id.startsWith('us-geo')) return null;
  const input = el instanceof HTMLInputElement && el.type !== 'checkbox' && el.type !== 'radio' ? el : null;
  let start: number | null = null;
  let end: number | null = null;
  try {
    start = input?.selectionStart ?? null;
    end = input?.selectionEnd ?? null;
  } catch {
    start = end = null;
  }
  return { id: el.id, start, end };
}

function geoRestoreFocus(root: HTMLElement, f: ReturnType<typeof geoFocus>): void {
  if (!f) return;
  queueMicrotask(() => {
    const el = root.isConnected ? document.getElementById(f.id) : null;
    if (!el || document.activeElement === el) return;
    el.focus({ preventScroll: true });
    if (el instanceof HTMLInputElement && f.start != null && f.end != null) {
      try {
        el.setSelectionRange(f.start, f.end);
      } catch {
        // checkbox / radio: no selection
      }
    }
  });
}

function sortSelect(): HTMLElement {
  return h('label', { class: 'us-sort' },
    h('span', null, t('users.sort')),
    h('select', {
      id: 'us-sort', onchange: (e: Event) => {
        const v = viewSort({ query: searchText, sort: sortBy, page: listPage }, (e.target as HTMLSelectElement).value as UserSort);
        sortBy = v.sort;
        listPage = v.page;
        render();
        document.getElementById('us-sort')?.focus({ preventScroll: true });
      },
    }, USER_SORTS.map((k) => h('option', { value: k, selected: k === sortBy }, t(`users.sort.${k}`)))));
}

function toggleDisabled(u: UserRow): Promise<void> {
  return guarded(async () => {
    if (!u.disabled && !(await ask({
      title: t('users.disable.title', { name: u.username }), body: t('users.disable.body', { name: u.username }),
      ok: t('users.disable.ok'), danger: true,
    }))) return;
    await change(u, () => updateUser({ id: u.id, disabled: !u.disabled }), t(u.disabled ? 'users.enabled' : 'users.disabled', { name: u.username }),
      `us-toggle-${u.id}`);
  });
}

/**
 * v0.8: the AI+ service switch of a plain user's row. No confirmation either way: switching it off keeps the user's chats
 * and memories (they can still read and delete them), and stops an answer being written for them. Round 2: the switch
 * keeps its old position until the server answered; "on" / "off" is said only after a 200 (change()).
 */
function setAi(u: UserRow, on: boolean): Promise<void> {
  return change(u, async () => {
    const answer = await updateUser({ id: u.id, ai: on });
    void refreshAi(true);
    return answer;
  }, t(on ? 'users.ai.done.on' : 'users.ai.done.off', { name: u.username }), `us-ai-${u.id}`);
}

function unlock(u: UserRow, locked: boolean): Promise<void> {
  // No confirmation: unlocking only gives the user their five tries back (a running lock ends, or the next one moves away)
  return change(u, () => unlockUser(u.id), t(locked ? 'users.unlocked' : 'users.triesReset', { name: u.username }), `us-unlock-${u.id}`);
}

function removeUser(u: UserRow): Promise<void> {
  return guarded(async () => {
    // The banks the user imported are not deleted: the server gives them to the administrator who deletes the user
    const owned = ownedBankNames(u, S.banks);
    // (v0.7) Either "the question banks are not affected" in the same paragraph, or, for a user who imported banks, a second
    // paragraph saying they move to you: never both, they would contradict each other
    // (v0.7) Exams and practice sessions are both study records: the count covers both
    const body = t('users.delete.body', { n: u.records });
    const text = u.ownedBanks.length
      ? [body, tn('users.delete.banks', u.ownedBanks.length, {
        name: u.username, names: (owned.length ? owned : [t('common.unknownBank')]).join(t('common.listSep')),
      })].join('\n')
      : body + (uiLang() === 'en' ? ' ' : '') + t('users.delete.noBanks');
    if (!(await ask({
      title: t('users.delete.title', { name: u.username }),
      body: text,
      ok: t('users.delete.ok'), danger: true,
    }))) return;
    await change(u, () => deleteUser(u.id), t('users.deleted', { name: u.username }), `us-delete-${u.id}`);
  });
}

// ---------------------------------------------------------------- list

/**
 * One icon action of a row (US-1): named with the user (tip on a mouse device, tap-and-hold on touch). `reason`: the action is
 * not available for a rule the administrator must be able to read (your own account, the last administrator): the button is
 * greyed (aria-disabled), its tip says why and a tap shows it as a toast. `blocked`: a change of the list runs (really disabled).
 */
function act(id: string, ic: MiniIcon, aria: string, blocked: boolean, reason: string | null, onclick: () => void, danger = false, attrs?: Record<string, string>): HTMLElement {
  const tone = danger ? 'danger' : 'default';
  if (reason) {
    const b = iconButton({ icon: ic, label: aria, tone });
    b.id = id;
    for (const [k, v] of Object.entries(attrs ?? {})) b.setAttribute(k, v);
    return withReason(b, reason);
  }
  const b = iconButton({ icon: ic, label: aria, tone, onClick: onclick });
  b.id = id;
  for (const [k, v] of Object.entries(attrs ?? {})) b.setAttribute(k, v);
  b.disabled = blocked;
  return b;
}

/**
 * The row's question-bank control (v2.8, owner: a small database icon in the icon group like the other actions, no full-width
 * row): its tip and accessible name say whose banks it changes plus the summary the old row showed (the chosen banks counted
 * and named, whether later imports are added, a bank manager's own uploads), so no information is lost; the same summary stays
 * in a visually hidden #us-access-<id>. It opens the bank dialog (US-4). An administrator sees every bank: the icon is greyed
 * with the reason as its tip.
 */
/** v3.1 (owner): the small green check on the bank icon of anyone who may manage question banks (administrators always may) */
function markManager(el: HTMLElement): void {
  const btn = el.classList.contains('ibtn') ? el : el.querySelector<HTMLElement>('.ibtn');
  if (!btn) return;
  btn.classList.add('us-bank-mgr');
  btn.append(h('span', { class: 'us-mgr-check', 'aria-hidden': 'true' }, miniIcon('check')));
}

/**
 * v3.1 (owner): the paper plane of a row, shown only while the notification feature is on and its data arrived. A small green
 * check in its corner (like the bank manager's bank icon) when the user has notifications working on at least one device; its tip says how many devices. It opens the device dialog.
 * A failed read of the data leaves the icon out and never breaks the list.
 */
function planeIcon(u: UserRow, blocked: boolean): HTMLElement[] {
  if (!pushData || !pushData.enabled || !pushFeatureOn()) return [];
  const st = planeState(pushData.users.find((r) => r.id === u.id));
  const label = tn(st.key, st.count, { k: st.k, n: st.n, name: u.username });
  const el = act(`us-push-${u.id}`, 'plane', label, blocked, null, () => void openDevices(u));
  el.classList.add('us-plane', st.tone === 'on' ? 'on' : 'off');
  // (owner) "on" is the plain plane with the small green check in its corner, exactly like a bank manager's bank icon
  if (st.tone === 'on') markManager(el);
  return [el];
}

function bankIcon(u: UserRow, blocked: boolean): HTMLElement[] {
  if (u.role !== 'user') {
    const el = act(`us-banks-${u.id}`, 'database', t('users.act.banksAria', { name: u.username }), blocked, t('users.tip.adminBanks'), () => undefined);
    markManager(el);
    return [el];
  }
  const v = accessView(u, S.banks);
  if (v.kind === 'admin') return [];
  const sep = t('common.listSep');
  const main = v.kind === 'all' ? t('users.banks.all')
    : v.kind === 'some' ? t(v.later ? 'users.banks.someLater' : 'users.banks.some', { n: v.names.length, names: v.names.join(sep) })
      : t(v.later ? 'users.banks.noneLater' : 'users.banks.none');
  const end = uiLang() === 'en' ? '. ' : '。';
  const base = v.own.length ? main + end + t('users.banks.own', { names: v.own.join(sep) }) : main;
  // v3.1 (owner): a user who may manage question banks gets the green check (markManager); the tip says it too
  const summary = u.canManageBanks ? base + end + t('users.tag.manager') : base;
  const btn = act(`us-banks-${u.id}`, 'database', t('users.act.banksTip', { name: u.username, summary }), blocked, null, () => void chooseBanks(u));
  if (u.canManageBanks) markManager(btn);
  return [
    btn,
    h('span', { class: 'sr-only', id: `us-access-${u.id}`, 'aria-hidden': 'true' }, summary),
  ];
}

/**
 * v0.8: the AI+ switch of a plain user, in the action row at its left (US-3: never under a button, so no two tap areas share
 * ground); administrators always have AI while AI+ is available (no switch, no sentence). Round 2: nothing while AI+ is not
 * available (the stored switch is kept).
 */
function aiSwitch(u: UserRow, blocked: boolean): HTMLElement | null {
  if (aiLineKind(aiAvailable, u.role) !== 'switch') return null;
  return h('div', { class: 'us-ailine' },
    h('span', { class: 'us-ai-l', 'aria-hidden': 'true' },
      h('span', { class: 'l-full' }, t('users.field.ai')), h('span', { class: 'l-short' }, t('users.field.aiShort'))),
    miniSwitch({
      id: `us-ai-${u.id}`, checked: u.ai, label: t('users.ai.aria', { name: u.username }), disabled: blocked,
      onToggle: (on) => void setAi(u, on),
    }));
}

/**
 * v0.8: the badge in a row (round 2, domain/badge-state.ts): bright while the user can use AI now; dark, with the reason
 * in a tooltip, for a plain user with the AI+ service whose AI+ function is suspended or while AI+ is not available; none
 * without the service (and for an administrator while AI+ is not available). Shown whether or not the switch is.
 */
function rowBadge(u: UserRow): HTMLElement | null {
  const why = serviceReason(S.aiService);
  return aiBadge(badgeState({
    role: u.role, service: u.ai, suspended: u.aiSuspended, available: aiAvailable, ...(why ? { unavailableReason: why } : {}),
  }), { admin: true });
}

/** The users whose full last-active user agent is shown (kept across re-renders and the poller) */
const uaOpen = new Set<number>();

/**
 * v1.4 (owner): the last active device line, the same deviceLabel() text as the System log, with a small toggle (the log's
 * "full device information" wording) that shows the whole user agent under the line, like the log's expanded detail.
 */
function deviceFact(u: UserRow, line: (...parts: Array<string | HTMLElement>) => HTMLElement): HTMLElement {
  const ua = u.lastActiveUa ?? '';
  const id = `us-ua-${u.id}`;
  const detail = h('dl', { class: 'us-ua', id, hidden: !uaOpen.has(u.id) },
    h('dt', null, t('act.detail.ua')), h('dd', null, ua));
  const btn = h('button', {
    type: 'button', id: `us-ua-btn-${u.id}`, class: 'us-ua-btn', 'aria-expanded': String(uaOpen.has(u.id)), 'aria-controls': id,
    onclick: () => {
      const open = !uaOpen.has(u.id);
      if (open) uaOpen.add(u.id);
      else uaOpen.delete(u.id);
      btn.setAttribute('aria-expanded', String(open));
      detail.hidden = !open;
    },
  }, t('act.detail.ua'));
  return h('div', { class: 'us-dev' }, line(t('users.fact.activeDevice'), deviceLabel(ua) ?? '', ' ', btn), detail);
}

/**
 * The facts of a row, one per line (phones and desktop alike), in the order of domain/user-admin.ts factPlan: last sign-in, its
 * IP and place (only while the switch is on and the answer has an IP; an IP without a place says the place is unknown), last
 * active, its IP and place, the last active device (also while the switch is off) and the number of saved records.
 */
function factLines(u: UserRow): HTMLElement {
  const line = (...parts: Array<string | HTMLElement>): HTMLElement => h('p', { class: 'us-meta' }, parts);
  const name = countryNameIn(uiLang());
  const lines = factPlan(u, signinInfo).map((kind): HTMLElement => {
    switch (kind) {
      case 'lastLogin': return line(u.lastLoginAt ? t('users.meta.lastLogin', { at: fullAt(u.lastLoginAt) }) : t('users.meta.never'));
      case 'loginIp': return line(t('users.fact.loginIp'), h('span', { class: 'us-ip' }, u.lastLoginIp ?? ''));
      case 'loginPlace': return line(t('users.fact.loginPlace'), placeText(u.lastLoginLocation, name) ?? t('users.fact.placeUnknown'));
      case 'lastActive': return line(u.lastActiveAt ? t('users.fact.lastActive', { at: fullAt(u.lastActiveAt) }) : t('users.fact.neverActive'));
      case 'activeIp': return line(t('users.fact.activeIp'), h('span', { class: 'us-ip' }, u.lastActiveIp ?? ''));
      case 'activePlace': return line(t('users.fact.activePlace'), placeText(u.lastActiveLocation, name) ?? t('users.fact.placeUnknown'));
      case 'activeDevice': return deviceFact(u, line);
      case 'records': return line(t('users.fact.records', { n: u.records }));
    }
  });
  return h('div', { class: 'us-facts' }, lines);
}

function userRow(u: UserRow, list: readonly UserRow[]): HTMLElement {
  const lim = limitsOf(u, list);
  const busy = busyId === u.id;
  const blocked = busyId != null;
  const left = lockLeft(u);
  const lock = lockView(u.lock, left);
  const locked = lock.state === 'locked';
  // The lock's full explanation is an (i) tip next to its tag (US-10); the Unlock button is described by it
  const note = lockNote(u.lock, lock, {
    name: u.username, enabled: !u.disabled, mayHaveKnownBrowsers: u.lastLoginAt != null && !u.mustChangePassword,
  }).map((p) => (p.n == null ? t(p.key, p.params) : tn(p.key, p.n, p.params))).join(uiLang() === 'en' ? ' ' : '');
  const noteId = `us-locknote-${u.id}`;
  const lockTip = note ? infoTip(noteId, t('users.lock.aboutAria', { name: u.username }), note, 'us-tip') : null;
  // The reason some actions are greyed (your own account, the last administrator): one (i) tip on the row (US-2)
  const whyTip = lim.why ? infoTip(`us-why-${u.id}`, t('users.why.aboutAria', { name: u.username }), lim.why, 'us-tip') : null;
  const tags = [
    // The default tags (plain user, normal) are not drawn: only what differs from the usual (US-2)
    u.role === 'admin' ? h('span', { class: 'tag b' }, roleName(u.role)) : null,
    lim.self ? h('span', { class: 'tag k' }, t('users.you')) : null,
    u.disabled ? h('span', { class: 'tag r' }, t('users.status.disabled')) : null,
    locked && u.lock?.until
      ? h('span', { class: 'tag r us-lock', id: `us-lock-${u.id}` }, t('users.status.lockedUntil', { at: lockUntilLabel(u.lock.until, u.lock.retryAfter), n: u.lock.round }))
      : null,
    // Past round 1 without a running lock: how many tries are left before the next (longer) lock
    lock.state === 'tries' ? h('span', { class: 'tag k' }, tn('users.status.tries', lock.triesLeft)) : null,
    lockTip?.el ?? null,
    !u.disabled && u.mustChangePassword ? h('span', { class: 'tag k' }, t('users.status.mustChange')) : null,
    // v0.6.5: a plain user who may import and manage their own question banks (administrators always may)
    u.role === 'user' && u.canManageBanks ? h('span', { class: 'tag b' }, t('users.tag.manager')) : null,
    u.online ? h('span', { class: 'tag g us-online' }, t('users.online')) : null,
    rowBadge(u),
    // US-9: a paused AI+ function links to the users tab of AI settings (the two-switch model stays)
    aiAvailable && u.role === 'user' && u.ai && u.aiSuspended
      ? h('a', { class: 'tag k us-ai-paused', id: `us-ai-paused-${u.id}`, href: `#/ai-settings?tab=users&user=${u.id}` }, t('users.ai.pausedGo'))
      : null,
    whyTip?.el ?? null,
  ];
  const unlockBtn = lock.unlock
    ? iconButton({
      icon: 'unlock', label: t(locked ? 'users.act.unlockAria' : 'users.act.unlockTriesAria', { name: u.username }),
      describedBy: lockTip ? noteId : undefined, onClick: () => void unlock(u, locked),
    })
    : null;
  if (unlockBtn) {
    unlockBtn.id = `us-unlock-${u.id}`;
    unlockBtn.disabled = blocked;
  }
  const toggleRule = lim.self || lim.lastAdmin ? lim.why : null;
  return h('li', {
    class: 'us-row' + (u.disabled ? ' off' : '') + (u.id === newRowId && !newRowShown ? ' us-new' : ''),
    'aria-busy': busy ? 'true' : null, 'data-name': u.username.toLowerCase(),
  },
  icon(ICONS.user, 'ico us-ico'),
  h('div', { class: 'us-main' },
    h('div', { class: 'us-line' },
      h('h3', { class: 'us-name', id: `us-name-${u.id}`, tabindex: '-1', title: u.username }, u.username),
      h('span', { class: 'us-tags' }, tags)),
    // v2.6: the display name the user chose, as a muted second line (the login above stays what the person signs in with)
    u.displayName ? h('p', { class: 'us-disp', title: u.displayName }, u.displayName) : h('p', { class: 'us-disp none' }, t('users.display.unset')),
    factLines(u)),
  h('div', { class: 'us-acts' },
    aiSwitch(u, blocked),
    h('div', { class: 'us-icons' },
      busy ? h('span', { class: 'us-busy', role: 'status' }, t('users.act.busy')) : null,
      act(`us-records-${u.id}`, 'book', t('users.act.recordsAria', { name: u.username }), blocked, u.records === 0 ? t('users.act.recordsNone') : null,
        () => navigate({ name: 'userRecords', user: u.id }), false, { 'data-user-rec': String(u.id) }),
      ...bankIcon(u, blocked),
      act(`us-devices-${u.id}`, 'devices', t('users.act.devicesAria', { name: u.username, n: u.devices ?? 0 }), blocked, null, () => void openDevices(u)),
      ...planeIcon(u, blocked),
      act(`us-edit-${u.id}`, 'pencil', t('users.act.editAria', { name: u.username }), blocked, null, () => void editUser(u, lim)),
      act(`us-reset-${u.id}`, 'keyRound', t('users.act.resetAria', { name: u.username }), blocked, lim.self ? lim.why : null, () => void resetPassword(u)),
      u.disabled
        ? act(`us-toggle-${u.id}`, 'userOn', t('users.act.enableAria', { name: u.username }), blocked, null, () => void toggleDisabled(u))
        : act(`us-toggle-${u.id}`, 'userOff', t('users.act.disableAria', { name: u.username }), blocked, toggleRule, () => void toggleDisabled(u)),
      unlockBtn,
      act(`us-delete-${u.id}`, 'trash', t('users.act.deleteAria', { name: u.username }), blocked, toggleRule, () => void removeUser(u), true))));
}

function addButton(list: UsersList['users'] | null): HTMLElement {
  // The same build as "New chat" on the AI Chat page: a .btn with a 16 px plus icon and the label
  const b = h('button', {
    class: 'btn us-addbtn', id: 'us-add-btn', type: 'button', disabled: !list,
    onclick: () => {
      add.open = true;
      focusNext = 'us-add-name';
      render();
    },
  }, miniIcon('plus', 'us-add-svg'), h('span', null, t('users.add')));
  return b;
}

function listPanel(): HTMLElement {
  const list = users;
  // the plane icons' data; skipped while the feature is off, and a failure is silent (pushData stays as it was)
  if (pushWanted && !pushLoading && pushFeatureOn()) void loadPush();
  const lead = infoTip('us-lead-tip', t('users.lead.aria'), t('users.lead'), 'us-tip');
  const head = h('div', { class: 'us-head' },
    h('h2', { id: 'us-list-h', tabindex: '-1' }, t('users.list.title'), list ? h('span', { class: 'us-count' }, tn('users.count', list.length)) : null, lead.el),
    list && list.length > 1 ? sortSelect() : null,
    add.open ? null : addButton(list));

  let body: Child;
  if (!list) {
    body = loadError
      ? h('div', { class: 'err', role: 'alert' },
        h('p', null, t('users.err.load', { reason: errorText(loadError) })),
        h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => void load() }, t('common.retry'))))
      : h('p', { class: 'dim', role: 'status' }, t('common.loading'));
  } else {
    const rows = h('ul', { class: 'us-rows' });
    const none = h('p', { class: 'empty us-nomatch', role: 'status', hidden: true }, t('users.search.none'));
    const pagerHost = h('div', { class: 'us-pagerhost' });
    // v2.6: search and order work across ALL users, then 10 per page (5 on phones). Typing redraws only the rows and the pager, so the
    // search field keeps its focus; the shared pager (always drawn) keeps the focus on the pressed control
    const paint = (): void => {
      // the search only applies while its box is there (a list that shrank to SEARCH_FROM or fewer has no box to clear it)
      const all = users ?? list;
      const r = pageUsers(all, { query: all.length > SEARCH_FROM ? searchText : '', sort: sortBy, page: listPage }, pageSize());
      listPage = r.page;
      rows.replaceChildren(...r.items.map((u) => userRow(u, all)));
      none.hidden = r.total > 0;
      pagerHost.replaceChildren(pager({
        id: 'us', page: r.page, pages: r.pages, scrollTarget: rows, preventScroll: true,
        onGo: (p) => {
          listPage = p;
          paint();
        },
      }));
    };
    paint();
    const search = list.length > SEARCH_FROM
      ? h('input', {
        type: 'search', class: 'us-search', id: 'us-search', value: searchText, placeholder: t('users.search'), 'aria-label': t('users.search'),
        autocomplete: 'off', spellcheck: 'false',
        oninput: (e: Event) => {
          const v = viewQuery({ query: searchText, sort: sortBy, page: listPage }, (e.target as HTMLInputElement).value);
          searchText = v.query;
          listPage = v.page;
          paint();
        },
      })
      : null;
    body = [search, rows, none, pagerHost];
  }
  return h('section', { class: 'panel us-list', 'aria-labelledby': 'us-list-h', 'aria-busy': loading && !list ? 'true' : null },
    head,
    add.open ? addForm() : null,
    actionError ? h('div', { class: 'err', role: 'alert' }, h('p', null, t('users.err.action', { reason: errorText(actionError) }))) : null,
    body);
}

/**
 * One short line while the AI+ switches are hidden (AI+ not available): it says why. Only administrators reach this page,
 * so it may name ai-service. Nothing before the first list answer (aiAvailable is not known yet) or while the list failed.
 */
function aiHiddenNote(): HTMLElement | null {
  if (aiAvailable || !users || loadError) return null;
  const disconnected = aiStatus().state === 'unavailable';
  return h('p', { class: 'us-ainote', id: 'us-ainote', role: 'note' }, t(disconnected ? 'users.ai.hiddenDisconnected' : 'users.ai.hidden'));
}

/**
 * Back from a user's records (all modes, no history effect): once the list has rows, scroll to where it was and focus that
 * user's records icon. Both are kept until used (a draw before the rows arrive does nothing); a scroll by the user drops them.
 */
function restoreAfterRecords(root: HTMLElement): void {
  if (usersY == null && returnUser == null) return;
  if (userTabOfHash(window.location.hash) !== 'users' || !users || users.length === 0) return;
  const y = usersY;
  const uid = returnUser;
  usersY = null;
  returnUser = null;
  window.removeEventListener('wheel', dropUsersY);
  window.removeEventListener('touchmove', dropUsersY);
  requestAnimationFrame(() => {
    // a redraw before this frame (a background refresh) replaced the page: the state is used up, so it acts on the new one
    const page = root.isConnected ? root : document.querySelector<HTMLElement>('#main .page-users');
    if (!page || userTabOfHash(window.location.hash) !== 'users') return;
    if (y != null && y > 0) window.scrollTo(0, y);
    if (uid != null) page.querySelector<HTMLElement>(`[data-user-rec="${uid}"]`)?.focus({ preventScroll: true });
  });
}

/** US-8: scroll the new user's row into view, highlight it for 2 s (CSS) and focus its name; once per created user */
function showNewRow(root: HTMLElement): void {
  const id = newRowId;
  if (id == null || newRowShown) return;
  newRowShown = true;
  queueMicrotask(() => {
    const name = root.isConnected ? document.getElementById(`us-name-${id}`) : null;
    if (!name) return;
    const topH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0;
    const y = name.getBoundingClientRect().top + window.scrollY - topH - 72;
    scrollToY(Math.max(0, y), true);
    name.focus({ preventScroll: true });
    window.setTimeout(() => {
      document.querySelector('.us-new')?.classList.remove('us-new');
      if (newRowId === id) newRowId = null;
    }, 2000);
  });
}

// ---------------------------------------------------------------- v3.1: the notification tab

/** Reads the notification data into memory; the caller draws it */
async function readPush(): Promise<void> {
  pushWanted = false;
  pushLoading = true;
  const mine = ++pushSeq;
  try {
    const answer = await fetchPushUsers();
    if (mine !== pushSeq) return;
    pushData = answer;
    pushError = null;
  } catch (e) {
    if (mine !== pushSeq) return;
    pushError = e;
  } finally {
    if (mine === pushSeq) pushLoading = false;
  }
}

async function loadPush(): Promise<void> {
  await readPush();
  if (onUsersPage() && pageKey() !== shownKey) render();
}

/**
 * One of the two switches. The server enforces the rules (the "require" switch needs the feature; turning the feature off turns
 * "require" off too); its answer carries both values, and the users' data (the row planes) is read again because the effective
 * account setting of every user changed with them.
 */
async function savePush(change: PushSettingsBody, focusId: string): Promise<void> {
  if (pushBusy || !pushData) return;
  pushBusy = true;
  render();
  try {
    const r = await setPushSettings(change);
    // a read still running is older than this answer: drop it (and free the next read, which would otherwise wait forever)
    pushSeq += 1;
    pushLoading = false;
    pushData = { ...pushData, enabled: r.enabled, required: r.required, ...(r.kinds ? { kinds: r.kinds } : {}) };
    pushWanted = true;
    // This administrator's own pages (Settings, the Home guide) follow at once, not only at the next session check
    notePushSwitches(r);
  } catch (e) {
    toast(t('users.push.failed', { reason: errorText(e) }), 6000);
  } finally {
    pushBusy = false;
  }
  if (onUsersPage()) render();
  document.getElementById(focusId)?.focus({ preventScroll: true });
}

/**
 * One of the two switches, built like the sign-in tab's eye (owner: "like Sign-in IP and location"): a pressable icon button
 * (aria-pressed) whose disc is green with a white glyph when on and grey when off, with "Status / On" beside it. `blocked`
 * greys it (aria-disabled, still focusable so the note is read) and a tap does nothing.
 */
function pushSwitch(o: {
  id: string; label: MsgKey; desc: MsgKey; on: boolean; icon: MiniIcon; blocked: boolean; note: MsgKey | null; next: (v: boolean) => void;
}): HTMLElement {
  const described = o.note ? `${o.id}-d ${o.id}-n` : `${o.id}-d`;
  return h('div', { class: 'us-push-sw' },
    h('h3', { class: 'us-push-l', id: `${o.id}-l` }, t(o.label)),
    h('button', {
      class: 'us-eye' + (o.on ? ' on' : ''), id: o.id, type: 'button', 'aria-pressed': String(o.on), 'aria-labelledby': `${o.id}-l`,
      'aria-describedby': described, 'aria-disabled': o.blocked ? 'true' : null, disabled: pushBusy,
      title: o.blocked && o.note ? t(o.note) : null,
      onclick: () => {
        if (!o.blocked) o.next(!o.on);
      },
    },
    h('span', { class: 'us-eye-ico' }, miniIcon(o.icon, 'us-eye-svg')),
    // Visible status text (hidden from assistive tech: the name is the label, the state is aria-pressed)
    h('span', { class: 'us-eye-txt', 'aria-hidden': 'true' },
      h('span', { class: 'us-eye-lbl' }, t('users.push.state')),
      h('span', { class: 'us-eye-val' }, t(o.on ? 'users.push.on' : 'users.push.off')))),
    h('p', { class: 'us-push-d', id: `${o.id}-d` }, t(o.desc)),
    o.note ? h('p', { class: 'us-push-note', id: `${o.id}-n` }, t(o.note)) : null);
}

/**
 * v3.2: one row of the "Notification types" card: the name with the same small switch as a row's AI+ switch (blue when on),
 * and under it the sending window "from ~ to" (two hour selects, always shown; greyed while the kind or the feature is off).
 * The test notification: switch on and greyed, with a lock and "always on, all day".
 */
function kindRow(id: PushKindId | 'test', d: PushUsersResponse): HTMLElement {
  const locked = id === 'test';
  const cardOff = !d.enabled;
  const cur = id === 'test' ? { enabled: true, from: 0, to: 24 } : kindView(id, d.kinds?.[id]);
  const blocked = locked || cardOff;
  const rid = `us-kind-${id}`;
  const name = t(`users.kinds.${id}` as MsgKey);
  const head = h('div', { class: 'us-kind-head' },
    h('span', { class: 'us-kind-l', id: `${rid}-l` }, name),
    miniSwitch({
      id: `${rid}-sw`, checked: cur.enabled, labelledBy: `${rid}-l`, describedBy: locked ? `${rid}-n` : undefined,
      blocked, disabled: pushBusy,
      onToggle: (on) => {
        if (id !== 'test') void savePush({ kinds: { [id]: { enabled: on } } }, `${rid}-sw`);
      },
    }));
  if (id === 'test') {
    return h('div', { class: 'us-kind locked', id: rid }, head,
      h('p', { class: 'us-kind-n', id: `${rid}-n` }, miniIcon('lock', 'us-kind-lock'), t('users.kinds.alwaysOn')));
  }
  const dis = blocked || !cur.enabled || pushBusy;
  // The other bound is not offered (equal hours are not a window); the server refuses them too
  const hours = (side: 'from' | 'to'): HTMLElement => h('select', {
    id: `${rid}-${side}`, class: 'us-kind-hour', disabled: dis, 'aria-label': t(side === 'from' ? 'users.kinds.from' : 'users.kinds.to', { kind: name }),
    onchange: (e: Event) => {
      const body = windowChange(cur, side, Number((e.target as HTMLSelectElement).value));
      if (body) void savePush({ kinds: { [id]: body } }, `${rid}-${side}`);
      else render();
    },
  }, ...(side === 'from' ? FROM_HOURS : TO_HOURS).filter((n) => n !== (side === 'from' ? cur.to : cur.from))
    .map((n) => h('option', { value: String(n), selected: n === (side === 'from' ? cur.from : cur.to) }, hourLabel(n))));
  const tag = windowIsAllDay(cur.from, cur.to) ? 'users.kinds.allDay' : windowWraps(cur.from, cur.to) ? 'users.kinds.nextDay' : null;
  return h('div', { class: 'us-kind' + (cur.enabled && !cardOff ? '' : ' off'), id: rid }, head,
    h('div', { class: 'us-kind-win' },
      h('span', { class: 'us-kind-lbl', 'aria-hidden': 'true' }, t('users.kinds.window')),
      h('span', { class: 'us-kind-pair' },
        hours('from'), h('span', { class: 'us-kind-sep', 'aria-hidden': 'true' }, t('users.kinds.sep')), hours('to')),
      tag ? h('span', { class: 'us-kind-tag' }, t(tag)) : null));
}

/** v3.2: the card under the two switches; shown greyed (nothing can be changed) while the notification feature is off */
function kindsCard(d: PushUsersResponse): HTMLElement {
  return h('section', { class: 'panel us-signin-box us-kinds-box' + (d.enabled ? '' : ' off'), 'aria-labelledby': 'us-kinds-t' },
    h('h2', { id: 'us-kinds-t' }, t('users.kinds.title')),
    h('p', { class: 'us-push-d us-kinds-d' }, t('users.kinds.desc')),
    d.enabled ? null : h('p', { class: 'us-push-note' }, t('users.push.required.needFeature')),
    ...PUSH_KINDS.map((k) => kindRow(k, d)),
    kindRow('test', d));
}

function pushPanel(d: PushUsersResponse): HTMLElement {
  const featureOff = !d.enabled;
  const required = d.required && d.enabled;
  return h('div', { class: 'us-push-wrap' }, h('section', { class: 'panel us-signin-box us-push-box', 'aria-labelledby': 'us-push-t' },
    h('h2', { id: 'us-push-t' }, t('users.push.title')),
    pushSwitch({
      id: 'us-push-enabled', label: 'users.push.enabled.label', desc: 'users.push.enabled.desc', on: d.enabled,
      icon: d.enabled ? 'plane' : 'planeOff', blocked: false, note: null, next: (v) => void savePush({ enabled: v }, 'us-push-enabled'),
    }),
    pushSwitch({
      id: 'us-push-required', label: 'users.push.required.label', desc: 'users.push.required.desc', on: required,
      icon: required ? 'lock' : 'unlock', blocked: featureOff, note: featureOff ? 'users.push.required.needFeature' : null,
      next: (v) => void savePush({ required: v }, 'us-push-required'),
    })), kindsCard(d));
}

/** The notification tab: the card, or (until its data is read, or when that failed) the same loading / error line as the list */
function pushTab(): Child {
  if (pushWanted && !pushLoading) void loadPush();
  if (pushData) return pushPanel(pushData);
  return pushError
    ? h('div', { class: 'err', role: 'alert' },
      h('p', null, t('users.err.load', { reason: errorText(pushError) })),
      h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => void loadPush() }, t('common.retry'))))
    : h('p', { class: 'dim', role: 'status' }, t('common.loading'));
}

/** v1.4: the tabs, icon + full label, short label under PHONE (like the AI settings tabs) */
const TABS: Record<UserTab, { icon: MiniIcon; full: MsgKey; short: MsgKey }> = {
  users: { icon: 'users', full: 'users.tab.users', short: 'users.tab.usersShort' },
  signin: { icon: 'eye', full: 'users.tab.signin', short: 'users.tab.signinShort' },
  push: { icon: 'plane', full: 'users.tab.push', short: 'users.tab.pushShort' },
};

function tabsRow(tab: UserTab): HTMLElement {
  return h('div', { class: 'seg us-tabs', role: 'group', 'aria-label': t('users.tabs.aria') },
    USER_TABS.map((k) => {
      const d = TABS[k];
      const b = h('button', {
        type: 'button', id: `us-tab-${k}`, 'aria-pressed': String(k === tab), 'aria-controls': 'us-card', onclick: () => selectTab(k),
      }, miniIcon(d.icon, 'us-tab-ic'), h('span', { class: 'us-tl-full' }, t(d.full)), h('span', { class: 'us-tl-short', 'aria-hidden': 'true' }, t(d.short)));
      holdTip(b, t(d.full));
      return b;
    }));
}

/** Shows a tab: the hash keeps it (`#/users?tab=signin`), replaced in place, so Back does not walk through tabs */
function selectTab(k: UserTab): void {
  if (userTabOfHash(window.location.hash) === k && window.location.hash.includes('tab=')) return;
  try {
    window.history.replaceState(window.history.state, '', hashOfUserTab(k));
    noteUrl();
  } catch {
    goHash(hashOfUserTab(k));
  }
  render();
  document.getElementById(`us-tab-${k}`)?.focus();
}

/** The sign-in tab: the panel, or (until the list is read, or when that failed) the same loading / error line as the list */
function signinTab(): Child {
  const p = signinPanel();
  if (p) return p;
  return loadError
    ? h('div', { class: 'err', role: 'alert' },
      h('p', null, t('users.err.load', { reason: errorText(loadError) })),
      h('div', { class: 'acts' }, h('button', { class: 'btn', type: 'button', onclick: () => void load() }, t('common.retry'))))
    : h('p', { class: 'dim', role: 'status' }, t('common.loading'));
}

export function renderUsers(): HTMLElement {
  shownKey = pageKey();
  if (wanted && !loading) void load();
  if (!geo.loaded && !geo.loading) void loadGeo();
  const keepFocus = focusNext ? null : geoFocus();
  startTicker();
  startPoller();
  const tab = userTabOfHash(window.location.hash);
  // Only the shown tab is in the DOM; the geo draft lives in `geo` (module state), so a tab change or a redraw keeps it
  const root = h('div', { class: 'page page-users' },
    pageHead(t('users.title')),
    aiHiddenNote(),
    tabsRow(tab),
    h('div', { class: 'us-card', id: 'us-card', role: 'region', 'aria-labelledby': `us-tab-${tab}` }, tab === 'signin' ? signinTab() : tab === 'push' ? pushTab() : listPanel()));
  focusAfter(root);
  geoRestoreFocus(root, keepFocus);
  showNewRow(root);
  restoreAfterRecords(root);
  return root;
}
