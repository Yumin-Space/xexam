// A picture that always comes out the same is drawn once; every page gets a copy of it. The pages are built anew on every change, Home twice at
// the start alone, and copying is many times faster than drawing.
const drawn = new Map<string, Element>();

export function kept<T extends Element>(name: string, draw: () => T): T {
  let el = drawn.get(name);
  if (!el) {
    el = draw();
    drawn.set(name, el);
  }
  return el.cloneNode(true) as T;
}

/**
 * Puts a picture into its box. The first time it is drawn right after the page has been shown, so nobody waits for it (the box has its size
 * already); `seen` false: it is not visible on this screen now, it comes when the browser has nothing else to do.
 */
export function keptIn<T extends HTMLElement>(box: T, name: string, draw: () => Element, seen = true): T {
  const put = (): void => { box.append(kept(name, draw)); };
  if (drawn.has(name)) put();
  else if (seen) window.requestAnimationFrame(() => window.setTimeout(() => { if (box.isConnected) put(); }));
  else (window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 400)))(() => { if (box.isConnected) put(); }, { timeout: 2000 });
  return box;
}
