// v3.3: back core of the installed-app modes. In `app` mode every move is a replace (one history entry), so "back" is made by
// the app: Android = a stack of CloseWatchers (one per back press the app wants to consume), desktop = back keys / mouse
// buttons, iOS = an app-made edge swipe (components/edge-swipe.ts, armed by the pure `swipeKind`). A guard turns any foreign
// history entry (legacy window, login round trip) back into the current route. In `tab` mode only `goHash` acts (the quiz entry).
// The state of the page comes in through `BackHost` (set by `installAppNav`), so this module imports no store.
import {
  backDepth, backKey, edgeBlock, EDGE_EXEMPT_SELECTOR, isForeign, linkHash, normHash, planBack, quizBackSteps, quizMark,
} from '../domain/app-nav.ts';
import type { BackSnap, LayerId } from '../domain/app-nav.ts';
import { parseHash, type Route } from '../router.ts';
import { isAppMode, navPlatform } from '../utils/app-mode.ts';
import { syncEdgeSwipe } from '../components/edge-swipe.ts';

/** What this module needs to know about, and do to, the app */
export interface BackHost {
  route(): Route;
  /** `S.phase === 'ready'` */
  ready(): boolean;
  /** Sign-in / first password / username view showing */
  authView(): boolean;
  /** Notification gate showing */
  gate(): boolean;
  /** `navigate()`; `url` keeps a `?tab=` query of a clicked link */
  go(r: Route, opts?: { url?: string }): void;
  /** `leaveQuiz({ byBack: true })` */
  leaveQuiz(): void;
}

export interface BackLayer {
  id: LayerId;
  isOpen(): boolean;
  close(): void;
}

/** Kill switch of the iOS edge guard */
const EDGE_GUARD = true;

interface CloseWatcherLike {
  onclose: ((e: unknown) => void) | null;
  destroy(): void;
}

let host: BackHost | null = null;
const layers = new Map<LayerId, BackLayer>();
const disposers: Array<() => void> = [];
let installed = false;

/** Hashes `goHash` set whose `hashchange` has not come yet (as `location.hash` reads them back: percent-encoded) */
const pending = new Set<string>();
/** `location.hash` at the end of the last render / own replaceState: where a foreign entry is sent back to */
let ownUrl = '';
let seenForeign = false;
let edgeGuardOn = false;

const watchers: CloseWatcherLike[] = [];
let usedActivation = false;
let pendingBacks = 0;
let flushQueued = false;
/** A modal dialog was cancelled / closed in this task (cleared by the next task) */
let dialogClosed = false;
/** The pending back batch closed a modal dialog too: that dialog was the level */
let batchHadDialog = false;
let routeWaiters: Array<{ name: string | null; res: () => void }> = [];
let insetCache: { l: number; r: number } | null = null;

const W = (): EventTarget => ((globalThis as { window?: EventTarget }).window ?? (globalThis as unknown as EventTarget));
const root = (): HTMLElement | null => (globalThis as { document?: Document }).document?.documentElement ?? null;

/** Add a listener and remember how to remove it (tests reinstall) */
function listen(t: EventTarget, type: string, fn: (e: Event) => void, capture: boolean, passive?: boolean): void {
  const opts = passive === undefined ? { capture } : { capture, passive };
  t.addEventListener(type, fn, opts);
  disposers.push(() => t.removeEventListener(type, fn, opts));
}

// --- state noted by the app -------------------------------------------------------------------------------------------------

/** Record the URL a foreign entry is restored to (after an own `replaceState`: tabs, chat id) */
export function noteUrl(): void {
  ownUrl = globalThis.location?.hash ?? '';
}

/** A back-handled layer (quiz sheet, AI drawer, menu, Home's bank menu, viewer chat, AI memory); registering an id again replaces it */
export function registerBackLayer(l: BackLayer): () => void {
  layers.set(l.id, l);
  return () => { if (layers.get(l.id) === l) layers.delete(l.id); };
}

/**
 * Resolves at the end of the next render (`noteBackState`) that shows route `name` (any route when omitted): the new route
 * is in the DOM. Layer changes on the old page call `noteBackState` too; they do not resolve a named waiter.
 */
export function whenRouteApplied(name?: Route['name']): Promise<void> {
  return new Promise((res) => {
    routeWaiters.push({ name: name ?? null, res });
    // a named route that never came (a redirect): the oldest waiters are dropped, never kept forever
    if (routeWaiters.length > 16) routeWaiters.shift();
  });
}

/** This page load's id: a quiz entry marked by an earlier load (before a reload) is not walked back over */
const DOC_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * A page move: a replace in app mode (a real `hashchange`; `pending` tells the guard it is ours), `location.hash` in a tab.
 * `replace` also replaces in a tab: leaving the quiz must not leave its entry behind (owner decision 3, v3.3).
 * `quiz` (tab mode only): 'enter' marks the pushed quiz entry with the hash it came from; 'leave' (with `replace`) goes back
 * over the quiz entry when it was pushed from the target's page by this page load, so the target's own entry is reused
 * (a replace would leave two equal entries, and the first Back would do nothing); otherwise the quiz's entry is replaced.
 */
/** Tab mode: a quiz leave's `history.go(-n)` is under way (cleared by its popstate, 1 s fallback) */
let leavingQuiz = false;

export function goHash(hash: string, opts?: { replace?: boolean; quiz?: 'enter' | 'leave' }): void {
  const loc = globalThis.location;
  if (!isAppMode()) {
    const hist = globalThis.history;
    if (opts?.replace === true) {
      // a leave already going back (a double tap, time-up then submit) must not queue a second traversal past the target
      if (opts.quiz === 'leave' && leavingQuiz) return;
      const steps = opts.quiz === 'leave' ? quizBackSteps(hist?.state, hash, DOC_ID) : 0;
      if (steps > 0) {
        leavingQuiz = true;
        const done = (): void => { leavingQuiz = false; };
        (globalThis as { addEventListener?: Window['addEventListener'] }).addEventListener?.('popstate', done, { once: true });
        setTimeout(done, 1000);
        hist.go(-steps);
      } else loc.replace(hash);
      return;
    }
    const from = loc.hash;
    const len = hist?.length ?? 0;
    loc.hash = hash;
    // the new entry exists now (its hashchange comes later); the URL stays as set. Marked only when an entry was really
    // pushed: a document not completely loaded replaces instead, and at the browser's cap the length stays (then: replace)
    if (opts?.quiz === 'enter' && normHash(from) !== normHash(hash) && (hist?.length ?? 0) > len) {
      hist.replaceState(quizMark(from, DOC_ID), '');
    }
    return;
  }
  if (normHash(loc.hash) === normHash(hash)) return;
  // registered before the move, as the browser will show it (percent-encoded); `location.hash` is not read back here: the
  // replace may apply after this call returns
  pending.add(encodedHash(hash));
  loc.replace(hash);
}

/** `hash` as `location.hash` / `newURL` show it (spaces and non-ASCII percent-encoded) */
function encodedHash(hash: string): string {
  try {
    const base = (globalThis as { location?: { href?: string } }).location?.href;
    return new URL(hash, base && /^[a-z]+:/i.test(base) ? base : 'http://x/').hash || hash;
  } catch { return hash; }
}

// --- the snapshot -----------------------------------------------------------------------------------------------------------

function topDialog(): 'none' | 'viewer' | 'other' {
  const list = (globalThis as { document?: Document }).document?.querySelectorAll?.('dialog[open]');
  if (!list || list.length === 0) return 'none';
  return (list[list.length - 1] as Element).classList.contains('dlg-viewer') ? 'viewer' : 'other';
}

function snap(): BackSnap {
  const h = host as BackHost;
  const open: Partial<Record<LayerId, boolean>> = {};
  for (const [id, l] of layers) if (l.isOpen()) open[id] = true;
  return { route: h.route(), ready: h.ready(), authView: h.authView(), gate: h.gate(), dialog: topDialog(), layers: open };
}

// --- one back press ---------------------------------------------------------------------------------------------------------

function closeTopDialog(): void {
  const list = (globalThis as { document?: Document }).document?.querySelectorAll<HTMLDialogElement>('dialog[open]');
  const d = list && list[list.length - 1];
  if (!d) return;
  if (typeof d.requestClose === 'function') d.requestClose(); else d.close();
}

/** After a back that changed the page: a focus left on the body moves to the new page's heading (keyboard / reader users) */
function focusHeadingLater(name: Route['name']): void {
  void whenRouteApplied(name).then(() => {
    const raf = (globalThis as { requestAnimationFrame?: (f: () => void) => number }).requestAnimationFrame;
    if (typeof raf !== 'function') return;
    // after the pages' own focus moves (records / users run theirs in the next frame)
    raf(() => raf(() => {
      const d = (globalThis as { document?: Document }).document;
      const a = d?.activeElement;
      if (!d || (a && a !== d.body)) return;
      const h1 = d.querySelector<HTMLElement>('#main h1');
      if (!h1) return;
      if (!h1.hasAttribute('tabindex')) h1.tabIndex = -1;
      h1.focus({ preventScroll: true });
    }));
  });
}

/** Exactly one level up (nav-design 2.3); returns whether anything was done */
export function backAction(): boolean {
  if (!host) return false;
  const p = planBack(snap());
  let did = false;
  if (p.close === 'dialog') { closeTopDialog(); did = true; }
  else if (p.close) {
    const l = layers.get(p.close);
    if (l) { l.close(); did = true; }
  } else if (p.to === 'leaveQuiz') { host.leaveQuiz(); did = true; focusHeadingLater('study'); }
  else if (p.to) { host.go(p.to); did = true; focusHeadingLater(p.to.name); }
  syncBack();
  return did;
}

// --- Android: CloseWatcher stack -------------------------------------------------------------------------------------------

function activationActive(): boolean {
  return (globalThis as { navigator?: { userActivation?: { isActive?: boolean } } }).navigator?.userActivation?.isActive === true;
}

function createWatcher(): void {
  const Ctor = (globalThis as { CloseWatcher?: new () => CloseWatcherLike }).CloseWatcher;
  if (!Ctor) return;
  const w = new Ctor();
  w.onclose = () => {
    const i = watchers.indexOf(w);
    if (i >= 0) watchers.splice(i, 1);
    pendingBacks++;
    if (dialogClosed) batchHadDialog = true;
    // a new task, not a microtask: the browser runs a microtask checkpoint after every close event of a group
    if (!flushQueued) { flushQueued = true; setTimeout(flushBacks, 0); }
  };
  watchers.push(w);
}

/**
 * A batch of n closed watchers (a grouped press) is one level up, never n. A modal dialog the same press closed (Chrome may
 * group its watcher with ours) was that level: nothing more moves.
 */
function flushBacks(): void {
  flushQueued = false;
  if (pendingBacks === 0) return;
  pendingBacks = 0;
  const hadDialog = batchHadDialog;
  batchHadDialog = false;
  if (hadDialog) { syncBack(); return; }
  backAction();
}

/** Capture `cancel` / `close` of any dialog: the same task's watcher batch (either order) then counts as that dialog's back */
function onDialogEnd(e: Event): void {
  const t = e.target as { tagName?: string } | null;
  if (t?.tagName !== 'DIALOG') return;
  if (flushQueued) batchHadDialog = true;
  if (dialogClosed) return;
  dialogClosed = true;
  setTimeout(() => { dialogClosed = false; }, 0);
}

function mirrorDepth(): void {
  const el = root();
  if (el && installed && isAppMode() && navPlatform() === 'android') el.setAttribute('data-back-depth', String(watchers.length));
}

/**
 * Bring the watchers to the back depth: destroy extras at once; create missing ones, at most one per user activation
 * (the spec's free first group when empty), the rest is topped up by later taps. `depth` overrides the computed one.
 */
export function syncBack(depth?: number): void {
  if (installed && host && isAppMode() && navPlatform() === 'ios') syncEdgeSwipe(snap());
  if (!installed || !host || !isAppMode() || navPlatform() !== 'android') return;
  const want = depth ?? backDepth(snap());
  while (watchers.length > want) (watchers.pop() as CloseWatcherLike).destroy();
  while (watchers.length < want) {
    const free = watchers.length === 0;
    const active = activationActive();
    if (!free && (usedActivation || !active)) break;
    createWatcher();
    // the free first group costs no activation: free + one per activation (nav-design 4)
    if (free) continue;
    if (active) usedActivation = true;
    break;
  }
  mirrorDepth();
}

/** Called at the end of every render and on every layer open / close */
export function noteBackState(): void {
  noteUrl();
  syncBack();
  if (!routeWaiters.length) return;
  const now = host?.route().name ?? null;
  const ws = routeWaiters;
  routeWaiters = ws.filter((w) => w.name !== null && w.name !== now);
  for (const w of ws) if (w.name === null || w.name === now) w.res();
}

// --- foreign entries guard -------------------------------------------------------------------------------------------------

/** The hash an event is about: a `hashchange` carries its own (two quick moves: the first event shows the first hash) */
function eventHash(e: Event): string {
  const url = (e as { newURL?: string }).newURL;
  if (e.type === 'hashchange' && typeof url === 'string') {
    const i = url.indexOf('#');
    return i < 0 ? '' : url.slice(i);
  }
  return globalThis.location.hash;
}

function onForeignCandidate(e: Event): void {
  const hash = eventHash(e);
  if (!isForeign(hash, pending)) {
    // ours; its hashchange ends it (the popstate of the same replace comes first)
    if (e.type === 'hashchange') for (const p of pending) if (normHash(p) === normHash(hash)) { pending.delete(p); break; }
    return;
  }
  e.stopImmediatePropagation();
  globalThis.history.replaceState(null, '', ownUrl);
  seenForeign = true;
  installEdgeGuard();
}

// --- iOS edge guard ---------------------------------------------------------------------------------------------------------

/** The safe-area insets (left / right), measured once and again after a resize / turn */
export function safeInsets(): { l: number; r: number } {
  return (insetCache ??= measureInsets());
}

function measureInsets(): { l: number; r: number } {
  try {
    const d = (globalThis as { document?: Document }).document;
    if (!d?.body || !globalThis.getComputedStyle) return { l: 0, r: 0 };
    const p = d.createElement('div');
    p.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px)';
    d.body.appendChild(p);
    const cs = getComputedStyle(p);
    const out = { l: parseFloat(cs.paddingLeft) || 0, r: parseFloat(cs.paddingRight) || 0 };
    p.remove();
    return out;
  } catch { return { l: 0, r: 0 }; }
}

function installEdgeGuard(): void {
  if (!EDGE_GUARD || edgeGuardOn || !isAppMode() || navPlatform() !== 'ios') return;
  edgeGuardOn = true;
  root()?.setAttribute('data-edge-guard', '');
  const doc = (globalThis as { document: Document }).document;
  listen(doc, 'touchstart', (ev) => {
    const e = ev as TouchEvent;
    const t = e.touches[0];
    if (!t) return;
    const el = e.target as Element | null;
    const ins = safeInsets();
    const block = edgeBlock({
      touches: e.touches.length, x: t.clientX, width: (globalThis as { innerWidth?: number }).innerWidth ?? 0,
      insetL: ins.l, insetR: ins.r, onControl: !!el?.closest?.(EDGE_EXEMPT_SELECTOR),
    });
    if (block && e.cancelable) e.preventDefault();
  }, true, false);
}

// --- desktop keys / mouse, link interceptor ---------------------------------------------------------------------------------

function isMac(): boolean {
  const n = (globalThis as { navigator?: { platform?: string; userAgent?: string } }).navigator;
  return /mac/i.test(n?.platform || n?.userAgent || '');
}

function isEditable(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el as HTMLElement).isContentEditable === true;
}

function onDesktopInput(ev: Event): void {
  const e = ev as KeyboardEvent & MouseEvent;
  const mouse = e.type === 'mouseup';
  const k = backKey(
    mouse
      ? { kind: 'mouse', button: e.button }
      : { kind: 'key', key: e.key, altKey: e.altKey, metaKey: e.metaKey, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey, repeat: e.repeat, editable: isEditable(e.target as Element | null) },
    isMac(),
  );
  if (!k) return;
  // forward inputs are only swallowed; nothing in app mode can go forward
  e.preventDefault();
  if (k === 'back') backAction();
}

function onLinkClick(ev: Event): void {
  const e = ev as MouseEvent;
  const a = (e.target as Element | null)?.closest?.('a[href^="#/"]') as HTMLAnchorElement | null;
  if (!a) return;
  const href = linkHash({
    href: a.getAttribute('href'), target: a.getAttribute('target'), download: a.hasAttribute('download'), button: e.button,
    ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, defaultPrevented: e.defaultPrevented,
  });
  if (href === null || !host) return;
  e.preventDefault();
  host.go(parseHash(href), { url: href });
}

// --- install ----------------------------------------------------------------------------------------------------------------

/**
 * Call once at boot, before `installQuizKeys()`: in app mode installs the foreign-entry guard (capture, first in line), the link
 * interceptor, the platform's back input and the watcher stack. Returns whether app mode is on (tab mode: nothing is installed).
 */
export function installAppNav(h: BackHost): boolean {
  if (installed) return true;
  host = h;
  if (!isAppMode()) return false;
  installed = true;
  const win = W();
  const doc = (globalThis as { document: Document }).document;
  const loc = globalThis.location;
  ownUrl = loc.hash;
  listen(win, 'popstate', onForeignCandidate, true);
  listen(win, 'hashchange', onForeignCandidate, true);
  listen(doc, 'click', onLinkClick, false);
  listen(win, 'resize', () => { insetCache = null; }, false);
  const plat = navPlatform();
  if (plat === 'desktop') {
    listen(doc, 'keydown', onDesktopInput, true);
    listen(doc, 'mouseup', onDesktopInput, true);
  }
  if (plat === 'android') {
    // a new activation allows one more watcher; the tap's own handler (navigate) then runs after this reset
    const top = (): void => { usedActivation = false; syncBack(); };
    listen(doc, 'click', top, true);
    listen(doc, 'keydown', top, true);
    listen(doc, 'cancel', onDialogEnd, true);
    listen(doc, 'close', onDialogEnd, true);
  }
  // walk only: moves by hash must go through goHash (a plain `location.hash =` would be a foreign entry here)
  if ((globalThis as { __XEXAM_NAV_FORCE__?: unknown }).__XEXAM_NAV_FORCE__ != null) {
    (globalThis as { __xexamGo?: (h: string) => void }).__xexamGo = (h: string) => goHash(h);
  }
  const hist = globalThis.history?.length ?? 1;
  if (hist > 1) {
    root()?.setAttribute('data-hist', String(hist));
    console.warn(`xexam: ${hist} history entries at start (legacy window); foreign entries are guarded`);
    if (plat === 'ios') installEdgeGuard();
  }
  syncBack();
  return true;
}

/** Test hook: back to the pristine, not installed state */
export function resetAppBackForTest(): void {
  leavingQuiz = false;
  for (const d of disposers.splice(0)) d();
  for (const w of watchers.splice(0)) w.destroy();
  layers.clear();
  host = null; installed = false; pending.clear(); ownUrl = ''; seenForeign = false; edgeGuardOn = false;
  usedActivation = false; pendingBacks = 0; flushQueued = false; routeWaiters = []; dialogClosed = false; batchHadDialog = false; insetCache = null;
}

/** Test hook: this page load's id (the quiz entry mark) */
export function docIdForTest(): string { return DOC_ID; }

/** Test hook: whether a foreign entry was seen */
export function seenForeignForTest(): boolean { return seenForeign; }
