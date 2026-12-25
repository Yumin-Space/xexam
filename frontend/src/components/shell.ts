// App shell: a slim header (logo left, from 1000 px the main pages beside it; the account label and the menu button right, the
// navigation opens as a small dropdown) + the centered page + footer. The quiz page and the sign-in pages do not use the shell.
import '../styles/shell.css';
import { shutdownApp } from '../api/import.ts';
import { loadArt } from '../art/index.ts';
import { joinAccountTip } from '../domain/account-tip.ts';
import { ownBadgeState } from '../domain/badge-state.ts';
import { shownName } from '../domain/user-name.ts';
import { toggledTheme } from '../domain/theme-color.ts';
import { handMode } from './hand-mode.ts';
import { rng, sketchCurve } from '../domain/sketch.ts';
import { barStep, initialBar, wavePoints } from '../domain/top-bar.ts';
import { drawIn, inkLine } from '../utils/draw-in.ts';
import { errorText } from '../i18n/errors.ts';
import { t, type MsgKey } from '../i18n/index.ts';
import { routeHash, sameRoute, sectionOf, type NavSection, type Route } from '../router.ts';
import { navigate, redrawOnChange, setMenuDrawer, setNavOpen, signOut } from '../state/actions.ts';
import { noteBackState, registerBackLayer } from '../state/app-back.ts';
import { isDark, updateSettings } from '../state/preferences.ts';
import { toast } from '../utils/toast.ts';
import { aiStatus } from '../state/ai.ts';
import { navAllowed, type NavNeed } from '../state/bank-access.ts';
import { S, isAdmin } from '../state/store.ts';
import type { AuthUser, Role, Settings } from '../types/api.ts';
import { ask } from '../utils/dialog.ts';
import { h, isAppScroll, keepFocus } from '../utils/dom.ts';
import { matches, PHONE_MQ } from '../utils/media.ts';
import { offList, readFeatures } from '../domain/ai-features.ts';
import { aiBadge, badgeReasonText, badgeTipText } from './ai-badge.ts';
import { svg } from '../utils/svg.ts';
import { brand } from './common.ts';
import { swipeHoldsRender } from './edge-swipe.ts';
import { updateBar } from './update-bar.ts';
import { holdTip, tipEl, withTip } from './tooltip.ts';
import { githubLine } from './github-line.ts';
import { miniIcon } from './mini-icons.ts';
import { pushFeatureOn, pushView } from '../state/push.ts';

const SVGNS = 'http://www.w3.org/2000/svg';

type Shape = { d: string } | { cx: number; cy: number; r: number };

/** A 24x24 line icon (stroke = currentColor) */
export function icon(shapes: Shape[], cls = 'ico'): SVGSVGElement {
  const s = document.createElementNS(SVGNS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', cls);
  for (const sh of shapes) {
    if ('d' in sh) {
      const p = document.createElementNS(SVGNS, 'path');
      p.setAttribute('d', sh.d);
      s.append(p);
    } else {
      const c = document.createElementNS(SVGNS, 'circle');
      c.setAttribute('cx', String(sh.cx));
      c.setAttribute('cy', String(sh.cy));
      c.setAttribute('r', String(sh.r));
      s.append(c);
    }
  }
  return s;
}

export const ICONS = {
  home: [{ d: 'M3.5 11 12 4l8.5 7' }, { d: 'M6 9.5V20h12V9.5' }, { d: 'M10 20v-5.5h4V20' }],
  /** v2.5, Exam & practice: a clipboard with a tick */
  study: [{ d: 'M8.5 5H6v15.5h12V5h-2.5' }, { d: 'M9 3.5h6v3H9z' }, { d: 'M9 13.5l2.2 2.2 4.3-4.7' }],
  banks: [{ d: 'M4 6.5C4 5.1 7.6 4 12 4s8 1.1 8 2.5S16.4 9 12 9 4 7.9 4 6.5Z' }, { d: 'M4 6.5v5C4 12.9 7.6 14 12 14s8-1.1 8-2.5v-5' }, { d: 'M4 11.5v5C4 17.9 7.6 19 12 19s8-1.1 8-2.5v-5' }],
  records: [{ d: 'M3.5 20h17' }, { d: 'M6.5 20v-7' }, { d: 'M12 20V5' }, { d: 'M17.5 20v-10' }],
  /** v1.0 (MN-3), Settings: a hub ring with eight teeth, so it no longer looks like AI settings' sliders */
  gear: [
    { cx: 12, cy: 12, r: 3 }, { cx: 12, cy: 12, r: 6.2 },
    { d: 'M18.2 12h2.4' }, { d: 'M16.38 7.62l1.7-1.7' }, { d: 'M12 5.8V3.4' }, { d: 'M7.62 7.62l-1.7-1.7' },
    { d: 'M5.8 12H3.4' }, { d: 'M7.62 16.38l-1.7 1.7' }, { d: 'M12 18.2v2.4' }, { d: 'M16.38 16.38l1.7 1.7' },
  ],
  /** v2.1, top-bar theme toggle: the icon shows the current look (moon = dark, sun = light) */
  moon: [{ d: 'M19.5 14.2A7.8 7.8 0 0 1 9.8 4.5a7.8 7.8 0 1 0 9.7 9.7Z' }],
  sun: [
    { cx: 12, cy: 12, r: 3.8 },
    { d: 'M12 3.2v2' }, { d: 'M12 18.8v2' }, { d: 'M3.2 12h2' }, { d: 'M18.8 12h2' },
    { d: 'M5.8 5.8l1.4 1.4' }, { d: 'M16.8 16.8l1.4 1.4' }, { d: 'M5.8 18.2l1.4-1.4' }, { d: 'M16.8 7.2l1.4-1.4' },
  ],
  menu: [{ d: 'M4 7h16' }, { d: 'M4 12h16' }, { d: 'M4 17h16' }],
  about: [{ cx: 12, cy: 12, r: 8.5 }, { d: 'M12 11v5.5' }, { d: 'M12 7.6v.4' }],
  close: [{ d: 'M6 6l12 12' }, { d: 'M18 6 6 18' }],
  /** v2.6: the wrong-answer notebook (a notebook with a cross) */
  notebook: [{ d: 'M6 4.5h11.5v15.5H7.5A1.5 1.5 0 0 1 6 18.5Z' }, { d: 'M6 18.5A1.5 1.5 0 0 1 7.5 17h10' }, { d: 'M10 8.2l3.6 3.6' }, { d: 'M13.6 8.2 10 11.8' }],
  user: [{ cx: 12, cy: 8.5, r: 3.8 }, { d: 'M4.8 20c.9-3.6 3.8-5.6 7.2-5.6s6.3 2 7.2 5.6' }],
  users: [{ cx: 9.5, cy: 8.5, r: 3.3 }, { d: 'M3.5 19.5c.7-3.2 3-5 6-5s5.3 1.8 6 5' }, { d: 'M15.3 5.6a3.2 3.2 0 0 1 0 6' }, { d: 'M17.4 14.8c1.7.6 2.8 2.2 3.2 4.7' }],
  signOut: [{ d: 'M14 4.5H6.5v15H14' }, { d: 'M10.5 12h10' }, { d: 'M17 8.5l3.5 3.5-3.5 3.5' }],
  logs: [{ d: 'M5.5 4.5h13v15h-13z' }, { d: 'M8.5 8.5h7' }, { d: 'M8.5 12h7' }, { d: 'M8.5 15.5h4' }],
  /** v0.8, AI Chat: a four-point star and a small one */
  sparkle: [
    { d: 'M10 3.5c.7 4.2 2.6 6.1 6.8 6.8-4.2.7-6.1 2.6-6.8 6.8-.7-4.2-2.6-6.1-6.8-6.8 4.2-.7 6.1-2.6 6.8-6.8Z' },
    { d: 'M18 14.5c.3 1.9 1.1 2.7 3 3-1.9.3-2.7 1.1-3 3-.3-1.9-1.1-2.7-3-3 1.9-.3 2.7-1.1 3-3Z' },
  ],
  /** v1.0 (MN-3), AI settings: two sliders and a small spark above them */
  aiSliders: [
    { d: 'M4 11h3' }, { d: 'M11 11h2' }, { cx: 9, cy: 11, r: 2 },
    { d: 'M4 18h9' }, { d: 'M17 18h3' }, { cx: 15, cy: 18, r: 2 },
    { d: 'M18.5 3.5c.3 1.9 1.1 2.7 3 3-1.9.3-2.7 1.1-3 3-.3-1.9-1.1-2.7-3-3 1.9-.3 2.7-1.1 3-3Z' },
  ],
} satisfies Record<string, Shape[]>;

/** What the menu marks as the current page: a section, or the notebook inside the records (v3.9) */
type Entry = NavSection | 'wrong';
const entryOf = (r: Route): Entry | null => (r.name === 'wrong' ? 'wrong' : sectionOf(r));

// `need`: who sees the entry (v0.6.5): Question banks needs the bank-manager permission (administrators always have it), User
// management and the System log (v0.7) an administrator; the rest is for everyone. v0.8: AI Chat when the user can use AI
// now or has AI chats or memories to read (hidden, not "unavailable", otherwise); AI settings for administrators, always.
// v3.9: the wrong-answer notebook has an entry of its own (it was two steps away); `top` marks the pages of the wide top bar.
const NAV: Array<{ section: Entry; route: Route; label: MsgKey; icon: Shape[]; need?: NavNeed; top?: true }> = [
  { section: 'home', route: { name: 'home' }, label: 'nav.home', icon: ICONS.home, top: true },
  { section: 'study', route: { name: 'study' }, label: 'nav.study', icon: ICONS.study, top: true },
  { section: 'banks', route: { name: 'banks' }, label: 'nav.banks', icon: ICONS.banks, need: 'banks' },
  { section: 'records', route: { name: 'records' }, label: 'nav.records', icon: ICONS.records, top: true },
  { section: 'wrong', route: { name: 'wrong' }, label: 'nav.wrong', icon: ICONS.notebook, top: true },
  { section: 'ai', route: { name: 'ai' }, label: 'nav.aiChat', icon: ICONS.sparkle, need: 'ai', top: true },
  { section: 'users', route: { name: 'users' }, label: 'nav.users', icon: ICONS.users, need: 'admin' },
  { section: 'aiSettings', route: { name: 'aiSettings' }, label: 'nav.aiSettings', icon: ICONS.aiSliders, need: 'admin' },
  { section: 'logs', route: { name: 'logs' }, label: 'nav.logs', icon: ICONS.logs, need: 'admin' },
  { section: 'settings', route: { name: 'settings' }, label: 'nav.settings', icon: ICONS.gear },
];

const HREF: Record<Entry, string> = {
  home: '#/', study: '#/study', banks: '#/banks', records: '#/records', wrong: '#/records/wrong', ai: '#/ai', users: '#/users', aiSettings: '#/ai-settings', logs: '#/logs',
  settings: '#/settings', profile: '#/profile', about: '#/about',
};

/** The click of a page link: an ordinary one opens the page here, one with Ctrl / Cmd / Shift stays the browser's */
const follow = (r: Route) => (e: MouseEvent): void => {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  // Another page: the focus goes to its heading (state/actions.ts), not back to a link that is on every page
  if (!sameRoute(r, S.route)) (e.currentTarget as HTMLElement).blur();
  navigate(r);
};

const ROLE_NAME: Record<Role, MsgKey> = { admin: 'role.admin', user: 'role.user' };

/** The name of a role in the interface language */
export const roleName = (role: Role): string => t(ROLE_NAME[role]);

/** A plain user with the "can manage question banks" permission (v0.7: shown as "Bank manager" next to the role) */
export const isBankManager = (u: Pick<AuthUser, 'role' | 'canManageBanks'>): boolean => u.role === 'user' && u.canManageBanks === true;

/**
 * The small tags of an account (the menu's account area, Settings > Account): the role, plus "Bank manager" for a plain user
 * who may manage question banks (administrators always may, so they get no extra tag).
 */
export function roleTags(u: Pick<AuthUser, 'role' | 'canManageBanks'>): HTMLElement[] {
  return [
    h('span', { class: 'tag ' + (u.role === 'admin' ? 'b' : 'k') }, roleName(u.role)),
    ...(isBankManager(u) ? [h('span', { class: 'tag b' }, t('role.manager'))] : []),
  ];
}

/** The role in words, for an accessible name: "User, Bank manager" */
export const roleText = (u: Pick<AuthUser, 'role' | 'canManageBanks'>): string =>
  [roleName(u.role), isBankManager(u) ? t('role.manager') : null].filter(Boolean).join(t('common.listSep'));

async function quitProgram(): Promise<void> {
  if (!(await ask({ title: t('shutdown.title'), body: t('shutdown.body'), ok: t('shutdown.ok'), cancel: t('shutdown.cancel'), safe: true }))) return;
  try {
    await shutdownApp();
  } catch {
    /* the connection may drop when the server shuts down quickly */
  }
  document.getElementById('app')?.replaceChildren(h('div', { class: 'solo' }, h('div', { class: 'panel' },
    h('h2', null, t('shutdown.done.title')), h('p', null, t('shutdown.done.body'))), githubLine()));
}

export function footer(): HTMLElement {
  return h('footer', { class: 'foot' },
    h('p', { class: 'foot-note' }, t('footer.disclaimer')),
    S.info.canShutdown && isAdmin() ? h('button', { class: 'btn quiet', type: 'button', onclick: () => void quitProgram() }, t('footer.shutdown')) : null,
    githubLine());
}

// ---------------------------------------------------------------- the pinned top bar (SH-7; v3.9: on wide screens too)

/** Whether the top bar slides away while reading down: PHONE, and not AI Chat (its page owns the whole height, CH-1) */
const barHides = (): boolean => matches(PHONE_MQ) && S.route.name !== 'ai';
/** Whether the top bar is pinned: as above, and on wider screens on every page that scrolls (v3.9; styles/shell.css) */
const barPinned = (): boolean =>
  matches(PHONE_MQ) ? S.route.name !== 'ai' : !document.documentElement.classList.contains('no-doc-scroll');

let bar = initialBar();
/** The route the bar state belongs to: a new page always starts with the bar shown */
let barRoute = '';

function barEl(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.topbar');
}

/** `--top-h` (spec 2.12 e): the height of what is pinned at the top, 0 while the bar is hidden or not pinned */
function setTopH(px: number): void {
  document.documentElement.style.setProperty('--top-h', `${px}px`);
}

/** Clears `--top-h` on pages without the shell (sign-in, loading); the quiz page sets its own */
export function resetTopH(): void {
  setTopH(0);
}

function paintBar(): void {
  const el = barEl();
  if (!el) return;
  const pinned = barPinned();
  const hidden = barHides() && bar.hidden && !S.navOpen;
  el.classList.toggle('topbar-hide', hidden);
  el.classList.toggle('topbar-scrolled', pinned && window.scrollY > 0);
  setTopH(pinned && !hidden ? el.offsetHeight : 0);
}

function showBar(): void {
  if (!bar.hidden) return;
  bar = { ...bar, hidden: false, dir: 0 };
  paintBar();
}

/** A tap that closed the menu must not also press the control under it: eat the click that follows (for about 400 ms) */
export function swallowNextClick(): void {
  const eat = (ev: Event): void => {
    ev.stopPropagation();
    ev.preventDefault();
    off();
  };
  const off = (): void => {
    window.clearTimeout(t);
    document.removeEventListener('click', eat, true);
  };
  const t = window.setTimeout(off, 400);
  document.addEventListener('click', eat, true);
}

/** The menu may not be taller than the room under its button (MN-1); it scrolls inside when the list is longer */
function fitMenu(): void {
  const nav = document.getElementById('nav-menu');
  if (!nav) return;
  const top = Math.max(0, Math.round(nav.getBoundingClientRect().top));
  nav.style.maxHeight = `calc(100dvh - ${top}px - 8px - env(safe-area-inset-bottom))`;
}

/**
 * v1.2 (A-OWNER-83): nothing in the top bar is drawn over the menu button. Its parts cannot wrap, and when text renders larger
 * than CSS px predict (iOS text size, page zoom) the account label spilled over the menu button. The bar is measured after
 * it is drawn and steps down until the label fits: no user icon, then no role tag (the menu and the label still name the
 * role), then the logo without the visible name. At the usual text size nothing changes.
 */
function fitBar(): void {
  const el = barEl();
  const acct = el?.querySelector<HTMLElement>('.acct-btn');
  if (!el || !acct) return;
  el.classList.remove('nav-1', 'nav-2', 'nav-3', 'fit-0', 'fit-1', 'fit-2', 'fit-3', 'fit-4');
  // scrollWidth rounds up and clientWidth down: 1 px is the rounding of a box that fits exactly
  // v2.3: scrollWidth does not see content that overflows to the LEFT of a centred row, and the account's wrapper may shrink
  // under its button (a very large text size on a 320 px phone), so the boxes are compared too: the AI+ badge inside its button,
  // and the brand, theme, account and menu buttons never overlap each other.
  const parts = (): HTMLElement[] => [
    el.querySelector<HTMLElement>('.top-brand'), el.querySelector<HTMLElement>('.top-nav'), el.querySelector<HTMLElement>('.hand-btn'), el.querySelector<HTMLElement>('.theme-btn'), acct, el.querySelector<HTMLElement>('.menu-wrap > .menu-btn'),
  ].filter((e): e is HTMLElement => e != null && e.getClientRects().length > 0);
  const crowded = (): boolean => {
    const a = acct.getBoundingClientRect();
    for (const k of Array.from(acct.children)) {
      if (k.getClientRects().length === 0) continue;
      const r = k.getBoundingClientRect();
      if (r.left < a.left - 0.5 || r.right > a.right + 0.5) return true;
    }
    const rs = parts().map((e) => e.getBoundingClientRect());
    return rs.some((x, i) => rs.slice(i + 1).some((y) => x.left < y.right - 0.5 && y.left < x.right - 0.5));
  };
  const tight = (): boolean => acct.scrollWidth > acct.clientWidth + 1 || el.scrollWidth > el.clientWidth + 1 || crowded();
  // v2.2 / v2.3 (owner): the name "Xexam" never goes (people should see which app this is); the logo icon shows on wider
  // screens and is left out on phones (styles/shell.css). On a phone the account's name is already hidden and the icon, the AI+ badge and the short admin
  // tag ARE the account: the tag goes first (its text is in the tip), then the icon. Wider screens keep the v1.2 order.
  // v2.6: the "Aa" switch (also in Settings › text) is the first to step aside (fit-0).
  // Last resorts (only with a very large text size on a narrow phone): the name gets smaller (fit-3), and only if even that
  // does not fit it is left out (fit-4) rather than letting the buttons overlap.
  // v3.9: the page links of a wide bar step back before all of that: closer together, then without Home (the logo leads there),
  // then the account's name gets shorter.
  if (matches(TOP_NAV_MQ)) {
    for (const step of ['nav-1', 'nav-2', 'nav-3']) {
      if (!tight()) return;
      el.classList.add(step);
    }
  }
  const steps = matches(PHONE_MQ) ? ['fit-0', 'fit-2', 'fit-1', 'fit-3', 'fit-4'] : ['fit-0', 'fit-1', 'fit-2', 'fit-3', 'fit-4'];
  for (const step of steps) {
    if (!tight()) return;
    el.classList.add(step);
  }
}

/** v3.9: wide enough for the page links in the bar (styles/shell.css has the same query) */
const TOP_NAV_MQ = '(min-width: 1000px) and (min-height: 501px)';

/** The line under the current page: a hand-drawn wave (hand-written mode) and a straight line, the stylesheet shows one of them.
 *  The wave draws itself the first time a page is opened (utils/draw-in.ts) */
function pageLine(entry: Entry, label: string): SVGSVGElement {
  const w = Math.max(24, Math.round([...label].reduce((sum, c) => sum + (c > '\u2e80' ? 15 : 7.5), 0)));
  const [wave] = sketchCurve(wavePoints(w), rng(7), { w, h: 8 }, { jitter: 0.7 });
  const pic = svg('svg', { class: 'top-line', viewBox: `0 0 ${w} 8`, preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' },
    inkLine(svg('path', { class: 'top-line-hand', d: wave })), svg('path', { class: 'top-line-plain', d: `M0 5H${w}` }));
  drawIn(pic, `top-${entry}`, 750);
  return pic;
}

/** v3.9: the five pages people go to most, as links beside the logo; shown from 1000 px (the menu holds them all at every width) */
function topNav(active: Entry | null): HTMLElement {
  return h('nav', { class: 'top-nav', 'aria-label': t('nav.top') }, h('ul', null,
    NAV.filter((n) => n.top && navAllowed(n.need, S.user, aiStatus())).map((n) => {
      const on = n.section === active;
      return h('li', { class: `top-${n.section}` }, h('a', {
        class: 'top-link' + (on ? ' on' : ''), id: `top-${n.section}`, href: HREF[n.section], 'aria-current': on ? 'page' : null, onclick: follow(n.route),
      },
      // The hidden bold copy keeps the width: the links do not move when another one becomes the current page
      h('span', { class: 'top-link-l', 'data-l': t(n.label) }, t(n.label)), on ? pageLine(n.section, t(n.label)) : null));
    })));
}

/** Called by main.ts right after every shell page was put into the document (the bar needs its measured height) */
export function afterShellRender(): void {
  fitBar();
  paintBar();
  fitMenu();
}

/** v3.9: Aa or the light / dark key was pressed, and nobody has moved the page since: what moves it now are the new heights of texts above the
 *  screen (the browser holds on to what is being read), and the bar with the key stays */
let lookPressed = false;
const MOVES = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;

function onPageScroll(): void {
  if (!barPinned() || !barEl()) return;
  const y = window.scrollY;
  const root = document.documentElement;
  // A scroll the app made (the panel's, a jump) never moves the bar; the next user scroll starts from here
  if (isAppScroll() || lookPressed) {
    bar = { ...bar, lastY: Math.max(0, y), dir: 0 };
    paintBar();
    return;
  }
  const next = barHides() ? barStep(bar, y, root.scrollHeight - window.innerHeight) : initialBar(Math.max(0, y));
  const was = bar.hidden;
  bar = S.navOpen ? { ...next, hidden: false } : next;
  if (bar.hidden !== was || (y > 0) !== barEl()?.classList.contains('topbar-scrolled')) paintBar();
}

/** Set when the menu was opened from the keyboard, so focus moves into it (a mouse click leaves focus on the button). */
let focusMenuOnOpen = false;
/** The button that opened the menu (Esc gives it the focus back) */
let opener: 'menu-btn' | 'acct-btn' = 'menu-btn';

/**
 * The account button of the top bar: a menu button on wide screens, and on a phone a tap target that shows a tip (the menu
 * button opens the menu). `phone` is decided here, so a redraw (refreshAccountControl) follows the window across PHONE_MQ.
 */
function accountControl(open: boolean): HTMLElement | null {
  const user = S.user;
  const admin = isAdmin();
  const ai = aiStatus();
  const badge = ownBadgeState(user, ai);
  const off = ai.state === 'ready' && user?.role !== 'admin' ? offList(readFeatures(ai.features)) : [];
  // The account label left of the menu button: who is signed in (and "Administrator"); a click opens the same menu
  // (v0.8: with the badge the label says "AI+ on" too, because the aria-label replaces what the button shows; round 2: with
  // the dark badge it says why AI+ cannot be used now, since nothing inside a button can be focused to read its tooltip)
  const accountLabel = !user ? ''
    : badge.kind === 'on' ? t('nav.accountLabelAi', { name: shownName(user), role: roleText(user) })
      : badge.kind === 'off' ? t('nav.accountLabelAiOff', { name: shownName(user), role: roleText(user), reason: badgeReasonText(badge.reason) })
        : t('nav.accountLabel', { name: shownName(user), role: roleText(user) });
  // v1.1 (BT-6): no native title on the button (it would cover the badge's tip); on touch the badge tip is a tap-and-hold
  // v2.2: on a phone the account button opens no menu (the menu button does): a tap shows a tip with the signed-in name, the
  // role and the AI+ state, the same tip look as the AI+ badge (components/tooltip.ts `.tip-tap`; a tap elsewhere or Esc closes it)
  const phone = matches(PHONE_MQ);
  const accountTip = badgeTipText(badge, 'own', off);
  const accTipId = 'acct-tip';
  const accountBtn0 = user ? h('button', {
    class: 'acct-btn' + (open ? ' on' : '') + (badge.kind !== 'none' ? ' has-ai' : ''), id: 'acct-btn', type: 'button',
    'aria-label': accountLabel,
    ...(phone ? { 'aria-describedby': accTipId } : { 'aria-haspopup': 'true', 'aria-expanded': String(open), 'aria-controls': 'nav-menu' }),
    onclick: (e: MouseEvent) => {
      // Re-asked at click time: the window may have been turned or resized since the bar was drawn
      if (matches(PHONE_MQ)) return;
      focusMenuOnOpen = !open && e.detail === 0;
      opener = 'acct-btn';
      setNavOpen(!open);
    },
  },
  icon(ICONS.user, 'ico acct-ico'),
  h('span', { class: 'acct-name' }, shownName(user)),
  aiBadge(badge, { inButton: true, off }),
  // Phones show the short form ("Admin"), so the username keeps its room; the full role is in the label and in the menu
  admin ? h('span', { class: 'tag b acct-role' },
    h('span', { class: 'acct-role-l' }, roleName('admin')),
    h('span', { class: 'acct-role-s' }, t('role.admin.short'))) : null) : null;
  const accountBtn = !accountBtn0 || !user ? accountBtn0
    : phone ? withTip(accountBtn0, tipEl(accTipId, accountTipText(user, accountTip)), 'tip-tap acct-tipwrap')
      : accountTip ? holdTip(accountBtn0, accountTip, { touchOnly: true }) : accountBtn0;
  if (accountBtn && phone) {
    // One tip at a time: the badge inside the phone account button gives up its own tip wrapper (the account tip already
    // says the AI+ state), so a hover or focus on the badge shows the one placed account tip, never a second unplaced one
    const wrap = accountBtn0?.querySelector('.ai-badge-tip');
    const bd = wrap?.querySelector('.ai-badge');
    if (wrap && bd) wrap.replaceWith(bd);
  }
  return accountBtn;
}

/** Draws the account button again in place (the window crossed PHONE_MQ: its behaviour and tip wrapper differ) */
function refreshAccountControl(): void {
  const cur = document.getElementById('acct-btn');
  if (!cur) return;
  const outer = cur.closest('.acct-tipwrap') ?? cur;
  const next = accountControl(S.navOpen);
  if (next) outer.replaceWith(next);
  afterShellRender();
}

/**
 * The slim header with the menu button and the brand. The navigation is a small dropdown that opens from the menu button and
 * closes again after a choice, a click outside or Esc, so the page itself keeps the whole width.
 */
function topbar(): HTMLElement {
  const active = entryOf(S.route);
  const open = S.navOpen;
  const user = S.user;
  const ai = aiStatus();
  // v0.8: the AI+ badge (round 2: bright while the user can use AI now, dark while they have the AI+ service but cannot use
  // it now, none without the service; domain/badge-state.ts)
  const badge = ownBadgeState(user, ai);
  // v1.1 (BT-2): the features that are off name themselves in the bright badge's tip (administrators have them all)
  const off = ai.state === 'ready' && user?.role !== 'admin' ? offList(readFeatures(ai.features)) : [];

  // A new page, or an open menu, always shows the bar
  const here = routeHash(S.route);
  if (here !== barRoute || open) {
    barRoute = here;
    bar = initialBar(Math.max(0, window.scrollY));
  }

  // Who is signed in, and Sign out: the bottom of the menu, under a hairline
  const account = user ? h('div', { class: 'nav-account' },
    // v2.6: the whole row is a link to the Profile page (account, username, password)
    h('a', {
      class: 'nav-link nav-who' + (active === 'profile' ? ' on' : ''), href: HREF.profile, 'aria-current': active === 'profile' ? 'page' : null,
      'aria-label': `${t('nav.profileLink', { name: shownName(user) })}, ${badge.kind === 'on' ? t('nav.accountLabelAi', { name: shownName(user), role: roleText(user) }) : badge.kind === 'off' ? t('nav.accountLabelAiOff', { name: shownName(user), role: roleText(user), reason: badgeReasonText(badge.reason) }) : t('nav.accountLabel', { name: shownName(user), role: roleText(user) })}`,
      onclick: follow({ name: 'profile' }),
    },
    icon(ICONS.user),
    h('span', { class: 'nav-who-name', title: shownName(user) }, shownName(user)),
    h('span', { class: 'nav-who-tags' }, pushMark(), roleTags(user), aiBadge(badge, { off, inButton: true }))),
    // MN-4: the dark badge's reason in words under the name; a tooltip is not reachable on a touch screen
    badge.kind === 'off' && badge.reason === 'suspended' ? h('p', { class: 'nav-paused' }, t('nav.aiPaused')) : null,
    h('button', { class: 'nav-link nav-signout', type: 'button', onclick: () => void signOut() },
      icon(ICONS.signOut), h('span', { class: 'nav-label' }, t('nav.signOut')))) : null;

  const menu = open ? h('nav', { class: 'nav-pop', id: 'nav-menu', 'aria-label': t('nav.label') },
    h('ul', { class: 'nav-list' }, NAV.filter((n) => navAllowed(n.need, user, ai)).map((n) => h('li', null,
      h('a', {
        class: 'nav-link' + (n.section === active ? ' on' : ''),
        href: HREF[n.section],
        'aria-current': n.section === active ? 'page' : null,
        onclick: follow(n.route),
      }, icon(n.icon), h('span', { class: 'nav-label' }, t(n.label)))))),
    // The version opens the About page (version, what is new); written as "Xexam vX.Y" like everywhere else
    h('a', {
      class: 'nav-link nav-about' + (active === 'about' ? ' on' : ''), href: HREF.about,
      'aria-current': active === 'about' ? 'page' : null, title: t('about.title'),
      onclick: follow({ name: 'about' }),
    }, icon(ICONS.about), h('span', { class: 'nav-label num' }, S.info.version ? t('footer.version', { version: S.info.version }) : t('about.title'))),
    account) : null;

  const menuBtn = h('button', {
    class: 'icon-btn menu-btn' + (open ? ' on' : ''), id: 'menu-btn', type: 'button',
    'aria-label': t(open ? 'nav.close' : 'nav.open'), title: t(open ? 'nav.close' : 'nav.open'),
    'aria-expanded': String(open), 'aria-controls': 'nav-menu',
    onclick: (e: MouseEvent) => {
      focusMenuOnOpen = !open && e.detail === 0; // detail 0 = activated with Enter / Space, not a pointer
      opener = 'menu-btn';
      setNavOpen(!open);
    },
  }, icon(open ? ICONS.close : ICONS.menu));

  const handBtn = user ? handButton() : null;
  const themeBtn = user ? themeButton() : null;
  const accountBtn = accountControl(open);

  // The logo on the left, the account label and the menu button on the right (the dropdown opens towards the left,
  // aligned to the right edge)
  // The classes follow the bar state from the start, so a redraw while the bar is hidden does not make it slide in and out
  const pinned = S.route.name !== 'ai';
  const barClass = 'topbar' + (pinned ? ' topbar-pin' : '') + (pinned && bar.hidden && !open ? ' topbar-hide' : '')
    + (pinned && window.scrollY > 0 ? ' topbar-scrolled' : '');
  if (open && focusMenuOnOpen) {
    focusMenuOnOpen = false;
    queueMicrotask(() => document.querySelector<HTMLElement>('#nav-menu .nav-link.on, #nav-menu .nav-link')?.focus());
  }
  return h('header', { class: barClass },
    h('a', { class: 'top-brand', href: '#/', onclick: follow({ name: 'home' }) }, brand()),
    user ? topNav(active) : null,
    h('div', { class: 'menu-wrap' }, handBtn, themeBtn, accountBtn, menuBtn, menu));
}

/** Wraps a page in the shell: the header, the page (centered), the footer */
export function shell(content: HTMLElement): HTMLElement {
  // .main-body takes the height left over, so on a short page the footer sits at the screen bottom (owner, v1.0)
  return h('div', { class: 'shell' }, h('main', { class: 'main' + (S.route.name !== 'ai' ? ' main-pin' : ''), id: 'main' },
    h('div', { class: 'main-body' }, topbar(), updateBar(), content), footer()));
}

/**
 * The menu was opened or closed: only the header is drawn again, so the page under it keeps everything (what is folded open, its
 * scrolled boxes, its pictures). False when no header is on the screen, or while a swipe holds the page.
 */
function drawMenu(): boolean {
  const cur = document.querySelector<HTMLElement>('#main .topbar');
  if (!cur || swipeHoldsRender()) return false;
  keepFocus(() => cur.replaceWith(topbar()));
  afterShellRender();
  noteBackState();
  return true;
}

/** Installs the closing behaviour of the menu (once): Esc, a click outside it. */
export function installShellHandlers(): void {
  setMenuDrawer(drawMenu);
  // v3.3: the open menu is a back layer of installed app mode (Back key / system back closes it, focus returns to its button)
  registerBackLayer({
    id: 'menu',
    isOpen: () => S.navOpen,
    close: () => {
      setNavOpen(false);
      queueMicrotask(() => document.getElementById(opener)?.focus());
    },
  });
  // iOS applies :active (the pressed shade on menu items) only when the page has a touch listener
  document.addEventListener('touchstart', () => {}, { passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && S.navOpen && !document.querySelector('dialog[open]')) {
      // Handled here: desktop Chrome would turn an unhandled Esc into a close request too (v3.3 installed app)
      e.preventDefault();
      setNavOpen(false);
      // Back to the button that opened the menu
      queueMicrotask(() => document.getElementById(opener)?.focus());
    }
  });
  // MN-2: outside the menu and its buttons only a tap closes it (the pointer is lifted within 10 px and 500 ms of going
  // down), so a swipe that scrolls the page, or a press that turns into a long press, leaves it open
  let down: { x: number; y: number; at: number } | null = null;
  const outside = (e: Event): boolean => {
    const wrap = document.querySelector('.menu-wrap');
    // v3.9: a page link of the bar is a choice like one in the menu, not a tap beside it
    return !!wrap && e.target instanceof Node && !wrap.contains(e.target) && !(e.target instanceof Element && e.target.closest('.top-nav'));
  };
  document.addEventListener('pointerdown', (e) => {
    down = S.navOpen && outside(e) ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null;
  });
  document.addEventListener('pointercancel', () => {
    down = null;
  });
  document.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d || !S.navOpen || !outside(e)) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 10 && e.timeStamp - d.at <= 500) {
      setNavOpen(false);
      swallowNextClick();
    }
  });
  // The top bar (SH-7): hides on a scroll down, comes back on a scroll up, on focus inside it and while the menu is open
  window.addEventListener('scroll', onPageScroll, { passive: true });
  for (const type of MOVES) window.addEventListener(type, () => { lookPressed = false; }, { passive: true, capture: true });
  window.addEventListener('resize', afterShellRender);
  // The account button differs on a phone (a tip, no menu): redrawn in place when the window crosses that line, so it never
  // keeps the behaviour it was drawn with (a desktop window narrowed, a tablet pane resized, a phone turned)
  if (typeof window.matchMedia === 'function') window.matchMedia(PHONE_MQ).addEventListener('change', refreshAccountControl);
  // The bar is measured again once the web fonts are in (A-OWNER-83)
  void document.fonts?.ready.then(afterShellRender);
  // A web font that loads later (the hand face on its first use) changes the widths again
  document.fonts?.addEventListener?.('loadingdone', () => afterShellRender());
  document.addEventListener('focusin', (e) => {
    if (e.target instanceof Node && barEl()?.contains(e.target)) showBar();
    // Tab leaving the menu closes it without moving focus (otherwise focus lands under the open menu)
    if (S.navOpen && outside(e)) closeMenuKeepingFocus(e.target);
  });
}

/** The child indexes from <body> down to `node` (the closed menu changes only .menu-wrap, so paths outside it stay valid) */
function pathOf(node: Node): number[] | null {
  const out: number[] = [];
  let n: Element | null = node instanceof Element ? node : null;
  while (n && n !== document.body) {
    const parent: Element | null = n.parentElement;
    if (!parent) return null;
    out.unshift(Array.prototype.indexOf.call(parent.children, n));
    n = parent;
  }
  return n ? out : null;
}

/** The text of the phone account tip: who is signed in with the role, then the AI+ state line when there is one */
export function accountTipText(user: Pick<AuthUser, 'username' | 'displayName' | 'role' | 'canManageBanks'>, aiTip: string | null): string {
  const who = t('nav.accountLabel', { name: shownName(user), role: roleText(user) });
  return joinAccountTip(who, aiTip);
}

/** The two keys of the top bar save what Settings saves; the page stays where it is, and the bar with the keys too */
function saveLook(change: Partial<Settings>): void {
  lookPressed = true;
  updateSettings(change, redrawOnChange())
    .catch((e: unknown) => toast(t('act.settings.saveFailed', { reason: errorText(e) }), 6000));
}

/** The toggle's label: it names the look a press switches to */
function themeLabelOf(dark: boolean): string {
  return t(dark ? 'nav.themeToLight' : 'nav.themeToDark');
}

/**
 * v2.1 / v2.2: the light / dark toggle (moon when dark, sun when light). One press switches the look and saves the same
 * preference Settings uses. The shell's top bar and the quiz page's top row both use it (the quiz has no shell); the id lets
 * `refreshThemeButton` redraw whichever one is on the screen. `press` (v3.9): what a press does where nobody is signed in.
 */
export function themeButton(extraClass = '', press?: () => void): HTMLButtonElement {
  const dark = isDark();
  const label = themeLabelOf(dark);
  return h('button', {
    class: 'icon-btn theme-btn' + (extraClass ? ' ' + extraClass : ''), id: 'theme-btn', type: 'button', 'aria-label': label, title: label,
    onclick: press ?? (() => saveLook({ theme: toggledTheme(S.settings.theme, isDark()) })),
  }, icon(dark ? ICONS.moon : ICONS.sun));
}

/** v2.6: the switch of the hand-written look, left of the theme toggle: "Aa", hand-written while it is on (html[data-hand]); like the theme
 *  toggle its label names the look a press switches to. v3.9 (owner): saved in the account, as Settings › Text does. `press`: as above */
export function handButton(press?: () => void): HTMLButtonElement {
  const label = t(handMode() ? 'nav.handOff' : 'nav.handOn');
  return h('button', {
    class: 'icon-btn hand-btn', id: 'hand-btn', type: 'button', 'aria-label': label, title: label,
    // (its drawings are on their way before the finger is lifted)
    onpointerenter: () => void loadArt(),
    onclick: press ?? (() => saveLook({ handMode: !handMode() })),
  }, h('span', { class: 'hand-aa', 'aria-hidden': 'true' }, 'Aa'));
}

/** Redraws the top bar's theme toggle in place (the system theme changed while "follow system" is saved); no page render */
export function refreshThemeButton(): void {
  const btn = document.getElementById('theme-btn');
  if (!btn) return;
  const dark = isDark();
  const label = themeLabelOf(dark);
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.replaceChildren(icon(dark ? ICONS.moon : ICONS.sun));
}

/**
 * Closes the menu after Tab took the focus outside it. The render rebuilds the page and keepFocus only finds elements with
 * an id, so the element that took the focus is found again by its place in the page (otherwise the focus would fall back
 * to <body> and the next Tab would start at the top).
 */
function closeMenuKeepingFocus(target: EventTarget | null): void {
  const path = target instanceof Node ? pathOf(target) : null;
  setNavOpen(false);
  if (!path || (target instanceof Node && target.isConnected)) return;
  let el: Element | undefined = document.body;
  for (const i of path) el = el?.children[i];
  if (el instanceof HTMLElement && document.activeElement !== el) el.focus({ preventScroll: true });
}

/** v3.1.1 (owner): a small green paper plane next to the name in the menu while THIS device receives notifications
 *  (permission granted, subscribed, the account switch and the notification feature on) */
function pushMark(): HTMLElement | null {
  const v = pushView();
  if (!pushFeatureOn() || !v.accountOn || v.permission !== 'granted' || !v.subscribed) return null;
  const label = t('nav.pushOn');
  return h('span', { class: 'nav-push-on', role: 'img', 'aria-label': label, title: label }, miniIcon('plane', 'nav-push-ic'));
}
