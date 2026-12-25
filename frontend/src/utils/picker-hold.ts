// Redrawing the page closes the open list of a <select> and the calendar of a date field. No browser says that one is open, so a
// background redraw waits from the moment such a field is used until something was chosen, the focus has left it, or PICK_MS.

const PICKERS = 'select, input:is([type="date"], [type="time"], [type="datetime-local"], [type="month"])';
export const PICK_MS = 30_000;

let field: Element | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const waiting = new Set<() => void>();

function free(): void {
  clearTimeout(timer);
  field = null;
  const draws = [...waiting];
  waiting.clear();
  for (const draw of draws) draw();
}

/** Runs `draw` now, or once when the field that is being used is done (the same function asked for again while it waits runs once) */
export function afterPicker(draw: () => void): void {
  if (field?.isConnected) waiting.add(draw);
  else draw();
}

/** Installs the listeners (once, at the start of the app) */
export function installPickerHold(): void {
  const used = (e: Event): void => {
    const el = (e.target as Partial<Element> | null)?.closest?.(PICKERS);
    if (!el) return;
    field = el;
    clearTimeout(timer);
    timer = setTimeout(free, PICK_MS);
  };
  // After the handlers of the event itself
  const done = (e: Event): void => {
    if (field && e.target === field) setTimeout(free, 0);
  };
  document.addEventListener('pointerdown', used, true);
  document.addEventListener('keydown', used, true);
  document.addEventListener('change', (e) => {
    // (a date is typed in parts, each of them is a change)
    if ((e.target as Partial<Element> | null)?.tagName === 'SELECT') done(e);
  }, true);
  document.addEventListener('focusout', done, true);
}
