// v3.9: a hand-drawn picture draws itself, once per start of the app, when it is first seen: its lines (class ink-line, pathLength 1)
// run along, then its dots and words (class ink-dot, --ink-d = when, in ms) appear. A page that is drawn again meanwhile goes on
// where it was (--ink-t: every animation under .ink-in takes it into its delay). Nothing moves with "reduce motion", and without an
// IntersectionObserver the finished picture stands there at once.
import '../styles/draw-in.css';

/** When a picture began to draw itself (performance.now()) */
const began = new Map<string, number>();

/** `len`: how long the whole picture takes (ms). `now`: it stands on the first screen and begins with its first frame */
export function drawIn(el: Element & { style: CSSStyleDeclaration }, key: string, len = 1200, now = false): void {
  if (typeof IntersectionObserver === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const start = (gone: number): void => {
    el.style.setProperty('--ink-t', `${-Math.round(gone)}ms`);
    el.classList.add('ink-in');
    // The clock runs from the frame that shows it: at the start of the app the first one may take a while
    window.requestAnimationFrame(() => {
      if (!began.has(key)) began.set(key, performance.now());
      window.setTimeout(() => el.classList.remove('ink-in'), len - gone);
    });
  };
  /** From the beginning, or from where the same picture on the page before this one was */
  const go = (): void => {
    const t = began.get(key), gone = t === undefined ? 0 : performance.now() - t;
    if (gone < len) start(gone);
  };
  if (now || began.has(key)) {
    go();
    return;
  }
  // The observer speaks for the first time right after the first frame, about a picture out of sight too. Until then nothing of it shows:
  // else it would stand there finished, vanish, and be drawn once more
  el.classList.add('ink-wait');
  const io = new IntersectionObserver((seen) => {
    el.classList.remove('ink-wait');
    if (!seen.some((e) => e.isIntersecting)) return;
    io.disconnect();
    go();
  }, { threshold: 0.4 });
  io.observe(el);
}

/** Marks a path as a line that is drawn along */
export const inkLine = <T extends SVGElement>(p: T): T => {
  p.setAttribute('pathLength', '1');
  p.classList.add('ink-line');
  return p;
};
/** Marks something that appears after `ms` */
export const inkDot = <T extends SVGElement>(p: T, ms: number): T => {
  p.classList.add('ink-dot');
  p.style.setProperty('--ink-d', `${Math.round(ms)}ms`);
  return p;
};
