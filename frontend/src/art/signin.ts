// v3.9: the drawings round the card of the sign-in pages. The card never moves for them (owner): each one stands in room that is free in
// both looks. Wide screens: at the left what lies at hand (books, globe, compasses, a telescope that looks up), at the right what it looks
// at (the Milky Way, Saturn, the Earth, seen from the ground of the moon), both standing at the height of the card's lower edge. Phones and tablets: books and
// globe on the card's upper edge under a few stars, the row of the planets under the language row. By night the whole page has
// stars. What does not fit is left out (signin.css).
import { rng } from '../domain/sketch.ts';
import { isDark } from '../state/preferences.ts';
import { h } from '../utils/dom.ts';
import { once } from './once.ts';
import type { SigninPlace } from './types.ts';
import { keptIn } from './kept.ts';
import { crater, earth, milkyWay, planetRow, plough, saturn, stars } from './cosmos.ts';
import { pen } from './pen.ts';
import { arcD, outside } from './shapes.ts';
import { compasses, globe, pencil, pile, telescope } from './tools.ts';

type Pic = SVGSVGElement;

/** The side pictures: their lower edge is the floor */
const W = 340, FLOOR = 296;

/** By night (dark theme) the whole page has a sky, fewer stars the lower one looks; black points on a white page would look like dust */
function sky(): Pic {
  const p = pen(1600, 640, 19), rnd = rng(23);
  const tips = [[1027, 41, 4.3], [1178, 193, 4.2], [190, 79, 4.3], [538, 178, 2.9], [1285, 300, 4.6], [146, 558, 4.8], [1379, 186, 3.9], [356, 252, 3.8], [1500, 360, 3.8],
    [60, 300, 3.4], [1466, 70, 3.2], [330, 40, 3.2]] as const;
  stars(p, 1600, 640, 520, 87, tips, (_, y) => rnd() > (y / 640) ** 1.4, 14);
  const pic = p.done('a-sky');
  // (it covers the page whatever its shape, seen from the middle of its upper edge)
  pic.setAttribute('preserveAspectRatio', 'xMidYMin slice');
  return pic;
}

function left(): Pic {
  const p = pen(W, FLOOR, 12, 0.7);
  p.ink(`M3 ${FLOOR} L${W - 3} ${FLOOR}`);
  // (no star of the sky behind the lines of the Plough)
  p.at(206, 10, 1.12, () => { p.face('M-5 44 L92 -5 L110 -5 L110 83 L-5 83 Z'); plough(p); });
  p.at(8, FLOOR, 1.34, () => pile(p, [[0, 84, 14], [7, 66, 12], [2, 74, 13]]));
  p.at(66, FLOOR - 55, 1.62, () => globe(p, true));
  p.at(168, FLOOR - 1, 1.02, () => compasses(p));
  p.at(256, FLOOR, 1.5, () => telescope(p));
  return p.done('a-side');
}

function right(): Pic {
  const p = pen(W, FLOOR, 13, 0.7);
  milkyWay(p, W, 226, 1500, 17, [[34, 40, 6], [92, 96, 4], [310, 150, 5], [148, 20, 3.4], [268, 206, 3.6]]);
  p.at(212, 88, 1, () => { p.at(0, 0, 1, () => p.face('E0 0 92 33'), -17); p.face('E0 0 46 46'); saturn(p, 38); });
  p.at(74, 160, 1, () => { p.face('E0 0 34 34'); earth(p, 28); });
  // the ground of the moon, from one end of the floor to the other
  const R = 333.4, ground = arcD(W / 2, FLOOR + R - 46, R, R, -120.5, -59.5);
  p.face(`${ground} L${W - 1} ${FLOOR} L1 ${FLOOR} Z`); p.ink(ground);
  for (const [x, y, r] of [[108, 270, 15], [206, 262, 9], [262, 281, 17], [168, 286, 7], [52, 288, 8], [306, 290, 6]] as const) crater(p, x, y, r, 0.3);
  return p.done('a-side');
}

/** On the card's edge as on a shelf; over it, at the right, a planet among stars. Where the room is low (a phone browser with its bars) the
 *  low ones take their place: books and a pencil, the planet small */
function shelf(): Pic[] {
  const p = pen(140, 72, 14, 0.6), q = pen(150, 72, 15, 0.6), r = pen(124, 34, 17, 0.6), s = pen(90, 34, 18, 0.6);
  p.at(4, 72, 0.84, () => pile(p, [[0, 66, 13], [6, 54, 12], [2, 58, 11]]));
  p.at(110, 72, 0.68, () => globe(p));
  // (the planet brings its own stars: those of the night sky behind it are covered)
  q.face('M14 0 L150 0 L150 65 L14 65 Z'); s.face('M8 0 L90 0 L90 28 L8 28 Z');
  stars(q, 150, 46, 22, 7, [[60, 14, 4.4], [30, 38, 3], [143, 57, 3]], outside(106, 32, 44, 27), 11);
  q.at(106, 32, 1, () => saturn(q, 16));
  r.at(4, 34, 0.84, () => pile(r, [[0, 64, 13], [6, 52, 12]]));
  r.at(72, 30.6, 0.92, () => pencil(r, 52));
  s.at(62, 16, 1, () => saturn(s, 9)); stars(s, 40, 25, 8, 4, [[28, 9, 3.4], [10, 20, 2.4]], () => true, 8);
  return [p.done('a-high a-at-left'), q.done('a-high a-at-right'), r.done('a-low a-at-left'), s.done('a-low a-at-right')];
}

/** The planets in a row */
function foot(): Pic {
  const p = pen(230, 58, 16, 0.4);
  p.at(2, 29, 1, () => planetRow(p));
  return p.done('a-foot');
}

const PICS: Record<SigninPlace, () => Pic | Pic[]> = { sky, shelf, left, right, foot };
/** Where each place is seen at all (signin.css); the sky only in the dark theme */
const SEEN: Record<SigninPlace, () => boolean> = {
  sky: () => isDark(), shelf: () => !WIDE.matches, foot: () => !WIDE.matches, left: () => WIDE.matches, right: () => WIDE.matches,
};
const WIDE = window.matchMedia('(min-width: 900px)');

/** The drawings for one place; they come up the first time only, not again with Aa or another language */
export function signinArt(place: SigninPlace): HTMLElement {
  const box = h('div', { class: `a-signin a-signin-${place}${once(`signin-${place}`) ? ' a-go' : ''}`, 'aria-hidden': 'true' });
  return keptIn(box, `signin ${place}`, () => h('div', { class: 'a-place' }, PICS[place]()), SEEN[place]());
}
