// v3.9: the waiting sign of everything the AI writes (AI Chat, the AI+ panel, the AI summary). In the hand-written look a pencil writes a wavy
// line and starts again, in the ink of the other drawings; the start screen (static markup in index.html) has the same one. The system look
// keeps its plain signs: a turning icon, or the words alone. Both take the same room, so nothing moves when Aa is pressed.
//   · writingPencil(text)   one row: the pencil and its line, then what is going on;
//   · pencilPage(text)      the empty page of an answer, as high as its first lines will be;
//   · pencilTail(md, on)    while an answer is being written: a small pencil after its last word (drawn by the stylesheet, hand-written look).
// The moving is all CSS (transform and dash offset only); with reduced motion the pencil stands still at the end of its line.
import '../styles/writing-pencil.css';
import { rng, sketchLine } from '../domain/sketch.ts';
import { h } from '../utils/dom.ts';
import { svg } from '../utils/svg.ts';
import { handMode } from './hand-mode.ts';
import { miniIcon } from './mini-icons.ts';

/** One round of the pencil in ms (the same as in writing-pencil.css) */
const ROUND_MS = 1600;

/** The wavy line, 96 x 8, and the pencil, 32 x 24: its shaded side and its lines (index.html holds a copy: writing-pencil.test.ts compares them) */
export const WAVE = 'M1 4.3C3.4 1.7 8.7 1.4 12.2 4.1S21.3 6.9 24.4 3.8 33 1.5 36.3 4.2 45 6.6 48.2 3.9 57 1.2 60.4 4 69 6.8 72.1 4.1 81 1.6 84.2 4 92 6.2 95 3.9';
export const PEN_SHADE = 'M9 13L25 2 29 7 12 17Z';
export const PEN_LINES = 'M9 13L25 2 29 7 12 17 3 21ZM9 13 12 17M22 5 26 10M3 21 5.3 17.6 6.9 19.4';

/** The page is drawn anew while the AI writes: a new pencil goes on where the old one was, by the clock */
const phase = (): string => `--wp-at:-${Math.round(performance.now() % ROUND_MS)}ms`;

/** A row: the pencil writing its line, then `text` (the live regions of the pages say it aloud); in the system look the words alone */
export function writingPencil(text: string): HTMLElement {
  return h('span', { class: 'wp' },
    handMode() ? h('span', { class: 'wp-draw', 'aria-hidden': 'true', style: phase() },
      svg('svg', { class: 'wp-wave', viewBox: '0 0 96 8', focusable: 'false' }, svg('path', { d: WAVE, pathLength: 100 })),
      svg('svg', { class: 'wp-pen', viewBox: '0 0 32 24', focusable: 'false' }, svg('path', { class: 'wp-shade', d: PEN_SHADE }), svg('path', { d: PEN_LINES }))) : null,
    h('span', { class: 'wp-text' }, text));
}

/** Another text in a sign that is already there (it keeps moving); false = there is none in `box`, or it is the one of the other look */
export function setPencilText(box: HTMLElement, text: string): boolean {
  const el = box.querySelector('.wp-text');
  if (!el || (box.querySelector('.wp-draw') !== null) !== handMode()) return false;
  if (el.textContent !== text) el.textContent = text;
  return true;
}

const rule = (seed: number, cls: string): SVGSVGElement =>
  svg('svg', { class: `wp-rule ${cls}`, viewBox: '0 0 300 4', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' },
    svg('path', { d: sketchLine({ x: 1, y: 2 }, { x: 299, y: 2 }, rng(seed), { w: 300, h: 4 })[0] }));

/** The empty page of an answer: the pencil writes the first line, two ruled ones wait under it; in the system look a turning icon and the words */
export const pencilPage = (text: string): HTMLElement => h('div', { class: 'wp-page' }, handMode()
  ? [h('p', { class: 'wp-first' }, writingPencil(text)), rule(32, 'wp-r2'), rule(33, 'wp-r3')]
  : h('p', { class: 'wp-first wp-plain' }, miniIcon('refresh', 'wp-turn'), h('span', { class: 'wp-text' }, text)));

/** The fade of the pencil after the last word, .2 s in writing-pencil.css, and a little more */
const FADE_MS = 250;

/** The small pencil after the last word of `md` (an .ai-md): there while `on`, then it fades away and leaves nothing behind */
export function pencilTail(md: HTMLElement, on: boolean): void {
  if (on) {
    md.classList.remove('wp-off');
    md.classList.add('wp-on');
  } else if (md.classList.contains('wp-on')) {
    md.classList.remove('wp-on');
    md.classList.add('wp-off');
    // A class that stayed would play the fade again each time the page is drawn anew, and keep the pencil's room in the last line
    setTimeout(() => md.classList.remove('wp-off'), FADE_MS);
  }
}
