// A page redraw between "button down" and "button up" removes the pressed element, and the browser then sends no click at all (a
// click that also brings the window to the front starts a background read, and its answer used to swallow the click). While the
// main pointer is down, background redraws therefore wait. main.ts asks `held()` in render() and draws in `onRelease`; a component that
// draws itself when an answer arrives (the Activity log) draws through `afterHold`.
//   · a click ends the hold before its handlers run (so what they draw is drawn at once), the waiting draw comes after them;
//   · no click within CLICK_WAIT_MS of the pointer going up, a cancelled pointer, the window losing the focus, or a pointer that
//     stays down for MAX_HOLD_MS (a long press, a lost "up") end it too, so drawing can never stay blocked.

export const CLICK_WAIT_MS = 60;
export const MAX_HOLD_MS = 1000;

export interface PointerHold {
  down(): void;
  up(): void;
  click(): void;
  cancel(): void;
  held(): boolean;
  /** Runs `draw` now, or once when the hold ends (the same function asked for again while it waits runs once) */
  after(draw: () => void): void;
}

export interface HoldTimers {
  set(fn: () => void, ms: number): unknown;
  clear(id: unknown): void;
}

export function createPointerHold(onRelease: () => void, timers: HoldTimers): PointerHold {
  let on = false;
  let timer: unknown = null;
  const waiting = new Set<() => void>();
  const wait = (ms: number): void => {
    if (timer != null) timers.clear(timer);
    timer = timers.set(end, ms);
  };
  function end(): void {
    if (timer != null) timers.clear(timer);
    timer = null;
    on = false;
    onRelease();
    const draws = [...waiting];
    waiting.clear();
    for (const draw of draws) draw();
  }
  return {
    down: () => {
      on = true;
      wait(MAX_HOLD_MS);
    },
    up: () => {
      if (on) wait(CLICK_WAIT_MS);
    },
    click: () => {
      if (!on) return;
      on = false;
      wait(0);
    },
    cancel: () => {
      if (on) end();
    },
    held: () => on,
    after: (draw) => {
      if (on) waiting.add(draw);
      else draw();
    },
  };
}

/** A redraw asked for by an input event itself (a key, the pointer going up, a chosen option) is the person's own: it never waits */
export const isInputEvent = (type: string | undefined): boolean => type != null && /^(pointer|mouse|touch|key|click|change|input)/.test(type);

let installed: PointerHold | null = null;

/** A background draw of a component that does not go through render(): now, or right after the pressed button is released */
export function afterHold(draw: () => void): void {
  if (installed) installed.after(draw);
  else draw();
}

/** Installs the listeners (once, main.ts); `onRelease` draws what waited. Returns whether a redraw must wait now. */
export function installPointerHold(onRelease: () => void): () => boolean {
  const hold = createPointerHold(onRelease, { set: (fn, ms) => window.setTimeout(fn, ms), clear: (id) => window.clearTimeout(id as number) });
  installed = hold;
  document.addEventListener('pointerdown', (e) => {
    if (e.isPrimary && e.button === 0) hold.down();
  }, true);
  document.addEventListener('pointerup', (e) => {
    if (e.isPrimary) hold.up();
  }, true);
  document.addEventListener('click', () => hold.click(), true);
  document.addEventListener('pointercancel', () => hold.cancel(), true);
  window.addEventListener('blur', () => hold.cancel());
  return () => hold.held() && !isInputEvent(window.event?.type);
}
