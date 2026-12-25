// App entry: applies the cached settings (first paint), maps the route to a page inside the shell, registers the redraw function, and starts.
// Before anything else, the sign-in pages: while S.authView is set, only the sign-in page, "choose a new password" or (v2.6) "set a username" is drawn.
import './styles/hand-font.css';
import './styles/main.css';
import './styles/app.css';
import './styles/plain-lines.css';
import { art, installArt } from './art/index.ts';
import { applyHandMode, handMode } from './components/hand-mode.ts';
import { studyTransport } from './api/ai.ts';
import { isTooManyRequests } from './api/client.ts';
import { installAiPanel, reanchorAiPanel } from './components/ai-panel.ts';
import { installAiSummary } from './components/ai-summary.ts';
import type { StudyUiDeps } from './components/ai-study-ui.ts';
import './components/ai-import.ts';
import { brand, pageHead } from './components/common.ts';
import { pushGateView } from './components/push-gate.ts';
import { githubLine } from './components/github-line.ts';
import { afterShellRender, installShellHandlers, refreshThemeButton, resetTopH, shell } from './components/shell.ts';
import { installTooltips } from './components/tooltip.ts';
import { localeTag, onUiTexts, setUiLang, t, uiLang, uiTextsReady, uiTextsShown } from './i18n/index.ts';
import { errorText, setAdminForTexts, studyErrorText } from './i18n/errors.ts';
import { readFeatures } from './domain/ai-features.ts';
import { renderAbout } from './pages/about.ts';
import { renderAiChat, renderAiNoAccess, renderAiUnavailable } from './pages/ai.ts';
import { renderNewPassword, renderSetName, renderSignIn } from './pages/auth.ts';
import { renderBanks } from './pages/banks.ts';
import { renderDashboard } from './pages/dashboard.ts';
import { renderForbidden } from './pages/forbidden.ts';
import { installQuizKeys, renderQuiz } from './pages/quiz.ts';
import { renderProfile } from './pages/profile.ts';
import { renderRecords } from './pages/records.ts';
import { renderResult } from './pages/result.ts';
import { renderSettings } from './pages/settings.ts';
import { renderStudy } from './pages/study.ts';
import { installAppNav, noteBackState } from './state/app-back.ts';
import { onSwipeRelease, setViewerSource, swipeHoldsRender, swipeRouteHook } from './components/edge-swipe.ts';
import { holdReload, installAppUpdate } from './state/app-update.ts';
import { assessView } from './state/dash-assess.ts';
import { currentUpload } from './state/ai-gen.ts';
import { initAppMode } from './utils/app-mode.ts';
import { boot, drawStudyNews, isRetryingStart, leaveQuiz, navigate, onRouteChange, refreshAi, retryStartup, setRenderer } from './state/actions.ts';
import { noteDrawn, watchDay } from './state/day-watch.ts';
import { aiStatus, aiStatusMissed, installAiRecheck, onCallBlockChange } from './state/ai.ts';
import { captureInstallPrompt, gateIsShown, notePushDrawn, pushGateNow, pushGatePending, registerServiceWorker } from './state/push.ts';
import { closeAllDialogs } from './utils/dialog.ts';
import { installAiGen } from './state/ai-gen.ts';
import { applySettings, watchSystemTheme } from './state/preferences.ts';
import { S, canOpenBanks, isAdmin } from './state/store.ts';
import { isAppMode } from './utils/app-mode.ts';
import { h, keepFocus, must } from './utils/dom.ts';
import { lazyPart, type LazyPart } from './utils/lazy-part.ts';
import { BAR_MQ, matches, WIDE_ART_MQ } from './utils/media.ts';
import { installPointerHold } from './utils/pointer-hold.ts';
import { toast } from './utils/toast.ts';

// The hand-written look or the plain one, before the first paint
applyHandMode(S.settings.handMode);
installArt(() => import('./art/pack.ts'), render);

function solo(...kids: Array<HTMLElement | null>): HTMLElement {
  const pic = art().waiting?.() ?? null;
  return h('div', { class: 'solo' }, h('div', { class: 'solo-brand' }, brand()), pic ? h('div', { class: 'solo-art', 'aria-hidden': 'true' }, pic) : null, kids);
}

/** The two buttons under "could not be loaded": try again, and load the whole page again */
function againButtons(again: () => void, busy = false): HTMLElement {
  return h('div', { class: 'acts' },
    h('button', { class: 'btn primary', type: 'button', id: 'part-again', disabled: busy, 'aria-busy': busy ? 'true' : null, onclick: again }, t(busy ? 'app.fatal.retrying' : 'app.fatal.retry')),
    h('button', { class: 'btn', type: 'button', onclick: () => window.location.reload() }, t('app.reload')));
}

// v3.8: the pages only administrators open are files of their own, fetched when they are opened for the first time (and ahead of
// time for administrators, see draw())
type AdminRoute = 'users' | 'logs' | 'aiSettings';
const adminPart = (name: AdminRoute, load: () => Promise<() => HTMLElement>): LazyPart<() => HTMLElement> =>
  lazyPart(load, () => { if (S.route.name === name) render(); });
const adminParts: Record<AdminRoute, LazyPart<() => HTMLElement>> = {
  users: adminPart('users', () => import('./pages/users.ts').then((m) => m.renderUsers)),
  logs: adminPart('logs', () => import('./pages/logs.ts').then((m) => m.renderLogs)),
  aiSettings: adminPart('aiSettings', () => import('./pages/ai-settings.ts').then((m) => {
    // the edge swipe finds the open viewer of a user's chats
    setViewerSource(m.activeViewer);
    return m.renderAiSettings;
  })),
};
// A failure stays on the page; opening the page again tries again
onRouteChange((from, to) => { if (from.name !== to.name && to.name in adminParts) adminParts[to.name as AdminRoute].forget(); });

function adminPage(name: AdminRoute, title: string): HTMLElement {
  const part = adminParts[name];
  const draw = part.get();
  if (draw) return draw();
  return h('div', { class: 'page' }, pageHead(title), part.failed()
    ? h('div', { class: 'err', role: 'alert' }, h('p', null, t('app.part.failed')), againButtons(() => {
      part.retry();
      render();
    }))
    : h('p', { class: 'dim', role: 'status' }, t('common.loading')));
}

/** Once, a moment after the first page of an administrator: their pages open without a wait then */
let fetchedAhead = false;
function fetchAdminPages(): void {
  if (fetchedAhead || !isAdmin()) return;
  fetchedAhead = true;
  window.setTimeout(() => {
    const go = (): void => {
      if (isAdmin()) for (const p of Object.values(adminParts)) p.prefetch();
    };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(go, { timeout: 5000 });
    else go();
  }, 1500);
}

/** The page for the current route, and its title */
function page(): { el: HTMLElement; title: string } {
  const r = S.route;
  switch (r.name) {
    case 'banks':
      // Bank managers, users who may download banks, and administrators; anyone else sees why they cannot use it (owner, v0.6.5)
      return canOpenBanks()
        ? { el: renderBanks(), title: t('nav.banks') }
        : { el: renderForbidden('forbidden.banks'), title: t('forbidden.title') };
    case 'users':
      // Administrators only; everyone else sees why (US-12), like the other administrator pages
      return isAdmin()
        ? { el: adminPage('users', t('users.title')), title: t('users.title') }
        : { el: renderForbidden('forbidden.users'), title: t('forbidden.title') };
    case 'userRecords':
    case 'userRecord':
      // v2.7: an administrator reads a user's study records (read only); the server refuses everyone else too
      return isAdmin()
        ? { el: renderRecords(r), title: t('nav.records') }
        : { el: renderForbidden('forbidden.users'), title: t('forbidden.title') };
    case 'logs':
      // Administrators only (v0.7); bank managers and users see why they cannot open it
      return isAdmin()
        ? { el: adminPage('logs', t('logs.title')), title: t('logs.title') }
        : { el: renderForbidden('forbidden.logs'), title: t('forbidden.title') };
    case 'records':
    case 'record':
      return { el: renderRecords(r), title: t('nav.records') };
    case 'wrong':
      return { el: renderRecords(r), title: t('records.wrong.title') };
    case 'result':
      return { el: renderResult(), title: t('title.result') };
    case 'settings':
      return { el: renderSettings(), title: t('nav.settings') };
    case 'profile':
      return { el: renderProfile(), title: t('profile.title') };
    case 'about':
      return { el: renderAbout(), title: t('about.title') };
    case 'ai': {
      // v0.8: decided only after the first AI status answer (or failure), so a reload never flashes "Not allowed"
      const ai = aiStatus();
      if (ai.state === 'loading') {
        return { el: h('div', { class: 'page page-ai' }, h('p', { class: 'dim', role: 'status' }, t('ai.loading'))), title: t('ai.title') };
      }
      // v1.1 (FP-3): with the `chat` feature unticked the page opens read only (the history stays readable)
      if (ai.state === 'ready' && ai.allowed) {
        return { el: renderAiChat(readFeatures(ai.features).chat || isAdmin() ? 'full' : 'readOnly'), title: t('ai.title') };
      }
      // AI+ or AI switched off, but the user has chats or memories: they can still read and delete them
      if (ai.state === 'ready' && ai.hasData) return { el: renderAiChat('readOnly'), title: t('ai.title') };
      // The AI service cannot be reached: say so (with Retry) instead of blaming the account
      if (ai.state === 'unavailable') return { el: renderAiUnavailable(), title: t('ai.title') };
      // No AI+ function / paused / the feature off, and nothing to read: say why and what to do, not a bare "Not allowed"
      return { el: renderAiNoAccess(), title: t('ai.title') };
    }
    case 'aiSettings':
      return isAdmin()
        ? { el: adminPage('aiSettings', t('ai.set.title')), title: t('ai.set.title') }
        : { el: renderForbidden('forbidden.aiSettings'), title: t('forbidden.title') };
    case 'study':
      return { el: renderStudy(), title: t('nav.study') };
    default:
      return { el: renderDashboard(), title: t('nav.home') };
  }
}

/**
 * The field an input method (Chinese, Japanese) is composing in. Rebuilding the page then would end the composition and
 * lose the word being composed, so a render asked for meanwhile (a background load, the AI status) waits until the
 * composition ends or the field loses focus.
 */
let composingIn: Element | null = null;
let renderWaiting = false;

function compositionOver(): void {
  composingIn = null;
  if (!renderWaiting) return;
  renderWaiting = false;
  // After the committing input event, so the page's state already holds the committed text
  window.setTimeout(render, 0);
}

document.addEventListener('compositionstart', (e) => {
  composingIn = e.target instanceof Element ? e.target : null;
}, true);
document.addEventListener('compositionend', compositionOver, true);
document.addEventListener('focusout', (e) => {
  if (composingIn && e.target === composingIn) compositionOver();
}, true);

/** v3.8: a background redraw waits while a button is pressed, else the click would be lost (utils/pointer-hold.ts) */
const pointerHoldsRender = installPointerHold(() => {
  if (renderWaiting) render();
});

/** Every render rebuilds the page; keepFocus puts the keyboard focus (and a text field's caret) back on the element with the same id. */
function render(): void {
  if (composingIn && composingIn.isConnected && document.activeElement === composingIn) {
    renderWaiting = true;
    return;
  }
  // v3.3 (iOS app): a page held by the finger or sliding is not rebuilt under it; drawn when the hold ends
  if (swipeHoldsRender() || pointerHoldsRender()) {
    renderWaiting = true;
    return;
  }
  composingIn = null;
  renderWaiting = false;
  keepFocus(draw);
  // v3.3: every exit of draw() ends here: remember the URL, resolve route waiters, rebuild the back depth
  noteBackState();
}

/** The route that is on the screen */
let shownAt: string | null = null;

function draw(): void {
  if (S.timer != null) window.clearInterval(S.timer);
  S.timer = null;
  const app = must<HTMLElement>('#app');

  // Pages without the shell pin nothing at the top (the quiz page sets `--top-h` itself)
  if (!(S.route.name === 'quiz' && S.session) && (S.authView || S.phase !== 'ready')) resetTopH();

  // The sign-in pages set their own document title
  if (S.authView === 'signin') {
    app.replaceChildren(renderSignIn());
    return;
  }
  if (S.authView === 'password') {
    app.replaceChildren(renderNewPassword());
    return;
  }
  if (S.authView === 'name') {
    app.replaceChildren(renderSetName());
    return;
  }
  if (S.phase === 'loading') {
    app.replaceChildren(solo(h('p', { class: 'dim', role: 'status' }, t('app.loading'))));
    document.title = t('app.name');
    return;
  }
  if (S.phase === 'fatal') {
    // Too many requests (the proxy's rate limit, still refusing after the automatic retries) is its own message: the service
    // is reachable and the sign-in is fine, so neither "cannot reach the service" nor the sign-in hint applies
    const tooMany = isTooManyRequests(S.fatal);
    app.replaceChildren(solo(h('div', { class: 'err', role: 'alert' },
      h('h2', null, t(tooMany ? 'app.tooMany.title' : 'app.fatal.title')),
      h('p', null, tooMany ? t('app.tooMany.body') : S.fatal ? errorText(S.fatal) : t('app.fatal.body')),
      tooMany ? null : h('p', { class: 'dim' }, t('app.fatal.body')),
      h('div', { class: 'acts' },
        // v1.3 (A6): try again without a full reload; the reload stays for a page that is really stale
        h('button', {
          class: 'btn primary', type: 'button', disabled: isRetryingStart(), 'aria-busy': isRetryingStart() ? 'true' : null,
          onclick: () => void retryStartup(),
        }, t(isRetryingStart() ? 'app.fatal.retrying' : 'app.fatal.retry')),
        h('button', { class: 'btn', type: 'button', onclick: () => window.location.reload() }, t('app.reload')))),
      // The page's last line, as on every page (the version part only when /api/info was read)
      githubLine()));
    document.title = t('app.name');
    return;
  }
  // v3.8: neither the texts of the language nor the English ones could be loaded
  if (!uiTextsShown()) {
    app.replaceChildren(solo(h('div', { class: 'err', role: 'alert' }, h('p', null, t('app.part.failed')), againButtons(retryTexts, retryingTexts))));
    document.title = t('app.name');
    return;
  }
  // v3.1: the notification gate replaces everything (no page, no menu) until the person chose or the device is set up
  const gate = pushGateNow();
  // The gate came up over a page (the administrator turned "require" on meanwhile): open dialogs and the menu go too
  if (gate !== 'none' && !gateIsShown()) {
    closeAllDialogs();
    S.navOpen = false;
  }
  notePushDrawn();
  if (gate === 'none' && pushGatePending()) {
    // The device is still being checked: nothing of the app shows meanwhile (it would flash before the gate)
    resetTopH();
    app.replaceChildren(solo(h('p', { class: 'dim', role: 'status' }, t('app.loading'))));
    document.title = t('app.name');
    return;
  }
  if (gate !== 'none') {
    resetTopH();
    app.replaceChildren(pushGateView(gate));
    document.title = `${t(gate === 'required' ? 'guide.gate.required.title' : 'guide.gate.choice.title')} - ${t('app.name')}`;
    return;
  }
  if (S.route.name === 'quiz' && S.session) {
    app.replaceChildren(renderQuiz());
    reanchorAiPanel();
    document.title = `${t('title.quiz', { i: S.session.idx + 1, n: S.session.qs.length })} - ${t('app.name')}`;
    return;
  }
  const p = page();
  noteDrawn();
  // v3.9: another page comes in softly (once: a page that is only drawn again stays still). Not in the iPhone app: there it slides in, and after
  // a swipe back it is under the finger already
  const at = JSON.stringify(S.route);
  if (shownAt !== null && shownAt !== at && !isAppMode('ios')) p.el.classList.add('page-in');
  shownAt = at;
  app.replaceChildren(shell(p.el));
  // The bar's measured height (`--top-h`) and the menu's height first: the AI+ panel's scroll rule reads them
  afterShellRender();
  reanchorAiPanel();
  document.title = `${p.title} - ${t('app.name')}`;
  fetchAdminPages();
}

let retryingTexts = false;
function retryTexts(): void {
  if (retryingTexts) return;
  retryingTexts = true;
  render();
  void uiTextsReady().then(() => {
    retryingTexts = false;
    render();
  });
}

// v3.8: the texts of a language arrive after setUiLang(): the page is drawn again in it. At the start the loading line and the
// sign-in pages are complete without them (i18n/texts.ts `isStartKey`), so nothing is drawn twice there.
onUiTexts({
  changed: (other) => {
    document.documentElement.lang = localeTag();
    if (other || (S.phase === 'ready' && !S.authView)) render();
  },
  failed: () => {
    document.documentElement.lang = localeTag();
    toast(t('app.lang.failed'), 6000);
  },
});
window.addEventListener('online', () => { if (S.settings.uiLang !== uiLang() || !uiTextsShown()) setUiLang(S.settings.uiLang); });

applySettings(S.settings);
watchSystemTheme(refreshThemeButton);
setRenderer(render);
installShellHandlers();
// v0.9: the AI+ panel (v1.0: a panel inside the page) and the AI summary window (in document.body, outside the page)
const studyDeps: StudyUiDeps = {
  transport: studyTransport,
  uiLang,
  // a known AI code has its own text; anything else is the generic network / status text
  errorText: studyErrorText,
  langName: (l) => t(l === 'en' ? 'ai.langName.en' : l === 'ja' ? 'ai.langName.ja' : 'ai.langName.zh'),
  // actions.ts draws the page again when the status changed
  refreshAi: (force) => void refreshAi(force),
};
installAiPanel(studyDeps);
installAiSummary(studyDeps);
installAiGen();
// v1.0: the texts of the AI request caps name the administrator's settings only for administrators; a change of the caps
// block redraws the page, so the AI controls enable or disable themselves
setAdminForTexts(() => S.user?.role === 'admin');
onCallBlockChange(render);
// v3.8: a failed read of the AI status is repeated by itself, so AI comes back without a page change
// (a hidden tab does not ask; it reads the status when it comes back)
installAiRecheck(() => { if (!document.hidden) void refreshAi(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && aiStatusMissed()) void refreshAi(); });
window.addEventListener('online', () => { if (aiStatusMissed()) void refreshAi(true); });
// v1.0: under BAR_MQ the practice action bar sits under the AI+ panel, above it otherwise (spec 2.6): the quiz page is
// drawn again when the width crosses that line. v3.9: so is Home, whose drawings have a small and a wide picture of the hour (a tablet that is
// turned). Nothing else depends on the width in code (the rest is CSS).
if (typeof window.matchMedia === 'function') {
  const barQuery = window.matchMedia(BAR_MQ);
  let barShown = matches(BAR_MQ);
  barQuery.addEventListener('change', () => {
    if (barQuery.matches === barShown) return;
    barShown = barQuery.matches;
    if (S.route.name === 'quiz' && S.session) render();
  });
  window.matchMedia(WIDE_ART_MQ).addEventListener('change', () => { if (S.route.name === 'home' && handMode()) drawStudyNews(); });
}
// v1.0 (SH-15): the AI+ badge's animation stops while the tab is hidden (`html.is-hidden`, styles/main.css)
document.addEventListener('visibilitychange', () => {
  document.documentElement.classList.toggle('is-hidden', document.hidden);
});
installTooltips();
// v3.3: the nav mode (tab / installed app) and the app-feel classes on <html>, decided before anything is drawn
initAppMode();
// v3.3 (iOS app): the edge swipe and tap slides keep a copy of a list before its detail is drawn, and find the open viewer
onRouteChange(swipeRouteHook);
onSwipeRelease(() => {
  if (!renderWaiting) return;
  renderWaiting = false;
  window.setTimeout(render, 0);
});
// the installed app's own back handling (a no-op in a browser tab); before the quiz keys
installAppNav({
  route: () => S.route,
  ready: () => S.phase === 'ready',
  authView: () => !!S.authView,
  gate: () => pushGateNow() !== 'none',
  go: (r, opts) => navigate(r, opts),
  leaveQuiz: () => leaveQuiz({ byBack: true }),
});
installQuizKeys();
// v3.8: a new version on the server: a reload at a harmless moment, or a line that offers it
holdReload(() => currentUpload() != null || assessView().run.phase === 'streaming');
installAppUpdate(render);
watchDay(drawStudyNews);
// v3.1: the install prompt is kept for the guide, and the push-only service worker is registered (secure contexts only)
captureInstallPrompt();
registerServiceWorker();
void boot();
