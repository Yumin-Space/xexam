// Pure navigation logic for the installed-app modes (v3.3; the mode itself: utils/app-mode.ts): back depth, one back step, edge-swipe
// targets, link / key / touch filters. No DOM, no state: callers pass plain snapshots.
import { parseHash, sameRoute, type Route } from '../router.ts';

export type LayerId = 'qzSheet' | 'aiDrawer' | 'menu' | 'dashBank' | 'viewerChat' | 'aiMemory';
/** Order a back press closes layers in */
export const LAYER_ORDER: readonly LayerId[] = ['qzSheet', 'aiDrawer', 'menu', 'dashBank', 'viewerChat', 'aiMemory'];

export interface BackSnap {
  route: Route;
  /** `S.phase === 'ready'` */
  ready: boolean;
  /** Sign-in / first password / username view showing */
  authView: boolean;
  /** Notification gate showing */
  gate: boolean;
  /** Top modal dialog: none, the AI-users viewer, or any other */
  dialog: 'none' | 'viewer' | 'other';
  /** Open app layers (viewerChat = viewer chat level on a pane that hides the list) */
  layers: Partial<Record<LayerId, boolean>>;
}

/** Page depth by route name; a name not listed is a one-level page. Wrong answers is a drill-down of Study records (owner, v3.3). */
const DEPTH: Partial<Record<Route['name'], number>> = { home: 0, record: 2, wrong: 2, userRecords: 2, quiz: 2, userRecord: 3 };

export function pageDepth(r: Route): number {
  return DEPTH[r.name] ?? 1;
}

/** Parent of a drill-down route (data-driven: a seventh drill-down is one row) */
const PARENT: Partial<Record<Route['name'], (r: Route) => Route>> = {
  record: () => ({ name: 'records' }),
  wrong: () => ({ name: 'records' }),
  userRecords: () => ({ name: 'users' }),
  userRecord: (r) => ({ name: 'userRecords', user: (r as Extract<Route, { name: 'userRecord' }>).user }),
};

/** One level up: the parent of a drill-down, Home from any other page, null on Home */
export function upRoute(r: Route): Route | null {
  const p = PARENT[r.name];
  if (p) return p(r);
  return r.name === 'home' ? null : { name: 'home' };
}

const forcedZero = (s: BackSnap): boolean => !s.ready || s.authView || s.gate;

/** Back presses the app wants to consume: page depth plus open layers; 0 while not ready / signing in / gated */
export function backDepth(s: BackSnap): number {
  if (forcedZero(s)) return 0;
  let n = pageDepth(s.route);
  for (const id of LAYER_ORDER) if (s.layers[id]) n++;
  return n;
}

export interface BackPlan {
  close: 'dialog' | 'viewerChat' | LayerId | null;
  to: Route | 'leaveQuiz' | null;
}

/** What exactly one back press does; first match wins (nav-design 2.3). An open dialog closes even when depth is forced to 0. */
export function planBack(s: BackSnap): BackPlan {
  if (s.dialog !== 'none') {
    return { close: s.dialog === 'viewer' && s.layers.viewerChat ? 'viewerChat' : 'dialog', to: null };
  }
  if (forcedZero(s)) return { close: null, to: null };
  for (const id of LAYER_ORDER) if (s.layers[id]) return { close: id, to: null };
  if (s.route.name === 'quiz') return { close: null, to: 'leaveQuiz' };
  return { close: null, to: upRoute(s.route) };
}

export type SwipeKind = 'record' | 'wrong' | 'userRecords' | 'userRecord' | 'viewerList' | 'viewerChat' | 'aiMemory';

/** Routes whose page is itself swipeable (one row each) */
const SWIPE_ROUTES: readonly Route['name'][] = ['record', 'wrong', 'userRecords', 'userRecord'];

/** The app-made iOS swipe target in this state, or null (armed only with no menu / drawer / other dialog open) */
export function swipeKind(s: BackSnap): SwipeKind | null {
  if (forcedZero(s) || s.dialog === 'other' || s.layers.qzSheet || s.layers.aiDrawer || s.layers.menu) return null;
  if (s.dialog === 'viewer') return s.layers.viewerChat ? 'viewerChat' : 'viewerList';
  if (s.layers.aiMemory && s.route.name === 'ai') return 'aiMemory';
  return (SWIPE_ROUTES as readonly string[]).includes(s.route.name) ? (s.route.name as SwipeKind) : null;
}

export interface LinkEvLike {
  /** The `href` attribute as written */
  href: string | null;
  target?: string | null;
  download?: boolean;
  button: number;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  defaultPrevented?: boolean;
}

/** The hash a plain in-app link click should navigate to (query kept), or null to leave the click alone */
export function linkHash(e: LinkEvLike): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.download) return null;
  if (e.target && e.target !== '_self') return null;
  return e.href && e.href.startsWith('#/') ? e.href : null;
}

/** Controls that keep a touch near the screen edge (the iOS edge guard never blocks these) */
export const EDGE_EXEMPT_SELECTOR =
  'button, a, input, textarea, select, label, summary, [role=button], [role=tab], [contenteditable], .ibtn';
export const EDGE_BAND_PX = 20;

export interface EdgeInput {
  touches: number;
  x: number;
  width: number;
  insetL: number;
  insetR: number;
  /** The touch target is a control / editable (see EDGE_EXEMPT_SELECTOR) */
  onControl: boolean;
}

/** True when a touchstart should be prevented so WebKit's native edge swipe cannot start */
export function edgeBlock(i: EdgeInput): boolean {
  if (i.touches !== 1 || i.onControl) return false;
  return i.x <= EDGE_BAND_PX + i.insetL || i.x >= i.width - EDGE_BAND_PX - i.insetR;
}

export interface BackKeyEv {
  kind: 'key' | 'mouse';
  key?: string;
  button?: number;
  altKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  /** Target is an input, textarea, select or contenteditable */
  editable?: boolean;
}

/** Desktop back / forward inputs. Option+Left on a Mac is word-left and never maps. */
export function backKey(e: BackKeyEv, isMac: boolean): 'back' | 'forward' | null {
  if (e.kind === 'mouse') return e.button === 3 ? 'back' : e.button === 4 ? 'forward' : null;
  if (e.editable || e.repeat) return null;
  if (e.key === 'BrowserBack') return 'back';
  if (e.key === 'BrowserForward') return 'forward';
  if (e.shiftKey) return null;
  if (isMac) {
    if (!e.metaKey || e.altKey || e.ctrlKey) return null;
    return e.key === '[' ? 'back' : e.key === ']' ? 'forward' : null;
  }
  if (!e.altKey || e.ctrlKey || e.metaKey) return null;
  return e.key === 'ArrowLeft' ? 'back' : e.key === 'ArrowRight' ? 'forward' : null;
}

export const normHash = (h: string): string => (h === '' || h === '#' ? '#/' : h);

/** A popstate / hashchange whose hash is none of the ones our own `goHash` set and whose `hashchange` has not come yet */
export function isForeign(hash: string, pending: Iterable<string> | string | null): boolean {
  if (pending === null) return true;
  const want = normHash(hash);
  for (const p of typeof pending === 'string' ? [pending] : pending) if (normHash(p) === want) return false;
  return true;
}

// --- browser tab: the quiz entry ---------------------------------------------------------------------------------------------

/** Tab mode (v3.3): the state of a quiz entry pushed by this page load: the hash it was pushed from, and that page load's id */
export interface QuizMark { xqFrom: string; xqDoc: string }

export const quizMark = (from: string, doc: string): QuizMark => ({ xqFrom: from, xqDoc: doc });

/**
 * Tab mode: how many entries back leaving the quiz for `target` is; 0 = replace the quiz's entry instead (a deep link, a
 * reload, a push link, a quiz pushed from another page). 1 on the quiz entry this page load (`doc`) pushed from `target`'s
 * route (the entry right below it is that route, so going back to it leaves no quiz entry behind and never leaves the app);
 * 2 on the answer sheet's entry above such a quiz entry (it copies the quiz entry's state).
 */
export function quizBackSteps(state: unknown, target: string, doc: string): 0 | 1 | 2 | 3 {
  if (typeof state !== 'object' || state === null) return 0;
  const s = state as Partial<QuizMark> & { qzSheet?: unknown; figView?: unknown };
  if (s.xqDoc !== doc || typeof s.xqFrom !== 'string') return 0;
  if (!sameRoute(parseHash(normHash(s.xqFrom)), parseHash(normHash(target)))) return 0;
  // v3.7: the full-screen picture's entry stands above the quiz entry like the answer sheet's
  return (1 + Number(s.qzSheet === true) + Number(s.figView === true)) as 1 | 2 | 3;
}
