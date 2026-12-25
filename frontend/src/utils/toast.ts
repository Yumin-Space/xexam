import { toastLiftPx } from '../domain/viewport.ts';

let timer: number | undefined;
/** Set while a text waits for the toast to settle in a dialog */
let settling: number | undefined;
/** The one toast element (index.html). Kept here: it may stand in a dialog that is just being removed */
let bar: HTMLElement | null = null;
const toastEl = (): HTMLElement | null => {
  if (!bar?.isConnected) bar = document.getElementById('toast') ?? bar;
  return bar;
};

/** Toast bar at the bottom of the screen. ms defaults to 2.5 seconds (callers pass 3500 for a two-line text). */
export function toast(msg: string, ms = 2500): void {
  const t = toastEl();
  if (!t) return;
  const waits = place(t) || settling !== undefined;
  // (a text that still waits gives way to this newer one)
  window.clearTimeout(settling);
  settling = undefined;
  if (waits) {
    // A screen reader reads only what changes in an element that is there already
    t.textContent = '';
    settling = window.setTimeout(() => {
      settling = undefined;
      show(t, msg);
    }, 50);
  } else show(t, msg);
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    timer = undefined;
    t.classList.remove('show');
    leaveDialog?.();
  }, ms);
}

function show(t: HTMLElement, msg: string): void {
  t.textContent = msg;
  // the pinned bar may have moved since the last measure (a short page scrolled): measure it again before showing
  refreshLift?.();
  liftOverActions(t);
  t.classList.add('show');
}

// ---------- A toast while a dialog is open (v3.8) ----------
// An open dialog lies above everything of the page, and what is outside it is not read out. So the toast moves into the topmost
// dialog, and back to the page when that closes or the toast is over.

/** Set while the toast stands in a dialog: takes it out again */
let leaveDialog: (() => void) | null = null;

/** Puts the toast where it is seen; true when it moved */
function place(t: HTMLElement): boolean {
  const open = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  const host = open[open.length - 1];
  if (!host || t.parentElement === host) return false;
  leaveDialog?.();
  host.append(t);
  // A dialog that draws itself again drops the toast with its old content
  const watch = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
    if (t.parentElement !== host && host.isConnected) host.append(t);
  });
  watch?.observe(host, { childList: true });
  const closed = (): void => {
    leaveDialog?.();
    if (timer !== undefined) place(t);
    liftOverActions(t);
  };
  host.addEventListener('close', closed);
  leaveDialog = () => {
    leaveDialog = null;
    watch?.disconnect();
    host.removeEventListener('close', closed);
    document.body.append(t);
  };
  return true;
}

/** In a dialog whose buttons lie at the bottom of the screen (a phone) the toast stands above them */
function liftOverActions(t: HTMLElement): void {
  if (!leaveDialog) t.style?.removeProperty('--toast-lift');
  else {
    const row = t.parentElement?.querySelector(':scope > .acts, :scope > .dlg-form > .acts');
    if (row) t.style.setProperty('--toast-lift', `${liftOver(row.getBoundingClientRect(), true, safeBottomPx())}px`);
    else t.style.removeProperty('--toast-lift');
  }
}

// ---------- Keeping toasts above a pinned bottom bar (SH-4) ----------

let stopLift: (() => void) | null = null;
let refreshLift: (() => void) | null = null;

/** The bottom safe-area inset in px (measured through a throw-away probe; env() cannot be read directly) */
function safeBottomPx(): number {
  const p = document.createElement('div');
  p.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)';
  document.body.append(p);
  const v = parseFloat(getComputedStyle(p).paddingBottom) || 0;
  p.remove();
  return v;
}

/** The toast's distance from the bottom so that it does not cover `r` (a bar near the bottom of the screen) */
function liftOver(r: DOMRect, visible: boolean, safeBottom: number): number {
  const topH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0;
  // The visible bottom: on iOS innerHeight includes the keyboard (--kb), and #toast's CSS adds --kb itself, so measure above it
  const kb = parseFloat(document.documentElement.style.getPropertyValue('--kb')) || 0;
  return toastLiftPx(visible, r.top, r.bottom, window.innerHeight - kb, toastEl()?.offsetHeight ?? 40, topH, kb > 0 ? 0 : safeBottom);
}

function setLift(px: number): void {
  document.documentElement.style.setProperty('--toast-lift', `${px}px`);
}

/**
 * While `el` (a pinned bottom bar: the practice / exam action bar, the Home start bar, the AI Chat composer) is on screen,
 * toasts sit above it: `--toast-lift` on :root = the room it takes from the bottom of the window + 12 px, but only when the toast's
 * default place would touch it, and never so high that the toast leaves the screen; otherwise 24 px. `null` clears it. A page calls
 * this when it renders; the route change clears it again.
 */
export function liftToastAbove(el: HTMLElement | null): void {
  stopLift?.();
  stopLift = null;
  refreshLift = null;
  setLift(24);
  if (!el || typeof IntersectionObserver === 'undefined') return;
  let visible = true;
  // The bottom safe area changes only with the window (rotation): measured here and again on resize, not on every scroll
  let safeBottom = safeBottomPx();
  const apply = (): void => {
    if (!el.isConnected) return;
    setLift(liftOver(el.getBoundingClientRect(), visible, safeBottom));
  };
  const io = new IntersectionObserver((entries) => {
    const last = entries[entries.length - 1];
    if (last) visible = last.isIntersecting;
    apply();
  });
  io.observe(el);
  let ro: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(apply);
    ro.observe(el);
  }
  // A sticky bar moves with the page until it is pinned: follow it (once per frame at most)
  let frame = 0;
  const onMove = (): void => {
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      apply();
    });
  };
  const onResize = (): void => {
    safeBottom = safeBottomPx();
    onMove();
  };
  window.addEventListener('scroll', onMove, { passive: true });
  window.addEventListener('resize', onResize);
  // The keyboard opening or closing changes --kb without a window resize (iOS): follow the visual viewport too
  window.visualViewport?.addEventListener('resize', onMove);
  apply();
  refreshLift = apply;
  stopLift = () => {
    io.disconnect();
    ro?.disconnect();
    window.removeEventListener('scroll', onMove);
    window.removeEventListener('resize', onResize);
    window.visualViewport?.removeEventListener('resize', onMove);
    if (frame) window.cancelAnimationFrame(frame);
  };
}

// Every route change clears the lift. This listener is registered when the module loads, before the router's, so a page that
// renders for the new route (and calls liftToastAbove again) always comes after it.
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => liftToastAbove(null));
}
