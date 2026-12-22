// v3.5: the bank box of the "Most missed" board on Home: a small select-like button at the right of the card's title that
// names the bank on the board, and the menu of every practised bank it opens. The same rules as the app's other menus: Escape,
// a tap outside, Tab leaving it and the installed app's Back close it; Escape, Back and a choice give the button its focus back.
// The menu opens and closes in place (the board keeps its picked question) and an open one survives a redraw of the page.
import { t } from '../i18n/index.ts';
import { onRouteChange } from '../state/actions.ts';
import { noteBackState, registerBackLayer } from '../state/app-back.ts';
import { onClearUserData } from '../state/store.ts';
import { isAppMode } from '../utils/app-mode.ts';
import { h } from '../utils/dom.ts';
import { miniIcon } from './mini-icons.ts';
import { swallowNextClick } from './shell.ts';

export interface PickBank {
  id: number;
  name: string;
}

export interface BankPickerOptions {
  /** Every practised bank, the latest first */
  banks: readonly PickBank[];
  /** The bank on the board */
  current: number;
  /** How many questions a bank's board shows (read when the menu opens; 0 = no number) */
  count: (id: number) => number;
  onPick: (id: number) => void;
}

const BTN_ID = 'dash-bank-btn';
const MENU_ID = 'dash-bank-menu';
/** The menu is never taller than this (px), and it keeps this far from the edges of the screen */
const MENU_MAX = 360;
const EDGE = 8;
/** Gap between the box and the menu (px, --pop-gap) */
const GAP = 6;

let open = false;
let installed = false;
/** Draws the menu of the box that is on the page (null before the first one) */
let sync: (() => void) | null = null;

const isOpen = (): boolean => open && document.getElementById(MENU_ID) !== null;

function setOpen(on: boolean, focusBtn = false): void {
  if (open === on) return;
  open = on;
  sync?.();
  if (focusBtn) document.getElementById(BTN_ID)?.focus({ preventScroll: true });
  if (isAppMode()) noteBackState();
}

/** Below the box, or above it when only there is enough room; the list scrolls inside when it is longer than the room. It opens
 *  with the bank on the board in the middle (`keep` null); a redraw or a resize keeps it scrolled where it was */
function place(keep: number | null): void {
  const menu = document.getElementById(MENU_ID);
  const box = document.querySelector('.dash-bank-face')?.getBoundingClientRect();
  if (!menu || !box) return;
  menu.style.maxHeight = `${MENU_MAX}px`;
  const want = menu.offsetHeight;
  const bar = Math.max(0, document.querySelector('.topbar-pin:not(.topbar-hide)')?.getBoundingClientRect().bottom ?? 0);
  const below = (window.visualViewport?.height ?? window.innerHeight) - box.bottom - GAP - EDGE;
  const above = box.top - bar - GAP - EDGE;
  const up = below < want && above > below;
  menu.classList.toggle('up', up);
  // Upwards it keeps clear of the status bar (the top bar, while it shows, already does)
  const inset = !up ? 'env(safe-area-inset-bottom, 0px)' : bar > 0 ? '0px' : 'env(safe-area-inset-top, 0px)';
  menu.style.maxHeight = `min(${MENU_MAX}px, calc(${Math.max(96, Math.floor(up ? above : below))}px - ${inset}))`;
  // Scrolls the list only, never the page
  const cur = menu.querySelector<HTMLElement>('[aria-checked="true"]');
  if (keep !== null) menu.scrollTop = keep;
  else if (cur) menu.scrollTop = Math.max(0, cur.offsetTop + cur.offsetHeight / 2 - menu.clientHeight / 2);
}

function install(): void {
  if (installed) return;
  installed = true;
  registerBackLayer({ id: 'dashBank', isOpen, close: () => setOpen(false, true) });
  onRouteChange(() => { open = false; });
  onClearUserData(() => { open = false; });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.isComposing || !isOpen() || document.querySelector('dialog[open]')) return;
    e.preventDefault();
    setOpen(false, true);
  });
  // Only a tap outside closes it (like the top-bar menu): a swipe that scrolls the page leaves it open, and the closing tap
  // presses nothing under it
  let down: { x: number; y: number; at: number } | null = null;
  const outside = (e: Event): boolean => e.target instanceof Node && !document.querySelector('.dash-bank')?.contains(e.target);
  document.addEventListener('pointerdown', (e) => { down = isOpen() && outside(e) ? { x: e.clientX, y: e.clientY, at: e.timeStamp } : null; });
  document.addEventListener('pointercancel', () => { down = null; });
  document.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (!d || !isOpen() || !outside(e)) return;
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) <= 10 && e.timeStamp - d.at <= 500) {
      // Scrolled off the screen there is nothing to close by hand: that tap does what it says
      const r = document.getElementById(MENU_ID)?.getBoundingClientRect();
      const seen = !!r && r.bottom > 0 && r.top < window.innerHeight;
      setOpen(false);
      if (seen) swallowNextClick();
    }
  });
  // Tab leaving the menu closes it without moving the focus
  document.addEventListener('focusin', (e) => { if (isOpen() && outside(e)) setOpen(false); });
  window.addEventListener('resize', () => { if (isOpen()) place(document.getElementById(MENU_ID)?.scrollTop ?? null); });
}

function menuOf(o: BankPickerOptions): HTMLElement {
  const items = o.banks.map((b) => {
    const on = b.id === o.current;
    const n = o.count(b.id);
    return h('button', {
      id: `dash-bank-${b.id}`, class: 'dash-bank-item', type: 'button', role: 'menuitemradio', 'aria-checked': String(on), tabindex: on ? '0' : '-1',
      'aria-label': n > 0 ? t('dash.wrong.bankN', { bank: b.name, n }) : null,
      onclick: () => {
        setOpen(false, true);
        if (!on) o.onPick(b.id);
      },
    },
    h('span', { class: 'dash-bank-chk', 'aria-hidden': 'true' }, on ? miniIcon('check', 'dash-bank-ic') : null),
    h('span', { class: 'dash-bank-lbl' }, b.name),
    n > 0 ? h('span', { class: 'dash-bank-n', 'aria-hidden': 'true' }, String(n)) : null);
  });
  return h('div', {
    id: MENU_ID, class: 'dash-bank-menu', role: 'menu', 'aria-label': t('dash.wrong.banks'),
    onkeydown: (e: KeyboardEvent) => {
      const at = items.indexOf(document.activeElement as HTMLButtonElement);
      const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
      if (to == null) return;
      e.preventDefault();
      items[(to + items.length) % items.length]?.focus();
    },
  }, ...items);
}

/** The box with its menu; with one practised bank the plain name in the same place */
export function bankPicker(o: BankPickerOptions): HTMLElement {
  const name = o.banks.find((b) => b.id === o.current)?.name ?? '';
  if (o.banks.length < 2) {
    open = false;
    return h('span', { class: 'dash-bank-one', title: name }, name);
  }
  install();
  const btn = h('button', {
    id: BTN_ID, class: 'dash-bank-btn', type: 'button', title: name, 'aria-haspopup': 'menu', 'aria-controls': MENU_ID,
    'aria-label': t('dash.wrong.bankPick', { bank: name }),
    onclick: () => {
      setOpen(!open);
      if (open) focusCurrent();
    },
    onkeydown: (e: KeyboardEvent) => {
      if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      e.preventDefault();
      setOpen(true);
      focusCurrent();
    },
  }, h('span', { class: 'dash-bank-face' }, h('span', { class: 'dash-bank-t' }, name), miniIcon('chevDown', 'dash-bank-ic dash-bank-chev')));
  const host = h('div', { class: 'dash-bank' }, btn);
  sync = (): void => {
    btn.setAttribute('aria-expanded', String(open));
    // While the page is redrawn the old menu is still on it
    const keep = document.getElementById(MENU_ID)?.scrollTop ?? null;
    host.querySelector(`#${MENU_ID}`)?.remove();
    if (!open) return;
    host.append(menuOf(o));
    // Placed once it is on the page: at once when it opens there, after the redraw when it was open before
    if (host.isConnected) place(keep);
    else queueMicrotask(() => place(keep));
  };
  sync();
  return host;
}

const focusCurrent = (): void => document.querySelector<HTMLElement>(`#${MENU_ID} [aria-checked="true"]`)?.focus({ preventScroll: true });
