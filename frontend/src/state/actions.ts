// Actions that change application state and trigger a re-render. Page files only call these and never import each other,
// which avoids circular dependencies. The renderer is registered via setRenderer() (done in main.ts).
//
// Sign-in (v0.6): boot asks GET /api/auth/state first. Nobody signed in -> the sign-in page; a default or initial password
// -> the "choose a new password" page; otherwise everything is loaded as before. Whenever a request answers 401 the sign-in
// page comes back (the address keeps the route, which opens again after signing in); a 403 "choose a new password first"
// brings that page. A different user signing in on a page that still holds someone's data reloads the page, so nothing of
// the previous user (data, page state, unfinished exam) survives in memory.
//
// v3.8: the unfinished exam / practice belongs to the account. state/saved-sync.ts sends and learns it; here are only the hooks:
// what it does to the open quiz (`setSavedHost`), when it is asked (checkSession, state/poll.ts), and the time-up question.
import { awaitArt } from '../art/index.ts';
import { handMode } from '../components/hand-mode.ts';
import { changePassword, fetchAuthState, loginSession, logout, setDisplayName } from '../api/auth.ts';
import { ApiError, isSignInError, setAuthHandler, type AuthProblem } from '../api/client.ts';
import { submitAttempt } from '../api/progress.ts';
import { fetchBank, fetchBanksFull, fetchInfo } from '../api/bank.ts';
import { fetchProgress, fetchRecord, fetchRecords } from '../api/progress.ts';
import { hardMinutesLeft } from '../domain/activity.ts';
import { countedResults, kindOf } from '../domain/attempt.ts';
import { recordSheets, type Choice } from '../domain/choice.ts';
import { aiServiceOf } from '../domain/ai-settings.ts';
import { setupRequired, setupView } from '../domain/user-name.ts';
import {
  attemptTail, defaultFilter, examAnswer, isEmptyAnswer, isTimeUp, markUnanswered, NOTICE_AT, noticeDue, recordSeconds, remaining, resultCounts, srDue, submitConfirm,
  type EndKind, type TimedFields,
} from '../domain/exam-timer.ts';
import { MAX_QUIZ, completes, percentOf } from '../domain/grading.ts';
import { SLEEP_MS, lookAt, usedMs, type ClockLook } from '../domain/quiz-clock.ts';
import { dirtyIds, questionSig, type SavedState } from '../domain/saved-merge.ts';
import { renewQuiz } from '../domain/session-renew.ts';
import { canStrike, strikeToggle, withoutQuestion, withStrike } from '../domain/strike.ts';
import { dialogOpenNumbers, finalResults, isLocked, listNumbers, openCount, openNumbers } from '../domain/practice.ts';
import { t, tn } from '../i18n/index.ts';
import { errorText } from '../i18n/errors.ts';
import { parseHash, routeHash, sameRoute, type Route } from '../router.ts';
import type { AttemptKind, AttemptRequest, AttemptResponse, AuthState, AuthUser, BankDeleted, Mode, Question, QuestionLang, RecordDetail, RecordsDeleted, SessionInfo, UiLang } from '../types/api.ts';
import { releaseAnswerFx } from '../components/answer-fx.ts';
import { dropAiSummary } from '../components/ai-summary.ts';
import { ask, askBack, closeAllDialogs } from '../utils/dialog.ts';
import { focusPageTitle } from '../utils/dom.ts';
import { inPlace } from '../utils/in-place.ts';
import { afterPicker, installPickerHold } from '../utils/picker-hold.ts';
import { toast } from '../utils/toast.ts';
import { refreshAiStatus } from './ai.ts';
import { noteServerVersion } from './app-update.ts';
import { drawOnPushChange, initDevice, notePushSwitches, resetPushState } from './push.ts';
import { goHash, whenRouteApplied } from './app-back.ts';
import {
  askSaved, beginSaved, checkSaved, closeSaved, drainSaved, goesOnElsewhere, hideSaved, noteBack, noteDiscarded, noteFinished, noteSaved, noteSlept, openSaved, otherWindow, savedRev,
  pauseSaved, resumeSaved, savedMark, savedState, setSavedHost, settleSaved, startSaved, takeSaved, tickSaved, type Away,
} from './saved-sync.ts';
import { loadSettings, migrateBrowserQuestionLang, showCachedSettings, storedSettings, uiLangStored, updateSettings } from './preferences.ts';
import { watchForNews } from './poll.ts';
import { noteRecordsRead } from './dash-visit.ts';
import { keepDigests, learnPrefs, learnStudy, refreshStudy } from './digests.ts';
import {
  adoptLegacySession, clearSaved, loadSaved, newSessionKey, readCopy, readState, stateFrom, storedSessionKey, type SavedSession, type SessionToSave,
} from './session-storage.ts';
import { noteServerNow } from './server-clock.ts';
import { cachedSettings, cachedSettingsOf, carryLanguage, dropLegacyHand, keepLook, langToStore, lookToStore, oldHandOf, pickedLook, rememberUser } from './settings-cache.ts';
import { paths, sessionKey, setStorageOwner, syncKey, unsentKey } from './storage-keys.ts';
import { cardsStale, unfinishedList } from './unfinished.ts';
import { noteChoice } from './last-choice.ts';
import { nextUnsaved, type UnsavedState } from './unsaved.ts';
import { dropUnsent, isUnsentKey, keepUnsent, requestOf, unsentResults } from './unsent-results.ts';
import { visitToReport } from './visits.ts';
import { reportVisit } from '../api/activity.ts';
import { S, clearUserData, setBankData, setRecords, withoutDeleted, type ResultRow, type ResultState, type Session } from './store.ts';

let renderer: () => void = () => {};
let refreshers: Array<() => void> = [];
const routeHooks: Array<(from: Route, to: Route) => void> = [];
const signedInHooks: Array<() => void> = [];

export const setRenderer = (fn: () => void): void => {
  renderer = fn;
};
export const render = (): void => {
  window.clearTimeout(soonTimer);
  soonTimer = undefined;
  renderer();
};

/** What arrives in the background within this time is drawn together (at the start five answers come one right after the other) */
const SOON_MS = 120;
let soonTimer: number | undefined;

/** v3.8: draws the page for something that arrived in the background; nobody has pressed anything for it, so it need not be at once */
export function renderSoon(): void {
  soonTimer ??= window.setTimeout(() => {
    soonTimer = undefined;
    drawLater();
  }, SOON_MS);
}

/** Callbacks on the answer page that "only refresh state, not redraw the DOM" (option highlight, answer sheet, progress bar). Cleared before every re-render. */
export const resetRefreshers = (): void => {
  refreshers = [];
};
export const onRefresh = (fn: () => void): void => {
  refreshers.push(fn);
};
export const runRefreshers = (): void => refreshers.forEach((f) => f());

/** Called whenever the route changes (for example the banks page cancels a pending upload preview when it is left). */
export const onRouteChange = (fn: (from: Route, to: Route) => void): void => {
  routeHooks.push(fn);
};

/**
 * Called after a sign-in that keeps the page (the same user signed in again, the route is unchanged): pages forget what failed
 * while the session was gone (a list that answered 401, an error of a form), so they load afresh instead of showing it.
 */
export const onSignedIn = (fn: () => void): void => {
  signedInHooks.push(fn);
};

/**
 * Changes whenever the person at this page may have changed (signing in, signing out, a lost session). The sign-in pages
 * forget what was typed into their forms when it changes, so nothing typed by one person is shown to the next.
 */
let epoch = 0;
export const authEpoch = (): number => epoch;

// The time used (v3.8, domain/quiz-clock.ts): every look at the clocks adds what counts since the look before, and moves `t0` there
let lastLook: ClockLook | null = null;
/** The page was left (`pagehide`; a browser may still call it visible then) */
let pageLeft = false;

function lookNow(): ClockLook {
  return { wall: Date.now(), steady: performance.now(), hidden: pageLeft || document.visibilityState === 'hidden' };
}

/** The start time of a quiz that is opened now */
function startClock(): number {
  lastLook = lookNow();
  return lastLook.wall;
}

/** The clock of the quiz (`used`) at the last look before a long pause on screen: the computer slept (`wall`: from when on) */
let pauseAt: { key: string; wall: number; used: number } | null = null;

function elapsedOf(se: Session): number {
  if (!se.stopped) {
    const now = lookNow();
    const from = lookAt(lastLook ?? now, se.t0);
    if (!from.hidden && now.wall - from.wall > SLEEP_MS) pauseAt = { key: se.key, wall: from.wall, used: se.base };
    se.base += usedMs(from, now, se.limit != null) / 1000;
    se.t0 = now.wall;
    lastLook = now;
  }
  return se.base;
}
export const elapsed = (): number => (S.session ? elapsedOf(S.session) : 0);

const scrollTop = (): void => window.scrollTo(0, 0);

/** Draws the page again and keeps it where it is */
export const redrawInPlace = (): void => inPlace(render);

/**
 * For updateSettings(), which asks for a redraw at once and once more with the server's answer: the page is drawn again where it is, the
 * second time only when the answer is something else than what the page shows already.
 */
export function redrawOnChange(): () => void {
  let drawn = '';
  return () => {
    const now = JSON.stringify(S.settings);
    if (now === drawn) return;
    drawn = now;
    redrawInPlace();
  };
}

// v3.8: the draws for news of the server wait while a list or a calendar of the page may be open (utils/picker-hold.ts)
const drawLater = (): void => afterPicker(drawNews);
function drawNews(): void {
  if (S.user && S.phase === 'ready' && !S.authView) redrawInPlace();
}
/** Draws a page that shows the study records again, in place (their numbers or the day changed) */
export const drawStudyNews = (): void => afterPicker(drawStudy);
function drawStudy(): void {
  if (STUDY_PAGES.includes(S.route.name)) drawNews();
}
const drawCardNews = (): void => afterPicker(drawCards);
function drawCards(): void {
  if ((S.route.name === 'home' || S.route.name === 'study') && cardsStale()) drawNews();
}

const toSave = (se: Session): SessionToSave => ({
  qs: se.qs, answers: se.answers, flags: se.flags, idx: se.idx, elapsedSeconds: elapsed(), mode: se.mode, sheets: se.sheets, choice: se.choice,
  kind: se.kind, checked: se.checked, key: se.key, startedAt: se.startedAt, timed: timedOf(se), lang: se.lang,
  strikes: se.strikes,
});

/** Writes the open quiz into this browser; what changed goes to the server soon (saved-sync.ts). Not while it goes on elsewhere */
export function persistSession(): void {
  if (S.session && !S.away) noteSaved(toSave(S.session));
}

/** The time-limit fields of a session (TL-8 `TimedFields`) */
export const timedOf = (se: Pick<Session, 'limit' | 'warned' | 'timeUp'>): TimedFields => ({ limit: se.limit, warned: se.warned, timeUp: se.timeUp });

/** The session to continue from what was saved in this browser (the timer goes on from the saved time) */
function sessionOf(sv: SavedSession): Session {
  return {
    qs: sv.qs, answers: sv.answers, flags: sv.flags, idx: sv.idx, base: sv.elapsed, t0: startClock(), mode: sv.mode, sheets: sv.sheets, choice: sv.choice,
    kind: sv.kind, checked: sv.checked, key: sv.key, startedAt: sv.startedAt,
    limit: sv.timed.limit, warned: sv.timed.warned, timeUp: sv.timed.timeUp,
    strikes: sv.strikes,
    // A save from before v2.6 has no language: it starts from the default
    lang: sv.lang ?? S.settings.questionLang,
  };
}

/** Shows a stored session on the quiz page. `take`: Continue was pressed, so the other devices learn that it moved here */
function openSession(sv: SavedSession, take: boolean): void {
  S.away = null;
  S.session = sessionOf(sv);
  openSaved(stateFrom(toSave(S.session)), take);
}

/** A finished quiz whose save failed is opened again: its answers may change now, so the result on hold no longer counts */
function reopened(sv: SavedSession): void {
  if (S.result?.unsaved?.body.key === sv.key) S.result = null;
}

// ---------------------------------------------------------------- routing

/** Brings S.route in line with the state: no exam -> no quiz page, no result -> no result page. */
function settle(r: Route): Route {
  if (r.name === 'quiz' && !S.session) {
    // Still loading (or the start failed): which quiz it is shows once everything is here
    if (S.phase !== 'ready') return r;
    // A reload on the quiz page: continue the saved exam if there is one (not one that is handed in and waits for the network)
    const saved = loadSaved(S.bank);
    const sv = saved && !isUnsentKey(saved.key) ? saved : null;
    const over = endedAtStart;
    endedAtStart = null;
    if (sv) {
      reopened(sv);
      openSession(sv, false);
      if (sv.dropped) queueMicrotask(() => toast(tn('act.resume.dropped', sv.dropped), 5000));
      afterOpen();
      return r;
    }
    // v3.8: it was finished or given up on another device while this page was closed: the quiz page says so
    const was = over ? readState(over.state, S.bank) : null;
    if (over && was) {
      S.session = { ...sessionOf(was), stopped: true };
      S.away = over.away;
      return r;
    }
    return { name: 'study' };
  }
  if (r.name === 'result' && !S.result) return { name: 'records' };
  return r;
}

/** v1.3: whether the server wants page visits of this user (`logVisits` of the auth state); set after sign-in and at every check */
let logVisits = false;

/** v1.3: the end of an administrator's sign-in (a hard cut, no extension); one toast when it is under 10 minutes away */
let hardEndsAt: string | null = null;
/** v3.8: the same on the steady clock of this page (ms), so neither the server's time zone nor a wrong clock here matters */
let hardEnd: number | null = null;
let hardWarned = false;
let hardTimer: number | undefined;

function warnHardEnd(): void {
  if (hardWarned || !S.user || S.authView) return;
  const n = hardMinutesLeft(hardEnd == null ? null : hardEnd - performance.now());
  if (n == null) return;
  hardWarned = true;
  toast(t('auth.hardSoon', { n }), 8000);
}

/** Remembers the session rule of the last answer (login or auth state); a new end time allows a new warning */
function noteSession(info: SessionInfo | null | undefined): void {
  const end = info?.hardEndsAt ?? null;
  if (end !== hardEndsAt) hardWarned = false;
  hardEndsAt = end;
  // (an older server does not say how much is left: no warning then)
  hardEnd = typeof info?.hardEndsIn === 'number' ? performance.now() + info.hardEndsIn * 1000 : null;
  window.clearInterval(hardTimer);
  if (hardEnd != null) {
    hardTimer = window.setInterval(warnHardEnd, 60_000);
    warnHardEnd();
  }
}

/** Reports a page visit when the server asked for it (a route-name change); never disturbs the page */
function noteVisit(from: string | null, to: string): void {
  if (S.authView || !S.user) return;
  const page = visitToReport(logVisits, from, to);
  if (page) void reportVisit(page);
}

function switchTo(next: Route): void {
  const from = S.route;
  if (from.name === 'quiz' && next.name !== 'quiz') releaseAnswerFx();
  if (from.name === 'quiz' && next.name !== 'quiz') {
    // Leaving the quiz in any way (back button, link): keep the answers, and the server hears about them now
    persistSession();
    S.session = null;
    S.away = null;
    closeSaved();
  }
  cancelAdvance();
  // v3.3: a page change closes open dialogs (they would survive on the new page; owner decision 3, every mode)
  if (from.name !== next.name) closeAllDialogs();
  S.route = next;
  S.navOpen = false;
  for (const fn of routeHooks) fn(from, next);
  noteVisit(from.name, next.name);
  checkSession();
}

function onHashChange(): void {
  const wanted = parseHash(location.hash);
  const next = settle(wanted);
  if (!sameRoute(next, wanted)) history.replaceState(null, '', routeHash(next));
  if (sameRoute(next, S.route)) {
    render();
    return;
  }
  switchTo(next);
  render();
  scrollTop();
  focusPageTitle();
}

/**
 * Go to a page. Same page: just re-render. `url` keeps a `?tab=` query of a clicked link. `replace`: the current entry is
 * replaced in a browser tab too (leaving the quiz; the installed app always replaces).
 */
export function navigate(r: Route, opts?: { url?: string; replace?: boolean }): void {
  const hash = opts?.url ?? routeHash(r);
  if (location.hash === hash || (hash === '#/' && (location.hash === '' || location.hash === '#'))) {
    if (!sameRoute(S.route, r)) {
      switchTo(settle(r));
      scrollTop();
      focusPageTitle();
    }
    S.navOpen = false;
    render();
    return;
  }
  // -> hashchange -> onHashChange (a replace in the installed app, `location.hash` in a tab). The back depth follows at the
  // end of that render (`noteBackState`), still inside the tap's activation. A browser tab marks the quiz's entry when it is
  // pushed and, leaving the quiz for the page it came from, goes back over that entry (app-back.ts goHash).
  const replace = opts?.replace === true;
  const quiz = r.name === 'quiz' && !replace ? 'enter' : replace && S.route.name === 'quiz' ? 'leave' : undefined;
  goHash(hash, { replace, quiz });
}

/** Draws the menu alone (components/shell.ts); false = it cannot, then the whole page is drawn */
let menuDrawer: () => boolean = () => false;
export const setMenuDrawer = (fn: () => boolean): void => {
  menuDrawer = fn;
};

export function setNavOpen(open: boolean): void {
  S.navOpen = open;
  if (!menuDrawer()) render();
}

// ---------------------------------------------------------------- loading

/**
 * v0.8: reads what the signed-in user may do with AI (state/ai.ts) and draws the page again when that changed (the menu
 * entry, the badge, AI Chat). `force`: now (after sign-in, or after an administrator changed AI settings or someone's AI+);
 * otherwise at most every 60 s. Never fails: an AI service that cannot be reached only hides AI Chat.
 */
export function refreshAi(force = false): Promise<void> {
  return refreshAiStatus({ force, mustChangePassword: S.user ? setupRequired(S.user) : true }).then((changed) => {
    if (changed && S.user && !S.authView && S.phase === 'ready') renderSoon();
  });
}

/**
 * v1.1 (BT-2): keeps `S.aiService` in line with an auth-state answer (administrators get `aiService`, everyone else none).
 * Returns whether it changed, so a caller that can re-render does (v3.8: the time of its last report alone, new every 25 s, is
 * nothing to draw for: the page asks every 20 s now).
 */
function noteAiService(st: unknown): boolean {
  const next = aiServiceOf(st);
  const drawnFrom = (a: typeof next): string => JSON.stringify(a && { ...a, lastSeen: a.lastSeen == null });
  const changed = drawnFrom(next) !== drawnFrom(S.aiService);
  S.aiService = next;
  return changed;
}

/** Loads everything the pages need. Any single failure goes to the fatal page. */
export async function loadAll(): Promise<void> {
  const [info, bank, list, progress, records] = await Promise.all([
    // v3.5: start() has usually read it already (it fails quietly there, then the version is still empty)
    S.info.version ? S.info : fetchInfo(), fetchBank(), fetchBanksFull(), fetchProgress(), fetchRecords(), loadSettings(), startSaved(),
  ]);
  S.info = info;
  S.progress = progress;
  setBankData(bank, list.banks, list.categories);
  setRecords(records);
  noteRecordsRead();
}

// ---------------------------------------------------------------- signing in and out

/** The user whose data (banks, progress, records, page state) is in memory; null before the first load */
let dataOwner: number | null = null;
/** Set after signing out: the next sign-in starts from a fresh page, so no page keeps anything of the previous user */
let freshStart = false;
/**
 * The language the sign-in pages were shown in, kept for a user who signs in on this browser for the first time: when their
 * account has no language yet, that one becomes theirs instead of the default English.
 */
let firstVisitLang: UiLang | null = null;

/** Makes `u` the signed-in user: their browser data (unfinished exam, settings cache) and, if cached, their theme and language. */
function adoptUser(u: AuthUser): void {
  if (S.user?.id !== u.id) epoch += 1;
  S.user = u;
  setStorageOwner(u.id);
  rememberUser(u.id);
  adoptLegacySession(u.id, u.role === 'admin');
  const cached = cachedSettingsOf(u.id);
  firstVisitLang = cached ? null : S.settings.uiLang;
  if (cached) showCachedSettings(cached);
}

/**
 * The account keeps the language it is used in, once, so that no other browser changes it later (settings-cache.ts `langToStore`); v3.9: and what
 * was chosen before the sign-in where the account has nothing of its own yet (`lookToStore`). Then the choice of the sign-in page is over.
 */
async function keepFirstLook(): Promise<void> {
  const look = pickedLook(), picked = look.uiLang ?? firstVisitLang;
  firstVisitLang = null;
  keepLook({});
  const lang = langToStore(picked, S.settings, uiLangStored());
  const change = { ...lookToStore(look, S.user ? oldHandOf(S.user.id) : null, storedSettings()), ...(lang ? { uiLang: lang } : {}) };
  if (!Object.keys(change).length) {
    dropLegacyHand();
    return;
  }
  const saving = updateSettings(change, redrawOnChange()).then(dropLegacyHand, () => {
    /* the defaults stay; they can be changed in Settings. What the browser kept from before v3.9 is tried again at the next start */
  });
  // (nothing changes on the page when it is the language shown already)
  if (picked) await saving;
}

/** The sign-in page's first-start hint: asks the server again (an administrator may have replaced the default password). */
function refreshSignInHint(): void {
  fetchAuthState().then((st) => {
    const next = st.user ? null : st.defaultAdmin ?? null;
    if (next !== S.defaultAdmin) {
      S.defaultAdmin = next;
      if (S.authView === 'signin') render();
    }
  }, () => {});
}

/** A request showed that the user must sign in again (401) or choose a new password first (403). */
function onAuthProblem(problem: AuthProblem): void {
  noteSession(null);
  if (problem === 'signin' || problem === 'expired') {
    if (S.authView === 'signin') return;
    // The session is gone: nothing may be reported to the server until the next sign-in
    pauseSaved();
    // Keep the answers of an exam in progress: after signing in again it can be continued
    if (S.route.name === 'quiz') persistSession();
    // v1.3: a 401 with code auth.expired says so even before the user was known (a reload with an ended session)
    S.authNote = S.user || problem === 'expired' ? 'expired' : null;
    S.authView = 'signin';
    epoch += 1;
    refreshSignInHint();
  } else {
    if (S.authView) return;
    // v2.6: 'name' = only the display name is missing (the password is fine)
    if (S.user) S.user = problem === 'name' ? { ...S.user, needsName: true } : { ...S.user, mustChangePassword: true };
    S.authView = problem === 'name' ? 'name' : 'password';
  }
  cancelAdvance();
  S.navOpen = false;
  closeAllDialogs();
  render();
}

/** The library stamp the banks in memory were read at (GET /api/auth/state); null = not known yet */
let libraryStamp: string | null = null;
/** v3.1: the stamp of the bank categories and the places of the visible banks in them (GET /api/auth/state `categories`) */
let categoriesStamp: string | null = null;
/** The pages that show the records or the wrong-question statistics */
const STUDY_PAGES: readonly string[] = ['home', 'study', 'records', 'record', 'wrong', 'userRecords'];

/**
 * Loads everything for the signed-in user and shows the page of the current route. `state` (v3.5): the auth state start() has
 * just read; the sign-in, password and name pages leave it out, so it is read here.
 */
async function enterApp(state?: AuthState): Promise<void> {
  S.authView = null;
  S.authNote = null;
  S.defaultAdmin = null;
  S.phase = 'loading';
  render();
  // v0.8: what the user may do with AI, read alongside the rest (it never fails the loading; AI Chat waits for it)
  void refreshAi(true);
  try {
    // The stamp first: a bank imported while the rest loads makes the next check read the banks once more, never less
    const st = state ?? await fetchAuthState();
    libraryStamp = st.library ?? null;
    categoriesStamp = st.categories ?? null;
    noteServerNow(st.now);
    logVisits = st.logVisits === true;
    // v3.1: the notification switches (the gate and Settings follow them)
    notePushSwitches(st.push);
    noteSession(st.session);
    noteAiService(st);
    resumeSaved();
    // A quiz that was open when the session ended goes on with its newest state
    noteBack();
    await loadAll();
    // (the drawings were asked for at the start and are here by now, so the first page need not change its icons)
    if (handMode()) await awaitArt();
    keepDigests(st);
    await keepFirstLook();
    dataOwner = S.user?.id ?? null;
    for (const fn of signedInHooks) fn();
    S.phase = 'ready';
    noteVisit(null, S.route.name);
    void migrateBrowserQuestionLang().then((moved) => { if (moved) renderSoon(); });
    // v3.1: this browser says hello (time zone, installed app, notification permission) and keeps its push subscription
    void initDevice();
  } catch (e) {
    // A sign-in problem shows its own page (set by onAuthProblem); anything else is the fatal page
    if (S.authView) return;
    S.phase = 'fatal';
    S.fatal = e;
    // The address stays: the page it names opens when a retry works
    render();
    return;
  }
  const next = settle(S.route);
  if (!sameRoute(next, S.route)) history.replaceState(null, '', routeHash(next));
  S.route = next;
  if (S.away) joinNewest(S.away);
  render();
  // TL-5 step 7: a timed exam whose time ran out while signed out (or before a reload) is submitted now
  afterOpen();
  void sendUnsent();
}

/** One try of the regular question who is signed in */
const CHECK_MS = 8000;
let checking = false;
/** The person or the network came back while a check was running: it may have asked too early */
let checkAgain = false;
/** A sign-in, a new password or a sign-out of this page is running (a check must not act at the same time) */
let authBusy = false;

/**
 * Asks the server who is signed in (on every page change and when the tab comes back into view), so a session that ended
 * meanwhile (signed out elsewhere, account disabled, deleted or given a new password) shows the sign-in page at the next
 * click, not only at the next request that needs data. It also notices when the shared question banks changed (an
 * administrator imported or deleted one) and reads them again.
 * v3.8: it is also asked every 20 s while somebody is here (`'poll'`, state/poll.ts), once a minute when nobody has touched the page for
 * a while (`'listen'`: the same without telling the server the quiz's clock), and when the person or the network comes back
 * (`'back'`: asked once more when a check is running, that one may have started too early); and it notices what this account did
 * on other devices: the unfinished session, the records and statistics, the settings.
 */
export function checkSession(why: 'page' | 'poll' | 'listen' | 'back' = 'page'): void {
  const regular = why === 'poll' || why === 'listen';
  if (checking || authBusy) {
    if (why === 'back') checkAgain = checking;
    return;
  }
  if (S.authView) {
    void recheckAuthPage();
    return;
  }
  if (!S.user || S.phase !== 'ready') return;
  checking = true;
  // The clock of a quiz that is only read goes with the regular check
  if (why === 'poll' && S.route.name === 'quiz' && S.session && !S.away) tickSaved(toSave(S.session));
  const mark = savedMark();
  // (a question that never gets an answer must not keep every later one from being asked; right after coming back the network of a
  // phone may need a moment, so only then a failed one is tried again)
  fetchAuthState({ timeoutMs: CHECK_MS, once: why !== 'back' }).then((st) => {
    const me = S.user;
    if (!me || S.authView) return;
    if (st.user) noteServerNow(st.now);
    logVisits = st.logVisits === true;
    notePushSwitches(st.push);
    noteSession(st.session);
    if (!st.user) onAuthProblem('signin');
    else if (st.user.id !== me.id) window.location.reload();
    else if (st.user.mustChangePassword) onAuthProblem('password');
    else if (st.user.needsName) onAuthProblem('name');
    else {
      // A new name, or (v0.6.5) the bank-manager permission given or taken away: it applies without signing out, so the
      // menu and the Question banks page follow at the next check. v0.8: the same for AI+ (the AI status is read again
      // at once then; otherwise at most every 60 s)
      const aiChanged = st.user.aiAllowed !== me.aiAllowed;
      const svcChanged = noteAiService(st);
      noteServerVersion(st.version, why === 'back');
      if (st.user.username !== me.username || (st.user.displayName ?? null) !== (me.displayName ?? null) || st.user.canManageBanks !== me.canManageBanks || (st.user.canDownloadBanks === true) !== (me.canDownloadBanks === true) || aiChanged || svcChanged) {
        S.user = st.user;
        render();
      }
      if (aiChanged || !regular) void refreshAi(aiChanged);
      // v3.5: the server can be reached: a finished quiz that could not be saved goes out now
      void sendUnsent();
      void checkSaved(st.saved, mark, S.route.name === 'home' || S.route.name === 'study');
      // (never under the user's hands in the quiz: read when it is left)
      if (S.route.name !== 'quiz') learnStudy(st.study, drawStudyNews);
      learnPrefs(st.prefs, drawLater);
      // (the banks are not read again under the user's hands: the next page change sees the same difference)
      if (regular && S.route.name === 'quiz') return;
      if (st.library && st.library !== libraryStamp) {
        refreshLibrary().then(drawLater, () => {
          /* the next check tries again */
        });
      } else if (st.categories && st.categories !== categoriesStamp) {
        // v3.1: only the categories (or the places of banks in them) changed: the bank list alone is enough
        refreshBankList().then(drawLater, () => {
          /* the next check tries again */
        });
      }
    }
  }, () => {
    /* offline for a moment: the next request tells */
  }).finally(() => {
    checking = false;
    if (!checkAgain) return;
    checkAgain = false;
    checkSession('back');
  });
}

/**
 * A sign-in page that comes back into view: another tab of this browser (same cookie) may have signed in or chosen the new
 * password meanwhile, or the session behind the "choose a new password" page may have ended.
 */
async function recheckAuthPage(): Promise<void> {
  checking = true;
  try {
    const st = await fetchAuthState({ timeoutMs: CHECK_MS, once: true });
    if (!S.authView || authBusy) return;
    const u = st.user;
    if (!u) {
      S.defaultAdmin = st.defaultAdmin ?? null;
      if (S.authView === 'password' || S.authView === 'name') onAuthProblem('signin');
      else render();
      return;
    }
    // Still the same person on the same page: nothing to do
    if (S.authView === 'password' && S.user?.id === u.id && u.mustChangePassword) return;
    if (S.authView === 'name' && S.user?.id === u.id && !u.mustChangePassword && u.needsName) return;
    await afterSignIn(u);
  } catch {
    /* offline for a moment: the page stays as it is */
  } finally {
    checking = false;
  }
}

/** The start failed ("Cannot reach the service"): it is tried again as soon as the person or the network is back */
function retryFailedStart(): boolean {
  if (S.phase !== 'fatal' || S.authView) return false;
  void retryStartup();
  return true;
}

/** The person is back at this page: an open quiz takes the newest state (state/saved-sync.ts `comingBack`) instead of being covered */
function comeBack(waitMs = 0): void {
  if (retryFailedStart()) return;
  noteBack();
  const a = S.away;
  // (a click that brings the window back may be on one of the buttons of the cover: that one decides)
  if (a) window.setTimeout(() => { if (S.away === a) joinNewest(a); }, waitMs);
  checkSession('back');
}

/** Another tab signed in as someone else: this page (its data and its cookie) now belongs to that user, so start afresh. */
function watchOtherTabs(): void {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') comeBack();
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) comeBack();
  });
  window.addEventListener('online', () => void retryFailedStart());
  window.addEventListener('storage', (e) => {
    if (e.key === paths.lastUser && S.user && e.newValue != null && e.newValue !== String(S.user.id)) window.location.reload();
    // v3.8: another window of this browser wrote the unfinished session, or gave one up
    if (S.user && (e.key === sessionKey(S.user.id) || e.key === syncKey(S.user.id)) && S.phase === 'ready' && !S.authView) otherWindow();
    // A result that waited here was sent by that window, or one waits now
    else if (S.user && e.key === unsentKey(S.user.id)) drawCardNews();
  });
  watchForNews({
    page: () => (S.phase === 'ready' && !S.authView && S.user ? S.route.name : null),
    check: (listen) => checkSession(listen ? 'listen' : 'poll'),
    online: () => checkSession('back'),
    focus: () => comeBack(400),
    slept: (at) => {
      // (the look at the clock now notes what it said before the pause)
      elapsed();
      noteSlept(at, pauseAt && pauseAt.wall >= at && pauseAt.key === S.session?.key ? pauseAt.used : undefined);
      comeBack();
    },
  });
}

export async function boot(): Promise<void> {
  window.addEventListener('hashchange', onHashChange);
  setAuthHandler(onAuthProblem);
  installSessionGuards();
  // v3.1: the permission, the subscription or the install prompt changed: what shows it is drawn again (never the quiz)
  drawOnPushChange(() => S.phase === 'ready' && !S.authView, (atOnce) => (atOnce ? render() : renderSoon()));
  installPickerHold();
  watchOtherTabs();
  S.phase = 'loading';
  S.route = parseHash(location.hash);
  render();
  await start();
}

/** The start-up proper (also the fatal page's retry): who is signed in, then the app, the sign-in page or the new-password page */
async function start(): Promise<void> {
  let user: AuthUser | null;
  let state: AuthState;
  try {
    // /api/info is public too: the sign-in page shows the version
    const [st, info] = await Promise.all([fetchAuthState(), fetchInfo().catch(() => null)]);
    state = st;
    if (info) S.info = info;
    user = state.user;
  } catch (e) {
    S.phase = 'fatal';
    S.fatal = e;
    render();
    return;
  }
  if (!user) {
    S.authView = 'signin';
    S.defaultAdmin = state.defaultAdmin ?? null;
    render();
    return;
  }
  adoptUser(user);
  if (setupRequired(user)) {
    S.authView = setupView(user);
    render();
    return;
  }
  await enterApp(state);
}

let retryingStart = false;

/** Whether the fatal page's retry is running (its button says 正在重新连接… and waits) */
export const isRetryingStart = (): boolean => retryingStart;

/**
 * v1.3 (A6): the fatal page's 重试 button: runs the start-up again without a full reload (the script is loaded). A signed-in
 * user loads everything again (the banks come back as a 304 when nothing changed); otherwise the whole start-up runs. A
 * second press while it runs does nothing.
 */
export async function retryStartup(): Promise<void> {
  if (retryingStart) return;
  retryingStart = true;
  render();
  try {
    if (S.user) await enterApp();
    else {
      S.phase = 'loading';
      await start();
    }
  } finally {
    retryingStart = false;
    if (S.phase === 'fatal') render();
  }
}

/** `user` is signed in now (this page, or another tab with the same cookie): show their password page or the app. */
async function afterSignIn(user: AuthUser): Promise<void> {
  if (freshStart || (dataOwner != null && dataOwner !== user.id)) {
    // Someone else's data and page state are still in memory: start from a fresh page (the address keeps the route). The new
    // user's cache paints it, in the language picked on the sign-in page.
    rememberUser(user.id);
    carryLanguage(S.settings.uiLang);
    window.location.reload();
    return;
  }
  adoptUser(user);
  if (setupRequired(user)) {
    S.authView = setupView(user);
    S.authNote = null;
    render();
    return;
  }
  await enterApp();
}

/** The sign-in page: throws the ApiError of a failed sign-in (wrong name or password, too many attempts, ...). */
export async function signIn(username: string, password: string, remember = true): Promise<void> {
  authBusy = true;
  try {
    const a = await loginSession(username, password, remember);
    noteSession(a.session);
    await afterSignIn(a.user);
  } finally {
    authBusy = false;
  }
}

/**
 * The "choose a new password" page: sets the new password (the session proves who it is), then opens the app. The toast
 * comes after the user's own settings are applied, so it is in the same language as the page under it.
 */
export async function saveNewPassword(password: string, displayName?: string): Promise<void> {
  authBusy = true;
  let user: AuthUser;
  try {
    user = await changePassword(password, undefined, displayName);
  } catch (e) {
    // 400: maybe another tab of this browser chose the new password meanwhile (then the server asks for the current one)
    const st = e instanceof ApiError && e.status === 400 ? await fetchAuthState().catch(() => null) : null;
    const me = S.user;
    if (st?.user && me && st.user.id === me.id && !st.user.mustChangePassword) {
      await afterSignIn(st.user).finally(() => {
        authBusy = false;
      });
      toast(t('auth.password.elsewhere'), 6000);
      return;
    }
    authBusy = false;
    throw e;
  }
  try {
    adoptUser(user);
    await enterApp();
  } finally {
    authBusy = false;
  }
  if (!S.authView) toast(t(displayName !== undefined ? 'auth.setup.saved' : 'auth.password.saved'));
}

/**
 * v2.6: the "set a username" page (an existing user without a display name; the password is fine): saves the name, then opens
 * the app. Throws the ApiError (a taken or refused name) for the page to show.
 */
export async function saveFirstName(displayName: string): Promise<void> {
  authBusy = true;
  try {
    const user = await setDisplayName(displayName);
    adoptUser(user);
    await enterApp();
  } finally {
    authBusy = false;
  }
  if (!S.authView) toast(t('auth.name.saved'));
}

/** v2.6: Profile > Username: changes the signed-in user's display name (throws the ApiError for the page to show) */
export async function changeOwnName(displayName: string): Promise<void> {
  S.user = await setDisplayName(displayName);
}

/** Profile > Change password: changes the signed-in user's password; their other sessions are signed out. */
export async function changeOwnPassword(current: string, password: string): Promise<void> {
  S.user = await changePassword(password, current);
}

let signingOut = false;

/** Signs out: the session ends, everything of this user leaves memory, and the sign-in page opens on the home route. */
export async function signOut(): Promise<void> {
  if (signingOut) return;
  signingOut = true;
  authBusy = true;
  try {
    // v3.8: the last answers go out first, so the next device has them
    if (S.route.name === 'quiz') persistSession();
    await drainSaved(1500);
    await logout();
  } catch (e) {
    // Already signed out (401: the session was gone) is fine; anything else keeps the user signed in
    if (!isSignInError(e)) {
      toast(t('auth.signOut.failed', { reason: errorText(e) }), 6000);
      return;
    }
  } finally {
    signingOut = false;
    authBusy = false;
  }
  // The device is signed out on the server (its reminders are gone): the local save is kept, nothing is reported
  pauseSaved();
  if (S.route.name === 'quiz') persistSession();
  resetPushState();
  cancelAdvance();
  closeAllDialogs();
  epoch += 1;
  freshStart = freshStart || dataOwner != null;
  noteSession(null);
  clearUserData();
  setStorageOwner(null);
  // v3.9: signed out on "choose a new password" or "set a username": what was chosen with the keys there is not for the next person
  if (Object.keys(pickedLook()).length) {
    keepLook({});
    showCachedSettings(cachedSettings());
  }
  S.authView = 'signin';
  S.authNote = 'signedOut';
  if (location.hash && location.hash !== '#/') history.replaceState(null, '', '#/');
  S.route = { name: 'home' };
  render();
  scrollTop();
  refreshSignInHint();
}

/** Re-reads the questions and the bank list (after an import, or when the shared banks changed elsewhere). */
export async function refreshLibrary(): Promise<void> {
  // The stamps are read first (see enterApp) but kept only once the data is here: after a failure the next check still sees a
  // difference and tries again
  const st = await fetchAuthState().catch(() => null);
  if (st?.user) noteAiService(st);
  // The bank-manager permission may have changed with the banks (a refused bank change is often the first sign of it)
  if (st?.user && S.user && st.user.id === S.user.id && (st.user.canManageBanks !== S.user.canManageBanks || (st.user.canDownloadBanks === true) !== (S.user.canDownloadBanks === true))) S.user = st.user;
  const [bank, list] = await Promise.all([fetchBank(), fetchBanksFull()]);
  setBankData(bank, list.banks, list.categories);
  renewOpenQuiz();
  if (st?.library) libraryStamp = st.library;
  if (st?.categories) categoriesStamp = st.categories;
  // Exam detail shows the questions as stored now; an import may have changed them
  S.recordCache.clear();
}

/** v3.8: an open quiz follows a bank that was corrected meanwhile, so it never teaches (or saves) by the old answer key */
function renewOpenQuiz(): void {
  const se = S.session;
  if (!se || !S.bank || S.away || se.timeUp || isSaving(se)) return;
  // v3.9: started from a page that did not know yet that these questions are gone: said at the first look at the banks (the change to the
  // quiz page asks for it), not at the end, when nothing could be saved
  const there = new Set(S.bank.questions.map((q) => q.id));
  if (S.route.name === 'quiz' && !Object.keys(se.answers).length && !se.qs.some((q) => there.has(q.id))) {
    noteDiscarded(se.key);
    clearSaved(se.key);
    S.session = null;
    navigate({ name: 'study' }, { replace: true });
    toast(t('act.start.gone'), 5000);
    return;
  }
  const next = renewQuiz(se, S.bank.questions);
  if (!next) return;
  const { changed, ...parts } = next;
  Object.assign(se, parts);
  persistSession();
  if (changed.has(se.qs[se.idx]?.id ?? '')) toast(t('quiz.updated'), 3500);
}

/** v3.1: re-reads only the bank list and the categories (an administrator moved banks or changed the categories elsewhere) */
export async function refreshBankList(): Promise<void> {
  const st = await fetchAuthState().catch(() => null);
  const list = await fetchBanksFull();
  if (!S.bank) return;
  setBankData(S.bank, list.banks, list.categories);
  if (st?.categories) categoriesStamp = st.categories;
}

/** Exam detail, cached per record */
export async function loadRecord(id: number): Promise<RecordDetail> {
  const hit = S.recordCache.get(id);
  if (hit) return hit;
  const d = await fetchRecord(id);
  S.recordCache.set(id, d);
  return d;
}

/**
 * After one POST /api/banks/delete or /api/banks/sheets/delete (`sheets`): the deleted questions leave the memory at once.
 * v3.5: the answer has no questions; call refreshAfterDelete() once after the last delete.
 */
export function applyBankDeleted(d: BankDeleted, id: number, sheets?: readonly string[]): void {
  if (S.bank) setBankData(withoutDeleted(S.bank, id, sheets), d.banks);
  S.progress = d.progress;
  S.recordCache.clear();
}

/**
 * v3.5: once after the deletes of one action: reads the library with its stamp (so the next page change reads nothing) and the
 * records (some may be gone or now point at a deleted bank). Never fails: the deletes are done, and the next check tries again.
 */
export async function refreshAfterDelete(): Promise<void> {
  await Promise.allSettled([refreshLibrary(), refreshStudy()]);
}

/** After POST /api/records/delete */
export function applyRecordsDeleted(d: RecordsDeleted): void {
  // v0.9: the saved AI summaries of the records that are gone are forgotten (an open window stays open)
  const left = new Set(d.records.map((r) => r.id));
  for (const r of S.records ?? []) if (!left.has(r.id)) dropAiSummary(r.id, r.at);
  setRecords(d);
  S.progress = d.progress;
  const keep = new Set(d.records.map((r) => r.id));
  for (const id of [...S.recordCache.keys()]) if (!keep.has(id)) S.recordCache.delete(id);
}

// ---------------------------------------------------------------- exams

/** Options of a new session: `limit` = the time limit of an exam in seconds (TL-2; ignored for a practice) */
export interface StartOptions {
  limit?: number | null;
  /** v3.9: what the questions were drawn from, or for earlier questions again the choice of that set */
  choice?: Choice | null;
  /** v3.8: the unfinished sessions given up for this one (every device hears about it) */
  replaces?: readonly string[];
}

export function startSession(all: Question[], mode: Mode, kind: AttemptKind = 'exam', opts: StartOptions = {}): void {
  // v3.5: a finished quiz whose save failed may still have the saved copy this one replaces (submit()): its request is kept and
  // sent by itself. Not when that copy is gone (discarded on Exam & practice) or another quiz's
  const u = S.result?.unsaved;
  const slot = storedSessionKey();
  const waits = slot != null && isUnsentKey(slot);
  const kept = slot != null && (waits || (u != null && u.state !== 'saved' && u.body.key === slot));
  if (u && kept && !waits) keepUnsent({ ...u.body, finishedAt: u.finishedAt, ...(u.ask ? { ask: true, rev: u.rev } : {}) });
  const newKey = newSessionKey();
  beginSaved(newKey, opts.replaces ?? [], kept && slot != null ? [slot] : []);
  S.away = null;
  // (no more than one record can hold; the count field of Exam & practice says so before)
  const qs = all.length > MAX_QUIZ ? all.slice(0, MAX_QUIZ) : all;
  S.session = {
    qs, answers: {}, flags: new Set(), idx: 0, base: 0, t0: startClock(), mode,
    sheets: recordSheets(mode, qs, opts.choice), choice: opts.choice ?? null,
    kind, checked: new Set(), key: newKey, startedAt: Math.floor(Date.now() / 1000),
    limit: kind === 'exam' && opts.limit != null ? opts.limit : null, warned: false, timeUp: false,
    strikes: {},
    // Every new session starts from the default question language (Settings); the quiz switch changes only the session
    lang: S.settings.questionLang,
  };
  persistSession();
  navigate({ name: 'quiz' });
}

/**
 * Starts an exam or (v0.6.5) a practice; if an unfinished exam or practice is saved, asks before replacing it (the texts
 * name what is saved and what starts). Used by the home, result and records pages. A finished quiz that could not be saved is
 * not lost by starting another one (startSession keeps it), so nothing is asked for it.
 * v3.9: a result or a record on the screen can hold questions that are gone by now (its bank was deleted): they are left out.
 */
export async function startExam(wanted: Question[], mode: Mode, kind: AttemptKind = 'exam', opts: StartOptions = {}): Promise<void> {
  if (!wanted.length) return;
  const there = new Map(S.bank?.questions.map((q) => [q.id, q]));
  const qs = wanted.flatMap((q) => there.get(q.id) ?? []);
  if (!qs.length) {
    toast(t('act.start.gone'), 5000);
    refreshLibrary().then(render, () => {});
    return;
  }
  const others = unfinishedList().map((u) => u.sv).filter((sv) => sv.key !== S.result?.unsaved?.body.key);
  const saved = others[0];
  if (saved) {
    const savedPractice = saved.kind === 'practice';
    const n = others.length;
    const ok = await ask({
      title: n > 1 ? t('quiz.overwrite.manyTitle', { n }) : savedPractice ? t('quiz.overwrite.practiceTitle') : t('act.overwrite.title'),
      body: n > 1 ? t('quiz.overwrite.manyBody', { n })
        : savedPractice ? t('quiz.overwrite.practiceBody') : kind === 'practice' ? t('quiz.overwrite.examBody') : t('act.overwrite.body'),
      ok: kind === 'practice' ? t('quiz.overwrite.practiceOk') : t('act.overwrite.ok'),
      cancel: t('act.overwrite.cancel'),
      danger: true,
    });
    if (!ok) return;
  }
  startSession(qs, mode, kind, { ...opts, replaces: others.map((sv) => sv.key) });
}

/** Continues an unfinished session: the one of this browser, or (`key`) any of the account's */
export function resumeSession(key?: string): void {
  // (what `takeSaved` gives, not what is stored then: the storage may be full)
  const st = key === undefined ? null : takeSaved(key);
  const sv = key === undefined ? loadSaved(S.bank) : st && readState(st, S.bank);
  if (!sv) {
    render();
    return;
  }
  reopened(sv);
  openSession(sv, true);
  if (sv.dropped) toast(tn('act.resume.dropped', sv.dropped));
  navigate({ name: 'quiz' });
  afterOpen();
}

/** Home's resume card of a session whose time ran out (TL-6): resumes it and submits at once (answering stays impossible) */
export function resumeAndSubmit(key?: string): void {
  resumeSession(key);
}

/** "Save and exit" on the quiz page */
export function leaveQuiz(opts?: { byBack?: boolean }): void {
  const covered = S.away != null;
  // v3.3 (owner decision 3): the quiz's entry is replaced (a browser tab goes back over it when it was pushed from Exam &
  // practice), so the browser's back does not open the quiz again and the first Back leaves Exam & practice
  navigate({ name: 'study' }, { replace: true });
  // v3.3: back (Android / desktop installed app) saves without asking; say so once Exam & practice is drawn (the toast sits
  // above the quiz's action bar otherwise). The click handler passes an event, not options.
  if (opts?.byBack === true && !covered) void whenRouteApplied('study').then(() => toast(t('quiz.leftSaved'), 5000));
}

export function go(i: number): void {
  const se = S.session;
  if (!se || S.away || i < 0 || i >= se.qs.length || timeIsUp(se)) return;
  cancelAdvance();
  se.idx = i;
  movedAt = performance.now();
  persistSession();
  render();
  scrollTop();
}

/** v3.8: a quick second tap on Next must not press Finish, which takes its place on the last question (null: something was done there) */
const SECOND_TAP_MS = 600;
let movedAt: number | null = null;
export const justMoved = (): boolean => movedAt != null && performance.now() - movedAt < SECOND_TAP_MS;

/** The language the questions of this session are shown in: it changes only the session (saved with it), never the settings. */
export function setSessionLang(code: QuestionLang): void {
  const se = S.session;
  if (!se || S.away || se.lang === code) return;
  se.lang = code;
  persistSession();
  redrawInPlace(); // only swaps the text; answers, flags and the timer live in S.session and are unaffected
}

function syncQuiz(): void {
  movedAt = null;
  runRefreshers();
  persistSession();
}

// Auto-advance (setting): single choice after a pick, hotspot when its last open item gets a choice; never multi-choice, never on deselect.
let advanceTimer: number | undefined;
const ADVANCE_DELAY_MS = 350;

function cancelAdvance(): void {
  if (advanceTimer !== undefined) window.clearTimeout(advanceTimer);
  advanceTimer = undefined;
}

function scheduleAdvance(): void {
  const se = S.session;
  // Practice: the feedback on the answer is the point, so the page never moves on by itself
  if (!se || se.kind === 'practice' || !S.settings.autoAdvance || se.idx >= se.qs.length - 1) return;
  // v2.7: no auto-advance while the phone answer sheet (drawer) is open: the page under it must not be rebuilt
  if (document.documentElement.classList.contains('qz-sheet-open')) return;
  const idx = se.idx;
  cancelAdvance();
  advanceTimer = window.setTimeout(() => {
    advanceTimer = undefined;
    if (S.session === se && se.idx === idx && S.route.name === 'quiz' && !document.querySelector('dialog[open]') && !document.documentElement.classList.contains('qz-sheet-open')) go(idx + 1);
  }, ADVANCE_DELAY_MS);
}

/** The toggle + sort + delete-empty code of a pick; returns true when the key was added to the answer */
function applyPick(se: Session, q: Question, key: string): boolean {
  let a = (se.answers[q.id] as string[] | undefined) ?? [];
  const adding = !a.includes(key);
  if (q.kind === 'single') a = adding ? [key] : [];
  else a = adding ? [...a, key].sort() : a.filter((k) => k !== key);
  if (a.length) se.answers[q.id] = a;
  else delete se.answers[q.id];
  return adding;
}

export function pick(q: Question, key: string): void {
  const se = S.session;
  if (!se || ignoredWhileSaving(se) || timeIsUp(se) || isLocked(se.kind, se.checked, q.id)) return;
  const adding = applyPick(se, q, key);
  // v3.4: a key is never both picked and struck
  if (adding) se.strikes = withStrike(se.strikes, q.id, key, false);
  syncQuiz();
  if (q.kind === 'single' && adding) scheduleAdvance();
  else cancelAdvance();
}

/** v3.4: crosses an option out or restores it (the user's own mark, not an answer). Crossing the picked option un-picks it
 *  through the same code as pick(); never advances. */
export function toggleStrike(q: Question, key: string): void {
  const se = S.session;
  if (!se || ignoredWhileSaving(se) || timeIsUp(se) || isLocked(se.kind, se.checked, q.id) || !canStrike(q) || !q.options.some((o) => o.key === key)) return;
  const { on, unpick } = strikeToggle(se.strikes, q.id, se.answers[q.id], key);
  if (unpick) applyPick(se, q, key);
  se.strikes = withStrike(se.strikes, q.id, key, on);
  cancelAdvance();
  syncQuiz();
}

export function pickItem(q: Question, i: number, j: number): void {
  const se = S.session;
  if (!se || ignoredWhileSaving(se) || timeIsUp(se) || isLocked(se.kind, se.checked, q.id)) return;
  const cur = se.answers[q.id];
  const a: Array<number | null> = Array.isArray(cur) ? (cur.slice() as Array<number | null>) : Array<number | null>(q.items.length).fill(null);
  const adding = a[i] !== j;
  a[i] = adding ? j : null;
  if (a.every((x) => x == null)) delete se.answers[q.id];
  else se.answers[q.id] = a;
  syncQuiz();
  // Only the pick that fills the last open item advances; correcting an item of a complete question stays on it
  if (adding && completes(q, cur, se.answers[q.id])) scheduleAdvance();
  else cancelAdvance();
}

/**
 * Practice: checks the answer of a question (something must be chosen). The question is locked from then on, and the page is
 * drawn again to show right / wrong, the correct answer and the explanation.
 */
export function checkAnswer(q: Question): void {
  const se = S.session;
  if (!se || ignoredWhileSaving(se) || timeIsUp(se) || se.kind !== 'practice' || se.checked.has(q.id) || !Array.isArray(se.answers[q.id])) return;
  se.checked.add(q.id);
  se.strikes = withoutQuestion(se.strikes, q.id);
  checkedHere = q.id;
  movedAt = null;
  cancelAdvance();
  persistSession();
  // Keep the page where it is: the feedback opens under the options, where the eyes already are (pages/quiz.ts brings the verdict
  // above the pinned bar when it is not)
  redrawInPlace();
}

/** v3.8: the question whose answer was checked last on this page (one checked on another device gets no effect and no focus) */
let checkedHere: string | null = null;
export const wasCheckedHere = (id: string): boolean => checkedHere === id;

export function toggleFlag(q: Question): void {
  const se = S.session;
  if (!se || ignoredWhileSaving(se) || timeIsUp(se)) return;
  if (se.flags.has(q.id)) se.flags.delete(q.id);
  else se.flags.add(q.id);
  syncQuiz();
}

// ---------------------------------------------------------------- the session on several devices (v3.8, state/saved-sync.ts)

/** The open quiz was finished or given up elsewhere while this page was closed: the quiz route shows it once (`settle`) */
let endedAtStart: { state: SavedState; away: Away } | null = null;

/**
 * Another device answered something: it is added to the open quiz; drawn again only when the question on screen changed. `clock`:
 * the seconds used are these now (this page was in the background while the other device went on), else the longer time counts
 */
function mergeSession(s: SavedState, clock?: number): SavedState | null {
  const se = S.session;
  const sv = readState(s, S.bank);
  if (!se || !sv || sv.key !== se.key) return null;
  const before = stateFrom(toSave(se));
  const id = se.qs[se.idx]?.id ?? '';
  Object.assign(se, { answers: sv.answers, flags: sv.flags, checked: sv.checked, strikes: sv.strikes, warned: se.warned || sv.timed.warned });
  const used = clock ?? sv.elapsed;
  if (clock != null || used > elapsed()) Object.assign(se, { base: used, t0: Date.now() });
  const now = stateFrom(toSave(se));
  if (S.route.name === 'quiz' && S.phase === 'ready' && !S.authView) {
    if (questionSig(before, id) !== questionSig(now, id)) redrawInPlace();
    else if (dirtyIds(before, now).length) runRefreshers();
  }
  return now;
}

/** The person is back at this device: the open quiz becomes the newest state of the session (its clock too) */
function joinSession(s: SavedState, from: 'device' | 'window' | null): void {
  const sv = readState(s, S.bank);
  const se = S.session;
  const shown = se?.qs[se.idx]?.id;
  cancelAdvance();
  closeAllDialogs();
  if (!sv) {
    // None of its questions is in the question banks of this page
    S.session = null;
    S.away = null;
    navigate({ name: 'study' }, { replace: true });
    return;
  }
  openSession(sv, false);
  if (S.route.name === 'quiz') {
    redrawInPlace();
    if (S.session?.qs[S.session.idx]?.id !== shown) scrollTop();
  }
  if (from) toast(t(from === 'device' ? 'quiz.sync.joined' : 'quiz.sync.joinedWindow'), 3500);
  afterOpen();
}

/** The covered quiz takes the newest state this browser knows (nothing for one that is over) */
function joinNewest(a: Away): void {
  const s = a.kind === 'moved' || a.kind === 'window' ? savedState(a.key) : null;
  if (s) joinSession(s, a.kind === 'moved' ? 'device' : 'window');
}

/** The open quiz goes on elsewhere or is over: its clock stops and the page is covered (pages/quiz.ts draws S.away) */
function coverSession(a: Away): void {
  const se = S.session;
  if (!se || se.key !== a.key) return;
  // Finish was pressed here on a session that was given up elsewhere: the answers are saved all the same
  if (submitting === se.key && a.kind === 'discarded' && !timeUpRunning) return;
  Object.assign(se, { base: elapsed(), t0: Date.now(), stopped: true });
  S.away = a;
  cancelAdvance();
  closeAllDialogs();
  if (S.route.name === 'quiz') render();
}

/** 在这里继续 on the covered quiz: goes on with the newest state; the other device or window learns that it moved here */
export function continueHere(): void {
  const a = S.away;
  const st = a ? takeSaved(a.key) : null;
  const sv = st ? readState(st, S.bank) : null;
  if (!sv) {
    leaveQuiz();
    return;
  }
  openSession(sv, true);
  render();
  scrollTop();
  afterOpen();
}

setSavedHost({
  open: () => (S.session && !S.away && sending !== S.session.key ? S.session.key : null),
  used: elapsed,
  covered: () => (S.session && (S.away?.kind === 'moved' || S.away?.kind === 'window') ? S.away.key : null),
  merge: mergeSession,
  join: joinSession,
  away: coverSession,
  dropped: (state, how, recordId) => {
    if (S.phase === 'loading' && S.route.name === 'quiz' && !S.session) endedAtStart = { state, away: { kind: how, key: state.key, recordId } };
  },
  list: (rows) => {
    S.unfinished = rows;
  },
  changed: drawCardNews,
  check: () => checkSession('back'),
});

// ---------------------------------------------------------------- the time limit of an exam (v1.1, TL-3 ... TL-6)

/**
 * TL-5: whether the time of a timed exam is up, read from the clock every time (a background tab ticks a second or a minute
 * late), never only from the flag the tick sets.
 */
export function checkTimeUp(se: Session): boolean {
  return se.limit != null && (se.timeUp || isTimeUp(se.limit, elapsed()));
}

/** Input guard: when the time is up, the input is ignored and the time-up steps start (true) */
function timeIsUp(se: Session): boolean {
  if (!checkTimeUp(se)) return false;
  startTimeUp();
  return true;
}

let timeUpRunning = false;
let prevLeft: { se: Session; left: number } | null = null;
/** v3.7: the session whose 30-minute notice came while a full-screen picture covered the page */
let coveredNotice: Session | null = null;

/** The time is up on this page (also while the server is asked below): the quiz page draws the locked overlay */
export const isTimeUpShown = (se: Session): boolean => se.timeUp || timeUpRunning;

/** v3.8: how long a time-up waits for the server's answer, and a submit for the last answers to arrive */
const ASK_MS = 3000;
/** A device that has just woken up has no network for some seconds: without an answer the question is asked so many times */
const ASKS = 3;
const SETTLE_MS = 2000;

/**
 * TL-5 steps 1 - 4: closes every dialog, locks the page (the overlay is drawn by the quiz page, `isTimeUpShown`), marks and saves
 * the session and submits without a confirm. One run at a time; nothing while the sign-in page is showing (the run starts again
 * after signing in, `afterOpen`). v3.8: an exam is never submitted by a device that is not the one in use: the server is asked
 * first whether it goes on elsewhere (no answer: submitted as before).
 */
export function startTimeUp(): void {
  const se = S.session;
  if (!se || se.limit == null || timeUpRunning || submitting || S.authView || S.away) return;
  timeUpRunning = true;
  persistSession();
  closeAllDialogs();
  cancelAdvance();
  render();
  void endByTime(se).finally(() => {
    timeUpRunning = false;
    // The exam goes on after all (it still has time on the other device): the overlay drawn above goes away
    if (S.route.name === 'quiz' && S.session && !S.away && !S.authView && !isTimeUpShown(S.session)) redrawInPlace();
  });
}

async function endByTime(se: Session): Promise<void> {
  let told = false;
  for (let i = 0; i < ASKS && !told; i += 1) {
    told = await askSaved(ASK_MS);
    // It goes on or has ended elsewhere (the page is covered or shows the newer state), it was left, or the sign-in page came up
    if (S.session !== se || S.away || S.authView) return;
    // What waited here has reached the server meanwhile, and its answer brought the clock of the device that went on
    if (!checkTimeUp(se)) return;
  }
  se.timeUp = true;
  persistSession();
  await submit({ end: 'timeUp', once: !told });
}

/**
 * The 1-second tick of a timed exam (the quiz page's interval): the time-up check, the 30-minute notice (TL-4) and the
 * screen-reader lines at 5 minutes and 1 minute. Returns the seconds left (null for an untimed session).
 */
export function examTick(): number | null {
  const se = S.session;
  if (!se || se.limit == null || S.route.name !== 'quiz' || S.away) return null;
  if (checkTimeUp(se)) {
    startTimeUp();
    return 0;
  }
  const left = remaining(se.limit, elapsed());
  // v3.8: shown for time in the background that did not count after all (somebody went on elsewhere): it comes again when it is due
  if (left > NOTICE_AT) se.warned = false;
  if (noticeDue(se.limit, left, se.warned)) {
    se.warned = true;
    persistSession();
    if (document.querySelector('dialog.fig-view[open]')) coveredNotice = se;
    showNotice30();
  }
  const before = prevLeft && prevLeft.se === se ? prevLeft.left : left;
  const due = srDue(se.limit, before, left);
  if (due) {
    const live = document.getElementById('quiz-sr');
    if (live) live.textContent = t(due === 'm5' ? 'quiz.sr5min' : 'quiz.sr1min');
  }
  prevLeft = { se, left };
  return left;
}

function showNotice30(): void {
  const text = t('quiz.notice30');
  toast(text, 6000);
  const live = document.getElementById('quiz-sr-alert');
  if (live) live.textContent = text;
}

/** v3.7: the full-screen picture was closed: a 30-minute notice that it covered is shown again (once, only in the same exam) */
export function repeatExamNotice(): void {
  const se = coveredNotice;
  coveredNotice = null;
  if (!se || se !== S.session || se.timeUp || S.route.name !== 'quiz') return;
  // The same words again are announced only when the region was empty before
  const live = document.getElementById('quiz-sr-alert');
  if (live) live.textContent = '';
  window.setTimeout(showNotice30, 50);
}

/** After a session is opened or resumed (a reload, a resume, the sign-in page leaving): a timed exam whose time is up ends now (TL-5) */
function afterOpen(): void {
  queueMicrotask(() => {
    // No route check: a resume navigates by hash change, which lands after this microtask
    const se = S.session;
    if (se && checkTimeUp(se)) startTimeUp();
  });
}

/**
 * TL-6: the countdown pauses at the moment the page goes away (it is closed; behind another app or tab it goes on, v3.8: a quiz
 * without a limit stands still there too). On `pagehide` and when the page becomes hidden, an exam or practice on the quiz page is
 * saved; when the page is visible (or restored from the cache) again the time limit is checked before anything else. Called once
 * from `boot()`.
 */
export function installSessionGuards(): void {
  const save = (e: Event): void => {
    pageLeft = e.type === 'pagehide';
    elapsed();
    if (S.route.name === 'quiz') persistSession();
    // v3.1: the last changes go out with keepalive, so they survive the page being closed
    hideSaved();
  };
  const check = (): void => {
    pageLeft = false;
    elapsed();
    const se = S.session;
    if (se && S.route.name === 'quiz' && checkTimeUp(se)) startTimeUp();
  };
  window.addEventListener('pagehide', save);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', (e) => {
    if (document.visibilityState === 'hidden') save(e);
    else check();
  });
}

/** The key of the exam / practice whose result is being saved (null = none) */
let submitting: string | null = null;
/** v3.8: the same, once the last changes were told and the request itself is on its way */
let sending: string | null = null;

/**
 * v3.5: the answers of this session are on their way to the server. A change now would not be in the saved result, so the
 * answer actions ignore it. By key: another quiz opened meanwhile (or the same one, left and continued) is told apart.
 */
export const isSaving = (se: Session): boolean => submitting === se.key;

/** The guard of the answer actions: the finish buttons show the save, the options and marks look as usual, so an ignored tap says why */
function ignoredWhileSaving(se: Session): boolean {
  // v3.8: the page is covered, the session goes on elsewhere
  if (S.away) return true;
  if (!isSaving(se)) return false;
  toast(t('common.saving'));
  return true;
}

export interface SubmitOptions {
  /** 'timeUp': the time ran out - no confirm, the result page shows the time-up banner (TL-5) */
  end?: EndKind;
  /**
   * v3.8: the save is tried once. The server did not say whether the exam goes on elsewhere, and a try that reaches it seconds
   * later, when the network is back, would end the exam under the hands of somebody else
   */
  once?: boolean;
}

/**
 * Submits the exam / finishes the practice: confirm first, then save the result; the saved session is cleared only after
 * saving succeeded (on failure the answers are still there, so it can be submitted again). An exam always asks (TL-5a: the
 * wording says what the not-completed questions mean); a practice asks only when some questions were not checked (they
 * count as not answered). At time-up (`end: 'timeUp'`) nothing is asked.
 */
export async function submit(opts: SubmitOptions = {}): Promise<void> {
  const se = S.session;
  if (!se) return;
  if (submitting) {
    // One save at a time; pressing Finish again (or in another quiz) while it runs says so
    toast(t('common.saving'));
    return;
  }
  // The time ran out while the button was pressed: it becomes the time-up submit, without a confirm
  if (opts.end !== 'timeUp' && checkTimeUp(se)) {
    startTimeUp();
    return;
  }
  const end: EndKind = opts.end === 'timeUp' ? 'timeUp' : 'submit';
  const exam = se.kind === 'exam';
  cancelAdvance();
  if (end === 'submit') {
    const open = openCount(se.kind, se.qs, se.answers, se.checked);
    // QZ-9: the dialog names the open and the marked questions (up to 10 numbers each)
    const numsText = (nums: number[]): string => {
      const { shown, more } = listNumbers(nums);
      const list = shown.join(t('quiz.dlg.sep'));
      return more > 0 ? t('quiz.dlg.numsMore', { list, n: more }) : t('quiz.dlg.nums', { list });
    };
    const openNums = openNumbers(se.kind, se.qs, se.answers, se.checked);
    // v3.5: the listed numbers add up to the title; the partly answered hotspots, which the title leaves out, have their own line
    const listNums = dialogOpenNumbers(se.kind, se.qs, se.answers, se.checked);
    const partNums = openNums.filter((i) => !listNums.includes(i));
    const flagNums = se.qs.flatMap((q, i) => (se.flags.has(q.id) ? [i + 1] : []));
    const withLists = (body: string): string[] => [
      body, ...(listNums.length ? [t(exam ? 'quiz.dlg.open' : 'quiz.dlg.unchecked', { nums: numsText(listNums) })] : []),
      ...(partNums.length ? [t('quiz.dlg.part', { nums: numsText(partNums) })] : []), ...(flagNums.length ? [t('quiz.dlg.flag', { nums: numsText(flagNums) })] : []),
    ];
    // v3.8: the way back names where it goes: the first open question (else the first marked one). It stays here when this is one
    const here = se.idx + 1;
    const wanted = openNums.length ? openNums : flagNums;
    const target = wanted.includes(here) ? undefined : wanted[0];
    const back = (stay: string): string => (target === undefined ? stay : t('act.submit.goTo', { n: target }));
    let answer: 'ok' | 'back' | 'dismiss';
    if (!exam) {
      answer = !open ? 'ok' : await askBack({
        title: tn('quiz.practice.finish.openTitle', open), body: withLists(t('quiz.practice.finish.openBody')), ok: t('quiz.practice.finish'), cancel: back(t('act.submit.back')),
      });
    } else {
      // TL-5a, every exam: `empty` = questions with no answer (not completed); `open` also counts partly answered hotspots
      const empty = se.qs.filter((q) => isEmptyAnswer(se.answers[q.id])).length;
      const c = submitConfirm(open, empty);
      const dlg = c.kind === 'empty'
        ? {
          title: tn('act.submit.emptyTitle', empty),
          body: withLists(c.partial > 0 ? `${t('act.submit.emptyBody')} ${tn('act.submit.partialMore', c.partial)}` : t('act.submit.emptyBody')),
          ok: t('act.submit.ok'), cancel: back(t('act.submit.back')), safe: true,
        }
        : c.kind === 'partial'
          ? { title: tn('act.submit.partialTitle', open), body: withLists(t('act.submit.partialBody')), ok: t('act.submit.ok'), cancel: back(t('act.submit.back')), safe: true }
          : { title: t('act.submit.confirmTitle'), body: withLists(t('act.submit.confirmBody')), ok: t('act.submit.ok'), cancel: back(t('act.submit.check')) };
      answer = await askBack(dlg);
    }
    // Covered meanwhile: the dialog was closed by that
    if (S.away) return;
    if (answer !== 'ok' || S.session !== se) {
      // Only the button goes there (Esc just closes the dialog); not when the time ran out meanwhile
      if (answer === 'back' && S.session === se && !se.timeUp && target !== undefined) go(target - 1);
      return;
    }
    // The time may have run out while the confirm was open: the time-up submit takes over (nothing more is asked)
    if (checkTimeUp(se)) {
      startTimeUp();
      return;
    }
  }

  submitting = se.key;
  runRefreshers(); // the finish buttons show it
  // v3.5: the user can leave during the save and open another quiz; that one (and its saved copy) is not touched. By key, not
  // by object: the same quiz left and continued is a new object with the same key, and it ends here.
  const otherOpen = (): boolean => S.session != null && S.session.key !== se.key;
  try {
    // v3.8: what is not on the server yet goes first (another device's answers may come back with it). Finished or going on
    // elsewhere: the page is covered now, and there is no second record
    await settleSaved(SETTLE_MS, end === 'timeUp');
    if (S.away?.key === se.key) return;
    const live = S.session?.key === se.key ? S.session : null;
    if (live && live !== se) {
      // Its newest state took its place meanwhile: that one decides whether its time is up, or it is what gets submitted
      if (end === 'timeUp') return;
      Object.assign(se, live);
    } else if (!live) {
      // Left meanwhile: what another device had added is in the stored copy
      const c = readCopy();
      const sv = c?.state.key === se.key ? readState(c.state, S.bank) : null;
      if (sv) Object.assign(se, { answers: sv.answers, checked: sv.checked });
    }
    sending = se.key;
    // A practice counts its unchecked questions as not answered (see domain/practice.ts); an exam marks its not-completed
    // questions (TL-7) and sends no answer for them
    const graded = finalResults(se.kind, se.qs, se.answers, se.checked);
    const results: ResultRow[] = exam ? markUnanswered(graded, 'exam') : graded;
    const timed = timedOf(se);
    // (by the quiz itself: it may have been left while its last changes were sent)
    const seconds = exam ? recordSeconds(se.limit, elapsedOf(se)) : Math.floor(elapsedOf(se));
    let prev = null;
    let saved = false;
    // The results that count: all of them, unless the server left out questions that no longer exist (v0.6.5)
    let counted = results;
    let notCounted = 0;
    let recordId: number | null = null;
    /** v3.8: this quiz had been saved before, with other answers: that record counts */
    let first = false;
    let unsavedBody: AttemptRequest | null = null;
    const finishedAt = Date.now();
    /** The result is in the list that is sent by itself */
    let auto = false;
    /** The server must say first whether the exam goes on elsewhere (unsent-results.ts) */
    let toAsk: { ask: true; rev: number | undefined } | null = null;
    try {
      const body: AttemptRequest = {
        results: results.map((r) => {
          const a = exam ? examAnswer(r.ans, r.correct) : r.ans;
          return { id: r.q.id, correct: r.correct, answer: Array.isArray(a) ? a : null };
        }),
        sheets: se.sheets, mode: se.mode, seconds, kind: se.kind, key: se.key, startedAt: se.startedAt, ...attemptTail(se.kind, timed, end),
      };
      unsavedBody = body;
      // One save after the other, so the progress of the last answer is the newest (an older result that hangs does not hold it up)
      if (unsentRun) await Promise.race([unsentRun, new Promise((r) => window.setTimeout(r, SETTLE_MS))]);
      // the client retries a lost connection or a 502 / 503 / 504 by itself (api/client.ts retryPlan): the save is idempotent
      const answer = await submitAttempt(body, opts.once);
      const gone = answer.notCounted;
      unsavedBody = null;
      recordId = answer.recordId ?? null;
      first = answer.differs === true;
      S.progress = progressOf(answer);
      saved = true;
      clearSaved(se.key);
      noteFinished(se.key);
      ({ counted, left: notCounted } = countedResults(results, gone));
      const second = S.progress?.history[1];
      // "Last time": the previous result of the same kind and mode
      if (second && second.mode === se.mode && kindOf(second) === se.kind) prev = second;
    } catch (e) {
      const gone = e instanceof ApiError && e.status === 409;
      if (!gone && unsavedBody) {
        // Its saved copy is no longer there (another quiz took the place): this request is the only copy, so it is kept and
        // sent again by itself (sendUnsent)
        if (storedSessionKey() !== se.key) {
          keepUnsent({ ...unsavedBody, finishedAt });
          auto = true;
          noteFinished(se.key);
        } else if (!S.authView && mayWorkLater(e)) {
          // v3.8: only the network or the server failed: it is finished, not unfinished again. The request is sent by itself, and
          // that ends the session on the other devices too. After a time-up without an answer of the server (`once`) this page
          // does not know whether the exam goes on elsewhere: that is asked before it is sent, and the answers stay until then
          if (end === 'timeUp' && opts.once === true) toAsk = { ask: true, rev: savedRev(se.key) };
          auto = keepUnsent({ ...unsavedBody, finishedAt, ...toAsk });
          if (!auto) dropUnsent(se.key);
          else if (!toAsk) noteFinished(se.key);
        }
      }
      // Signed out meanwhile (the sign-in page is showing now): stay on the exam, so it can be submitted after signing in
      if (S.authView) return;
      if (gone) {
        // Every question of this exam was deleted while it was open (its bank is gone): it can never be saved, so drop it
        // instead of keeping it for another try, say why, and show the banks as they are now
        noteDiscarded(se.key);
        clearSaved(se.key);
        toast(errorText(e), 9000);
        const redraw = otherOpen() ? (): void => {} : render;
        if (!otherOpen()) {
          S.session = null;
          navigate({ name: 'study' });
        }
        refreshLibrary().then(redraw, () => {});
        return;
      }
      // v1.3 (A1): no toast; the result page carries a banner with a retry button (the answers stay on this device)
    }
    const other = otherOpen();
    if (!other) S.session = null;
    if (first) {
      showFirstResult(se.kind, recordId, !other);
      refreshStudy().then(redrawRecords, () => {});
      queueMicrotask(() => void sendUnsent());
      return;
    }
    // With another quiz open, the result page is not shown (a result that could not be saved is kept above)
    if (!other) S.result = {
      results: counted, seconds, mode: se.mode, choice: se.choice, prev, recordId, notCounted, kind: se.kind, key: se.key, startedAt: se.startedAt,
      limit: exam ? se.limit : null, ended: exam ? end : null,
      ...(unsavedBody ? { unsaved: { body: unsavedBody, state: 'unsaved' as const, finishedAt, auto, ...toAsk } } : {}),
    };
    noteChoice({ recordId, mode: se.mode, choice: se.choice });
    if (!other) S.rvFilter = defaultFilter(resultCounts(counted));
    // v3.3 (owner decision 3): the finished quiz's entry is replaced, so back from the result never opens it again (a quiz
    // started from a result page in a browser tab: back over its entry to that result entry, which shows the new result)
    if (!other) navigate({ name: 'result' }, { replace: S.route.name === 'quiz' });
    else if (unsavedBody) toast(t('result.unsaved.auto'), 9000);
    // The other quiz shows none of what is refreshed here, so it is not redrawn under the user's hands
    const redraw = other ? (): void => {} : render;
    // Some questions were deleted meanwhile: the banks in memory are out of date too
    if (notCounted) refreshLibrary().then(redraw, () => {});
    // The save answered with the record's id (v0.9); the list of records is refreshed for the pages that show it
    if (saved) refreshStudy().then(redrawRecords, () => {});
    // The network works again: an earlier result that could not be saved goes out too
    if (saved) queueMicrotask(() => void sendUnsent());
  } finally {
    submitting = null;
    sending = null;
    // Still on this quiz (signed out meanwhile): its finish buttons work again. After a normal save the result page follows
    if (S.session?.key === se.key) runRefreshers();
  }
}

/** v3.8: the records were read again after a save. The result page shows none of them: drawing it a second time only took what was opened there */
function redrawRecords(): void {
  if (S.route.name !== 'result' && S.route.name !== 'quiz') render();
}

/**
 * v3.8: the server had this quiz already, with other answers: it was finished in another window or on another device before. The
 * first result counts, so the saved record is shown instead of the answers of this page; `open`: this page is free for it (else it
 * is only said)
 */
function showFirstResult(kind: AttemptKind | undefined, recordId: number | null, open: boolean): void {
  const say = (): void => toast(t(kind === 'practice' ? 'result.firstCounts.practice' : 'result.firstCounts.exam'), 9000);
  if (!open) {
    say();
    return;
  }
  S.result = null;
  const to: Route = recordId == null ? { name: 'records' } : { name: 'record', id: recordId };
  void whenRouteApplied(to.name).then(say);
  navigate(to, { replace: true });
}

/** Whether the same save can work another time: no connection, or the server failed or was too busy. A refusal stays one */
const mayWorkLater = (e: unknown): boolean =>
  !(e instanceof ApiError) || e.kind !== 'http' || e.status >= 500 || e.status === 408 || e.status === 429;

/** What a run did: `saved` = a result is on the server now, `said` = the person was told something about one */
interface SentUnsent {
  saved: boolean;
  said: boolean;
}

/** The running sendUnsent (null = none); never rejects */
let unsentRun: Promise<SentUnsent> | null = null;

/**
 * v3.5: sends the finished quizzes kept by unsent-results.ts again: after the app has loaded, when a session check succeeds
 * (every page change, the tab coming back) and after another quiz was saved. Quiet: what still fails stays for the next time.
 */
function sendUnsent(): Promise<SentUnsent> {
  unsentRun ??= runUnsent().finally(() => {
    unsentRun = null;
  });
  return unsentRun;
}

async function runUnsent(): Promise<SentUnsent> {
  const me = S.user?.id;
  const stop = (): boolean => S.user?.id !== me || S.authView != null || S.phase !== 'ready';
  let sent = false;
  let said = false;
  let library = false;
  for (const body of unsentResults()) {
    // A quiz that is finished now goes first; "Save again" is already sending this one
    if (stop() || submitting) break;
    const shown = (): ResultState | null => (S.result?.unsaved?.body.key === body.key ? S.result : null);
    if (shown()?.unsaved?.state === 'saving') continue;
    if (body.ask) {
      // The time ran out here without an answer of the server: does the exam go on on another device?
      const on = await goesOnElsewhere(body.key, ASK_MS, body.rev);
      if (stop() || submitting) break;
      if (on == null) continue;
      if (on) {
        letGoOn(body.key);
        said = true;
        continue;
      }
    }
    try {
      const answer = await submitAttempt(requestOf(body), body.ask === true);
      if (stop()) return { saved: true, said };
      dropUnsent(body.key);
      noteFinished(body.key);
      sent = true;
      if (answer.notCounted?.length) library = true;
      const R = shown();
      if (answer.differs) {
        S.progress = progressOf(answer);
        if (R) S.result = null;
        showFirstResult(body.kind, answer.recordId ?? null, R != null && S.route.name === 'result');
        said = true;
      } else if (R) showSaved(R, answer);
      else S.progress = progressOf(answer);
    } catch (e) {
      if (stop()) break;
      // No answer of the backend itself: the others would fail too
      if (!(e instanceof ApiError) || e.kind !== 'http') break;
      if (e.status !== 409 && e.status !== 400) continue;
      // It can never be saved (its questions are gone): say why, like a normal save does
      dropUnsent(body.key);
      noteDiscarded(body.key);
      const R = shown();
      if (R) delete R.unsaved;
      toast(errorText(e), 9000);
      said = true;
      library = true;
    }
  }
  const done = { saved: sent, said };
  if (!sent && !library) return done;
  await Promise.allSettled([sent ? refreshStudy() : null, library ? refreshLibrary() : null]);
  // Never under the user's hands in a quiz
  if (!stop() && S.route.name !== 'quiz') drawLater();
  return done;
}

let sendingByHand = false;
/** Whether "Send now" is running (its button waits) */
export const isSendingUnsent = (): boolean => sendingByHand;

/** v3.8: "Send now" of the line about results that wait for the network (Home, Exam & practice) */
export async function sendUnsentNow(): Promise<void> {
  if (sendingByHand) return;
  sendingByHand = true;
  render();
  let done: SentUnsent;
  try {
    // A run that had begun before may have failed without the network that is there now: then once more
    const before = unsentRun;
    done = await sendUnsent();
    if (before && !done.saved && !done.said && !S.authView && unsentResults().length) done = await sendUnsent();
  } finally {
    sendingByHand = false;
  }
  if (S.authView) return;
  // (a reason or an explanation that was just given stays on screen)
  if (!done.said) {
    if (unsentResults().length) toast(t('home.unsent.failed'), 3500);
    else if (done.saved) toast(t('result.unsaved.done'), 3500);
  }
  if (S.route.name !== 'quiz') render();
}

/** The result of an exam whose time ran out here is let go: the exam goes on on another device, where it still has time */
function letGoOn(key: string): void {
  dropUnsent(key);
  if (S.result?.key === key) {
    S.result = null;
    if (S.route.name === 'result') navigate({ name: 'study' }, { replace: true });
  }
  drawCardNews();
  toast(t('home.unsent.goesOn'), 9000);
}

/** The study progress in the answer of a save */
function progressOf(answer: AttemptResponse): typeof S.progress {
  const { notCounted: _gone, recordId: _id, duplicate: _again, differs: _other, ...progress } = answer;
  return progress;
}

/** A kept result was saved after all: fills the result page like a normal save; returns how many questions were not counted */
function showSaved(R: ResultState, answer: AttemptResponse): number {
  const u = R.unsaved;
  S.progress = progressOf(answer);
  const { counted, left } = countedResults(R.results, answer.notCounted);
  R.results = counted;
  R.notCounted = left;
  R.recordId = answer.recordId ?? null;
  noteChoice(R);
  const second = S.progress?.history[1];
  if (second && second.mode === R.mode && kindOf(second) === R.kind) R.prev = second;
  if (u) u.state = 'saved';
  S.rvFilter = defaultFilter(resultCounts(counted));
  setTimeout(() => {
    if (S.result === R && R.unsaved === u) {
      delete R.unsaved;
      // Another quiz may be open by now: nothing is redrawn under the user's hands
      if (S.route.name !== 'quiz') render();
    }
  }, 3500);
  return left;
}

/**
 * v1.3 (A1): the banner's retry. Sends the kept request again (the server answers a repeat with the first answer plus
 * `duplicate`), then fills the result page like a normal save. A failure leaves the banner for another try; a 409 (the
 * questions are gone) drops the kept result like a normal save does.
 */
export async function retryUnsavedResult(): Promise<void> {
  const R = S.result;
  const u = R?.unsaved;
  if (!R || !u || u.state !== 'unsaved') return;
  u.state = nextUnsaved(u.state, 'retry');
  render();
  try {
    // One save after the other; the kept results being sent now may include this one
    await unsentRun;
    if (S.result !== R || R.unsaved !== u || (u.state as UnsavedState) === 'saved') return;
    // v3.8: the time ran out here without an answer of the server, and the exam still has time on another device: it goes on
    if (R.ended === 'timeUp' && await goesOnElsewhere(R.key, ASK_MS, u.rev)) {
      letGoOn(R.key);
      return;
    }
    const answer = await submitAttempt(requestOf({ ...u.body, finishedAt: u.finishedAt }));
    dropUnsent(R.key);
    clearSaved(R.key);
    noteFinished(R.key);
    if (answer.differs) S.progress = progressOf(answer);
    if (S.result !== R) return;
    if (answer.differs) {
      showFirstResult(R.kind, answer.recordId ?? null, S.route.name === 'result');
      refreshStudy().then(redrawRecords, () => {});
      return;
    }
    const left = showSaved(R, answer);
    render();
    if (left) refreshLibrary().then(render, () => {});
    refreshStudy().then(redrawRecords, () => {});
  } catch (e) {
    if (S.authView || S.result !== R) return;
    if (e instanceof ApiError && e.status === 409) {
      noteDiscarded(R.key);
      clearSaved(R.key);
      dropUnsent(R.key);
      delete R.unsaved;
      toast(errorText(e), 9000);
      refreshLibrary().then(render, () => {});
    } else {
      u.state = nextUnsaved(u.state, 'fail');
      toast(errorText(e), 6000);
    }
    render();
  }
}

export const resultPercent = (good: number, total: number): number => percentOf(good, total);
