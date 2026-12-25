// A small drawing on the lower edge of the practice and exam page, another one from question to question: from the atom to the galaxy, with
// the tools and the books between them. It lies only where a short question leaves the screen empty: nothing moves for it, nothing is
// covered by it.
import { h } from '../utils/dom.ts';
import { atom, comet, earth, galaxy, helix, molecule, saturn, spark, stars, system } from './cosmos.ts';
import { kept } from './kept.ts';
import { pen, type Pen } from './pen.ts';
import { onResize } from './room.ts';
import { arcD, outside } from './shapes.ts';
import { compasses, globe, hourglass, pencil, pile, ruler, setSquare, telescope } from './tools.ts';

const W = 150, H = 96, FLOOR = 92;
/** Free height (px) between the end of the page and the bar, from which on a picture is drawn */
const ROOM = 150;

/** The larger the number, the larger the thing */
const THINGS: ReadonlyArray<(p: Pen) => void> = [
  (p) => p.at(98, 47, 1, () => atom(p, 43)),
  (p) => p.at(82, 50, 0.96, () => molecule(p)),
  (p) => p.at(8, 60, 1, () => helix(p, 138), -8),
  (p) => { p.cast(84, FLOOR, 60); p.at(20, FLOOR - 2, 1, () => ruler(p, 122)); p.at(34, FLOOR - 24, 1, () => pencil(p, 92), -9); },
  (p) => {
    // the pair of compasses has just drawn its circle
    p.fine(arcD(70, FLOOR - 7, 58, 11, -8, 296), 'a-soft');
    p.at(98, FLOOR - 5, 0.86, () => compasses(p)); p.fill(`E80 ${FLOOR - 5} 1.4 1.4`, 'a-star');
  },
  (p) => { p.cast(74, FLOOR + 1, 62); p.at(14, FLOOR, 1, () => pile(p, [[0, 66, 13], [6, 54, 11]])); p.at(118, FLOOR, 0.82, () => globe(p)); },
  (p) => { p.cast(92, FLOOR + 1, 46); p.at(26, FLOOR, 1, () => setSquare(p, 78, 74)); p.at(126, FLOOR, 1.1, () => hourglass(p)); },
  (p) => { stars(p, 150, 60, 34, 8, 2, (x, y) => y < 44 || x < 60); p.ink(`M6 ${FLOOR} L148 ${FLOOR - 0.4}`); p.at(92, FLOOR, 0.94, () => telescope(p)); },
  (p) => { stars(p, 150, 94, 34, 5, 3, (x, y) => Math.hypot(x - 96, y - 50) > 46); p.at(96, 50, 1, () => earth(p, 38)); },
  (p) => { stars(p, 150, 94, 44, 6, 3, outside(86, 48, 68, 34, -17)); p.at(86, 48, 1, () => saturn(p, 27)); },
  (p) => { p.at(28, 72, 1, () => comet(p, 112, 5.4)); spark(p, 40, 20, 4); spark(p, 122, 78, 3); p.dots([[18, 40], [92, 86], [70, 14], [142, 54]], 1.5); },
  (p) => p.at(78, 48, 1, () => system(p, 8, [{ rx: 25, at: 210, r: 2, kind: 'dark' }, { rx: 40, at: 330, r: 3.2, kind: 'earth' }, { rx: 55, at: 120, r: 2.6 }, { rx: 70, at: 212, r: 5.4, kind: 'ring' }], 0.44, 12)),
  (p) => p.at(76, 48, 1, () => galaxy(p, 70)),
];

export function still(n: number): HTMLElement {
  const k = n % THINGS.length;
  const pic = kept(`still ${k}`, () => {
    // (with the lines the owner approved, whatever was improved in the pen and the shapes since: still.test.ts)
    const p = pen(W, H, 100 + k, 0.6, true);
    THINGS[k]!(p);
    return p.done();
  });
  const el = h('div', { class: 'a-still a-out', 'aria-hidden': 'true' }, pic);
  onResize(el, () => {
    const page = el.parentElement!, end = page.querySelector('.gh-line'), bar = page.querySelector<HTMLElement>('.pfoot');
    const high = document.documentElement.clientHeight;
    const floor = bar && getComputedStyle(bar).position === 'fixed' ? bar.getBoundingClientRect().top : high;
    // (a page that scrolls has no room, wherever it stands)
    const room = end ? floor - (end.getBoundingClientRect().bottom + window.scrollY) : 0;
    el.classList.toggle('a-out', room < ROOM);
    el.style.bottom = `${high - floor + (floor === high ? 16 : 0)}px`;
    // on wide screens under the right edge of the page, not in the corner of the window
    el.style.right = `${Math.max(20, document.documentElement.clientWidth - page.querySelector('.quiz-grid')!.getBoundingClientRect().right)}px`;
  });
  return el;
}
