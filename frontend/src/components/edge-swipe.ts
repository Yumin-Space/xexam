// v3.3: the app-made left-edge swipe of the iOS installed app (nav-design.md section 6) and the same slide for taps into / out
// of the page drill-downs and the AI memory view (owner decision 2). WebKit has no native swipe without a history entry, so the
// drill-downs get their own: the page follows the finger, the parent slides in underneath (a cached copy of the list for pages,
// the real DOM for the viewer, a copy of the conversation for the memory view), and a commit runs exactly the on-screen Back
// (`backAction`). Armed and disarmed by `syncBack()` through `syncEdgeSwipe`; the gesture maths is pure (domain/edge-swipe.ts).
// Nothing is touched before a touch is claimed: an unclaimed touch (a tap, a scroll) never changes the DOM.
import { swipeKind } from '../domain/app-nav.ts';
import type { BackSnap, SwipeKind } from '../domain/app-nav.ts';
import { classify, commitMs, mainZone, parallax, progress, shouldCommit, startOk, velocity, zoneAt, CANCEL_MS } from '../domain/edge-swipe.ts';
import type { Sample, Zone } from '../domain/edge-swipe.ts';
import type { ViewerHandle } from '../pages/ai-settings/viewer.ts';
import { backAction, safeInsets, whenRouteApplied } from '../state/app-back.ts';
import type { Route } from '../router.ts';
import { isAppMode } from '../utils/app-mode.ts';

type PageKind = 'record' | 'wrong' | 'userRecords' | 'userRecord';

/** Page drill-downs: the child route and the route(s) it is entered from (one row each) */
const DRILL: Record<PageKind, readonly Route['name'][]> = {
  record: ['records'],
  wrong: ['records'],
  userRecords: ['users'],
  userRecord: ['userRecords'],
};
/** The parent a drill-down goes back to */
const PARENT: Record<PageKind, Route['name']> = { record: 'records', wrong: 'records', userRecords: 'users', userRecord: 'userRecords' };
/** The parent list has its rows (users fill in after the render): the under-layer stays until then (cap 600 ms) */
const ROWS: Record<PageKind, string> = {
  record: '#main .rec-table tbody tr, #main .rec-empty',
  wrong: '#main .rec-table tbody tr, #main .rec-empty',
  userRecords: '#main .us-row, #main .us-empty, #main p.empty',
  userRecord: '#main .rec-table tbody tr, #main .rec-empty',
};
const DRILL_ROUTES = new Set<string>(['records', 'wrong', 'record', 'users', 'userRecords', 'userRecord']);
/** Copies kept per route (at most the two levels of users -> user's records -> record) */
const KEEP: Partial<Record<Route['name'], readonly PageKind[]>> = {
  record: ['record'], wrong: ['wrong'], userRecords: ['userRecords'], userRecord: ['userRecords', 'userRecord'],
};
const isPageKind = (k: string): k is PageKind => k in DRILL;

/** The tap slide's length (a native push / pop is about this long) */
const TAP_MS = 300;
const EASE = 'cubic-bezier(.2, .8, .2, 1)';

interface UnderCache {
  /** Detached copy of the parent's `#main` (inert, ids stripped); placed into the layer as it is, never cloned again */
  el: HTMLElement;
  /** Parent scroll position, the top of `#main` in the document, its left edge and width */
  scrollY: number;
  docTop: number;
  left: number;
  width: number;
}

/** What moves with the finger, plus an element moved the other way so it stays put (the pinned top bar inside `#main`) */
interface Mover {
  el: HTMLElement;
  counter: HTMLElement | null;
}

/** The parent shown under the moving page: a layer in the body (or the real list of the viewer), its moving part and the dim */
interface Under {
  layer: HTMLElement | null;
  content: HTMLElement;
  dim: HTMLElement;
  /** Vertical offset of `content` (the viewer list shows at its saved scroll, not at the chat's) */
  y: number;
}

interface Target {
  kind: SwipeKind;
  mover: Mover;
  under: Under | null;
  /** Distance to the right screen edge: 100 % of the move */
  travel: number;
  /** Dialog target: its backdrop fades with the move */
  dialog?: HTMLElement;
  /** A page route is the result: wait for its render and restore the scroll */
  page?: PageKind;
  savedY?: number;
  /** Removes helper classes / layers; runs at the end of every gesture */
  end: () => void;
}

const caches = new Map<PageKind, UnderCache>();
let memoryUnder: { el: HTMLElement; scrollTop: number } | null = null;
let hooked = false;
let armed = false;
let busy = false;
let swallow = false;
let kindNow: SwipeKind | null = null;
let viewerSource: () => ViewerHandle | null = () => null;
/** Renders wait while a page is held under the finger or sliding (same hash); a move to another hash renders at once */
let holdHash: string | null = null;
let onRelease: () => void = () => undefined;
/** The running tap slide (ended at once by the next route change) */
let slideEnd: (() => void) | null = null;

const calm = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const raf = (fn: () => void): void => void requestAnimationFrame(fn);
const nextFrame = (): Promise<void> => new Promise((r) => raf(r));
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const insetLeft = (): number => safeInsets().l;
const mainEl = (): HTMLElement | null => document.getElementById('main');

// --- wiring (main.ts) ----------------------------------------------------------------------------------------------------------

/** The open AI-users viewer (pages/ai-settings/viewer.ts), handed in by main.ts (no import of the page from here) */
export function setViewerSource(fn: () => ViewerHandle | null): void {
  viewerSource = fn;
}

/** main.ts asks before each render: true while a page is held by the finger or a slide on the same hash */
export function swipeHoldsRender(): boolean {
  return holdHash !== null && location.hash === holdHash;
}

/** main.ts: what to do when the hold ends (draw a render that waited) */
export function onSwipeRelease(fn: () => void): void {
  onRelease = fn;
}

function hold(): void {
  holdHash = location.hash;
}

function release(): void {
  if (holdHash === null) return;
  holdHash = null;
  onRelease();
}

// --- movers and layers ----------------------------------------------------------------------------------------------------------

/** `#main` moves; its pinned top bar is moved back by the same amount, so the bar stays where it is */
function pageMover(main: HTMLElement): Mover {
  return { el: main, counter: main.querySelector<HTMLElement>(':scope > .main-body > header') };
}

function place(m: Mover, dx: number, ms: number): void {
  m.el.style.transition = ms > 0 ? `transform ${ms}ms ${EASE}` : 'none';
  m.el.style.transform = `translate3d(${dx}px,0,0)`;
  if (m.counter) {
    m.counter.style.transition = ms > 0 ? `translate ${ms}ms ${EASE}` : 'none';
    m.counter.style.translate = `${-dx}px 0`;
  }
}

function clearMover(m: Mover): void {
  m.el.classList.remove('is-swiping');
  m.el.style.transform = '';
  m.el.style.transition = '';
  if (m.counter) {
    m.counter.style.translate = '';
    m.counter.style.transition = '';
  }
}

/** The under-layer at progress `p` (0 = the parent fully under the page, 1 = the parent in place) */
function placeUnder(u: Under | null, p: number, ms: number): void {
  if (!u) return;
  const { underPct, dim } = parallax(p);
  u.content.style.transition = ms > 0 ? `transform ${ms}ms ${EASE}` : 'none';
  u.content.style.transform = `translate3d(${underPct}%,${u.y}px,0)`;
  u.dim.style.transition = ms > 0 ? `opacity ${ms}ms ${EASE}` : 'none';
  u.dim.style.opacity = String(dim);
}

/** Fixed layer in the body showing `content` under the moving page; `at.top` is relative to the layer */
function makeUnder(box: { left: number; top: number; width: number; height: number }, content: HTMLElement,
  at: { left: number; top: number; width: number; height?: number }): Under {
  const layer = document.createElement('div');
  layer.className = 'swipe-under';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = `left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`;
  setBox(content, { left: at.left - box.left, top: at.top, width: at.width, height: at.height });
  const dim = document.createElement('div');
  dim.className = 'swipe-dim';
  layer.append(content, dim);
  document.body.appendChild(layer);
  return { layer, content, dim, y: 0 };
}

function dropUnder(u: Under | null): void {
  if (!u) return;
  u.layer?.remove();
  u.dim.remove();
  u.content.style.transform = '';
  u.content.style.transition = '';
}

/** Places a copy absolutely in its layer; its own inline style (custom properties of the page) is kept */
function setBox(el: HTMLElement, b: { left: number; top: number; width: number; height?: number }): void {
  const st = el.style;
  st.position = 'absolute';
  st.left = `${b.left}px`;
  st.top = `${b.top}px`;
  st.width = `${b.width}px`;
  st.margin = '0';
  if (b.height != null) st.height = `${b.height}px`;
}

/** A detached, inert copy of `el` (ids stripped; the top bar kept as an invisible spacer so the content lines up) */
function inertCopy(el: HTMLElement): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  c.removeAttribute('id');
  c.style.transform = '';
  c.style.transition = '';
  c.classList.remove('is-swiping');
  c.classList.add('swipe-copy');
  c.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  c.setAttribute('inert', '');
  c.setAttribute('aria-hidden', 'true');
  return c;
}

function copyMain(main: HTMLElement): UnderCache {
  const r = main.getBoundingClientRect();
  return { el: inertCopy(main), scrollY: window.scrollY, docTop: r.top + window.scrollY, left: r.left, width: r.width };
}

/** The page's under-layer: the cached parent at the place it had, in a layer the width of `#main` (side margins untouched) */
function pageUnder(c: UnderCache | undefined, mr: DOMRect): Under | null {
  if (!c) return null;
  return makeUnder({ left: mr.left, top: 0, width: mr.width, height: innerHeight }, c.el, { left: c.left, top: c.docTop - c.scrollY, width: c.width });
}

// --- route hook (before the new route renders) ---------------------------------------------------------------------------------

/** Registered by main.ts with `onRouteChange`: keeps the parent's copy on list -> detail, and starts a tap slide (iOS app) */
export function swipeRouteHook(from: Route, to: Route): void {
  if (!isAppMode('ios')) return;
  stopSlide();
  if (from.name === 'ai' && to.name !== 'ai') memoryUnder = null;
  if (!DRILL_ROUTES.has(to.name)) { caches.clear(); return; }
  const main = mainEl();
  let entered: PageKind | null = null;
  if (isPageKind(to.name) && DRILL[to.name].includes(from.name) && main) {
    caches.set(to.name, copyMain(main));
    entered = to.name;
  }
  const keep = KEEP[to.name] ?? [];
  for (const k of [...caches.keys()]) if (!keep.includes(k)) caches.delete(k);
  // the tap slide: never for the swipe's own commit (busy), never with reduced motion
  if (busy || calm() || !main) return;
  if (entered) {
    const kind = entered;
    void whenRouteApplied(to.name).then(() => slideInPage(kind));
  } else if (isPageKind(from.name) && PARENT[from.name] === to.name && sameUser(from, to)) {
    const leaving = copyMain(main);
    void whenRouteApplied(to.name).then(() => slideOutPage(leaving));
  }
}

const userOf = (r: Route): number | null => ('user' in r && typeof r.user === 'number' ? r.user : null);
const sameUser = (from: Route, to: Route): boolean => from.name !== 'userRecord' || userOf(from) === userOf(to);

function stopSlide(): void {
  const f = slideEnd;
  slideEnd = null;
  f?.();
}

/** Tap into a drill-down: the new page slides in from the right over the parent's copy */
async function slideInPage(kind: PageKind): Promise<void> {
  const main = mainEl();
  if (!main || busy || live) return;
  const c = caches.get(kind);
  const mr = main.getBoundingClientRect();
  const travel = Math.max(innerWidth - mr.left, 1);
  const mover = pageMover(main);
  main.classList.add('is-swiping');
  const under = pageUnder(c, mr);
  place(mover, travel, 0);
  placeUnder(under, 1, 0);
  await runSlide(() => {
    place(mover, 0, TAP_MS);
    placeUnder(under, 0, TAP_MS);
  }, () => {
    clearMover(mover);
    dropUnder(under);
  });
}

/** Tap out of a drill-down: a copy of the page slides off to the right, the parent comes in from the left */
async function slideOutPage(leaving: UnderCache): Promise<void> {
  const main = mainEl();
  if (!main || busy || live) return;
  const mr = main.getBoundingClientRect();
  const travel = Math.max(innerWidth - leaving.left, 1);
  const head = main.querySelector<HTMLElement>(':scope > .main-body > header');
  // the layer starts under the (real, unmoved) top bar, which stays on top of everything
  const top = Math.max(head?.getBoundingClientRect().bottom ?? 0, 0);
  const layer = document.createElement('div');
  layer.className = 'swipe-over';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = `left:0;top:${top}px;width:${innerWidth}px;height:${Math.max(innerHeight - top, 0)}px`;
  const dim = document.createElement('div');
  dim.className = 'swipe-dim';
  const page = leaving.el;
  setBox(page, { left: leaving.left, top: leaving.docTop - leaving.scrollY - top, width: leaving.width });
  page.classList.add('is-swiping');
  layer.append(dim, page);
  document.body.appendChild(layer);
  const parent = pageMover(main);
  const back = -0.3 * mr.width;
  place(parent, back, 0);
  dim.style.opacity = String(parallax(0).dim);
  page.style.transform = 'translate3d(0,0,0)';
  await runSlide(() => {
    place(parent, 0, TAP_MS);
    dim.style.transition = `opacity ${TAP_MS}ms ${EASE}`;
    dim.style.opacity = '0';
    page.style.transition = `transform ${TAP_MS}ms ${EASE}`;
    page.style.transform = `translate3d(${travel}px,0,0)`;
  }, () => {
    clearMover(parent);
    layer.remove();
  });
}

/**
 * Runs one tap slide: the start frame is set by the caller, `go` sets the end values in the next frame, `end` cleans up
 * (also when the next route change stops the slide early). Renders of the same page wait until it is over.
 */
async function runSlide(go: () => void, end: () => void): Promise<void> {
  busy = true;
  hold();
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    if (slideEnd === finish) slideEnd = null;
    try { end(); } finally {
      busy = false;
      release();
    }
  };
  slideEnd = finish;
  try {
    await nextFrame();
    if (done) return;
    go();
    await wait(TAP_MS + 30);
  } finally {
    finish();
  }
}

/** Memory view opened by a tap: it slides in over the copy of the conversation (pages/ai.ts, after its render) */
export function slideInMemory(): void {
  if (!isAppMode('ios') || calm() || busy || live) return;
  const m = document.querySelector<HTMLElement>('.ai-memwrap');
  if (!m) return;
  const r = m.getBoundingClientRect();
  const under = memUnder(r);
  const mover: Mover = { el: m, counter: null };
  m.classList.add('is-swiping');
  place(mover, Math.max(innerWidth - r.left, 1), 0);
  placeUnder(under, 1, 0);
  void runSlide(() => {
    place(mover, 0, TAP_MS);
    placeUnder(under, 0, TAP_MS);
  }, () => {
    clearMover(mover);
    dropUnder(under);
  });
}

/** A copy of the memory view, taken by pages/ai.ts before "Back to chat" replaces it (null outside the iOS app) */
export function copyMemoryView(): { el: HTMLElement; rect: DOMRect } | null {
  if (!isAppMode('ios') || calm() || busy || live) return null;
  const m = document.querySelector<HTMLElement>('.ai-memwrap');
  return m ? { el: inertCopy(m), rect: m.getBoundingClientRect() } : null;
}

/** Back to chat by a tap: the copy of the memory view slides off to the right over the conversation (dimmed, then clear) */
export function slideOutMemory(copy: { el: HTMLElement; rect: DOMRect } | null): void {
  if (!copy || busy || live) return;
  const { el, rect } = copy;
  const layer = document.createElement('div');
  layer.className = 'swipe-over';
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${Math.max(innerWidth - rect.left, 0)}px;height:${rect.height}px`;
  const dim = document.createElement('div');
  dim.className = 'swipe-dim';
  setBox(el, { left: 0, top: 0, width: rect.width, height: rect.height });
  el.classList.add('is-swiping');
  layer.append(dim, el);
  document.body.appendChild(layer);
  dim.style.opacity = String(parallax(0).dim);
  void runSlide(() => {
    dim.style.transition = `opacity ${TAP_MS}ms ${EASE}`;
    dim.style.opacity = '0';
    el.style.transition = `transform ${TAP_MS}ms ${EASE}`;
    el.style.transform = `translate3d(${Math.max(innerWidth - rect.left, 1)}px,0,0)`;
  }, () => layer.remove());
}

/**
 * The AI memory view hands over a copy of the conversation column before it replaces it (none = a plain slide), with the
 * message list's scroll position (a copy does not keep it).
 */
export function setMemoryUnder(el: HTMLElement | null, scrollTop = 0): void {
  memoryUnder = el ? { el: inertCopy(el), scrollTop } : null;
}

function memUnder(r: DOMRect): Under | null {
  const mu = memoryUnder;
  if (!mu) return null;
  const u = makeUnder({ left: r.left, top: r.top, width: r.width, height: r.height }, mu.el, { left: r.left, top: 0, width: r.width, height: r.height });
  // the scroll position applies only once the copy is in the document
  const sc = mu.el.querySelector<HTMLElement>('.ai-scroll');
  if (sc) sc.scrollTop = mu.scrollTop;
  return u;
}

// --- targets (built when a touch is claimed) -----------------------------------------------------------------------------------

/** The start zone for `kind`, from cheap reads only (no DOM change) */
function zoneFor(kind: SwipeKind): Zone | null {
  const il = insetLeft();
  if (isPageKind(kind)) {
    const main = mainEl();
    return main ? mainZone(main.getBoundingClientRect().left, il) : null;
  }
  if (kind === 'viewerList' || kind === 'viewerChat') {
    const v = viewerSource();
    if (!v) return null;
    const r = v.dialog.getBoundingClientRect();
    return zoneAt(r.left, r.left <= 1 ? il : 0);
  }
  // memory: one pane (below 720 px, as pages/ai.ts) starts at the screen edge, past #main's padding; wide: the card's edge
  if (innerWidth < 720) return zoneAt(0, il);
  const m = document.querySelector<HTMLElement>('.ai-memwrap');
  return m ? zoneAt(m.getBoundingClientRect().left) : null;
}

function target(kind: SwipeKind): Target | null {
  if (isPageKind(kind)) {
    const main = mainEl();
    if (!main) return null;
    const c = caches.get(kind);
    const mr = main.getBoundingClientRect();
    const under = pageUnder(c, mr);
    const mover = pageMover(main);
    main.classList.add('is-swiping');
    return {
      kind, mover, under, travel: Math.max(innerWidth - mr.left, 1), page: kind, savedY: c?.scrollY,
      end: () => { clearMover(mover); dropUnder(under); },
    };
  }
  const v = viewerSource();
  if (kind === 'viewerList' && v) {
    const d = v.dialog;
    const r = d.getBoundingClientRect();
    d.classList.add('is-swiping');
    const mover: Mover = { el: d, counter: null };
    return {
      kind, mover, under: null, travel: Math.max(innerWidth - r.left, 1), dialog: d,
      end: () => { clearMover(mover); d.style.removeProperty('--swipe-bd'); },
    };
  }
  if (kind === 'viewerChat' && v) {
    const p = v.panes();
    if (!p) return null;
    const dr = v.dialog.getBoundingClientRect();
    const panes = p.chat.parentElement as HTMLElement;
    panes.classList.add('vw-swiping');
    p.chat.classList.add('is-swiping');
    const dim = document.createElement('div');
    dim.className = 'swipe-dim';
    p.list.append(dim);
    // the list shows where it was left (its saved scroll), not at the chat's scroll position of the shared scroller
    const under: Under = { layer: null, content: p.list, dim, y: p.body.scrollTop - p.listScroll };
    const mover: Mover = { el: p.chat, counter: null };
    return {
      kind, mover, under, travel: Math.max(innerWidth - dr.left, 1),
      end: () => { panes.classList.remove('vw-swiping'); clearMover(mover); dropUnder(under); },
    };
  }
  if (kind === 'aiMemory') {
    const m = document.querySelector<HTMLElement>('.ai-memwrap');
    if (!m) return null;
    const r = m.getBoundingClientRect();
    const under = memUnder(r);
    const mover: Mover = { el: m, counter: null };
    m.classList.add('is-swiping');
    return { kind, mover, under, travel: Math.max(innerWidth - r.left, 1), end: () => { clearMover(mover); dropUnder(under); } };
  }
  return null;
}

// --- gesture ------------------------------------------------------------------------------------------------------------------

interface Live {
  kind: SwipeKind;
  t: Target | null;
  x0: number;
  y0: number;
  dx: number;
  samples: Sample[];
  frame: boolean;
}
let live: Live | null = null;

/** A modal dialog other than the target viewer (a confirm, a form, the question-number sheet) or the viewer's menu: no swipe */
function blocked(kind: SwipeKind): boolean {
  const open = document.querySelectorAll('dialog[open]');
  if (kind !== 'viewerList' && kind !== 'viewerChat') return open.length > 0;
  const v = viewerSource();
  return !v || v.busy() || open.length === 0 || open[open.length - 1] !== v.dialog;
}

function paint(l: Live): void {
  l.frame = false;
  const t = l.t;
  if (!t) return;
  if (!t.mover.el.isConnected) { cancelLive(l); return; }
  place(t.mover, l.dx, 0);
  if (calm()) return;
  const p = progress(l.dx, t.travel);
  t.dialog?.style.setProperty('--swipe-bd', String(parallax(p).backdrop));
  placeUnder(t.under, p, 0);
}

/** The page was replaced under the finger (a render that could not wait): drop the gesture without moving anything */
function cancelLive(l: Live): void {
  if (live === l) live = null;
  l.t?.end();
  release();
}

function onStart(ev: Event): void {
  const e = ev as TouchEvent;
  swallow = false;
  if (busy || live || !kindNow) return;
  const t0 = e.touches[0];
  if (!t0 || e.touches.length !== 1 || blocked(kindNow)) return;
  const zone = zoneFor(kindNow);
  if (!zone || !startOk(t0.clientX, zone, window.visualViewport?.scale ?? 1, 1)) return;
  live = { kind: kindNow, t: null, x0: t0.clientX, y0: t0.clientY, dx: 0, samples: [{ x: t0.clientX, t: e.timeStamp }], frame: false };
}

function onMove(ev: Event): void {
  const e = ev as TouchEvent;
  const l = live;
  if (!l) return;
  if (e.touches.length !== 1) { abort(); return; }
  const t = e.touches[0]!;
  const dx = t.clientX - l.x0;
  const dy = t.clientY - l.y0;
  if (!l.t) {
    // decided from `cancelable` only, never from `defaultPrevented`: the AI page may have prevented the same move already
    const v = classify(dx, dy, e.cancelable);
    if (v === 'wait') return;
    if (v === 'release' || blocked(l.kind)) { live = null; return; }
    // claimed: only now the helper classes and the parent's layer appear
    const tg = target(l.kind);
    if (!tg) { live = null; return; }
    l.t = tg;
    hold();
    swallow = true;
  }
  e.preventDefault();
  l.dx = Math.max(0, dx);
  l.samples.push({ x: t.clientX, t: e.timeStamp });
  if (l.samples.length > 12) l.samples.shift();
  if (!l.frame) { l.frame = true; raf(() => { if (live === l) paint(l); }); }
}

/** A second finger, or the swipe disarmed under the finger: spring back without committing */
function abort(): void {
  const l = live;
  if (!l) return;
  live = null;
  if (l.t) void finish(l, l.t, false, 0);
}

function onEnd(ev: Event): void {
  const e = ev as TouchEvent;
  const l = live;
  if (!l) return;
  live = null;
  if (!l.t) return;
  void finish(l, l.t, e.type === 'touchend' && shouldCommit(l.dx, velocity(l.samples), l.t.travel), velocity(l.samples));
}

async function finish(l: Live, t: Target, commit: boolean, v: number): Promise<void> {
  busy = true;
  try {
    const animated = !calm();
    const ms = animated ? (commit ? commitMs(t.travel, l.dx, v) : CANCEL_MS) : 0;
    await nextFrame();
    place(t.mover, commit ? t.travel : 0, ms);
    placeUnder(t.under, commit ? 1 : 0, ms);
    t.dialog?.style.setProperty('--swipe-bd', commit ? '0' : '1');
    await wait(animated ? ms + 20 : 0);
    if (!commit) return;
    if (t.page) {
      // one continuous motion: the page stays at 100 % while the parent renders (renders of the new hash are not held), then
      // both layers go in the same frame
      const applied = whenRouteApplied(PARENT[t.page]);
      backAction();
      await Promise.race([applied, wait(600)]);
      if (t.savedY != null) window.scrollTo(0, t.savedY);
      const until = Date.now() + 600;
      while (Date.now() < until && !document.querySelector(ROWS[t.page])) await wait(30);
    } else {
      // the viewer / memory redraw themselves on the same hash: no hold
      release();
      backAction();
    }
    await nextFrame();
  } finally {
    t.end();
    busy = false;
    release();
    setTimeout(() => { swallow = false; }, 350);
  }
}

/** Eats the click a claimed swipe would otherwise produce (cleared by the next touch) */
function onClick(e: Event): void {
  if (!swallow) return;
  swallow = false;
  e.stopPropagation();
  e.preventDefault();
}

// --- arming -------------------------------------------------------------------------------------------------------------------

const ON: Array<[string, (e: Event) => void, AddEventListenerOptions]> = [
  ['touchstart', onStart, { passive: true, capture: true }],
  // non-passive: a claimed move must be cancelable, and the listener has to exist before the touch starts
  ['touchmove', onMove, { passive: false, capture: true }],
  ['touchend', onEnd, { passive: true, capture: true }],
  ['touchcancel', onEnd, { passive: true, capture: true }],
];

function arm(): void {
  if (armed) return;
  armed = true;
  for (const [n, f, o] of ON) document.addEventListener(n, f, o);
}

function disarm(): void {
  if (!armed) return;
  armed = false;
  for (const [n, f, o] of ON) document.removeEventListener(n, f, o);
  // a claimed gesture would never see its touchend now: spring it back, or `live` would block every later swipe
  abort();
}

/** Called by `syncBack()` (iOS app mode only) at every render and layer change: armed exactly where `swipeKind` says */
export function syncEdgeSwipe(s: BackSnap): void {
  if (!hooked) {
    hooked = true;
    window.addEventListener('resize', () => caches.clear());
    // stays for the whole session: the click after a claimed swipe may come after a commit disarmed the touch listeners
    document.addEventListener('click', onClick, { capture: true });
    // and so does its reset: a commit that lands on an unarmed page (records, users, ...) removed onStart, and the first tap there must work
    document.addEventListener('touchstart', () => { swallow = false; }, { capture: true, passive: true });
  }
  kindNow = swipeKind(s);
  if (kindNow) arm(); else disarm();
}
