// The pictures: beside Home's calendar, the result, empty lists, waiting. What stands in them: cosmos.ts, tools.ts
import { rng } from '../domain/sketch.ts';
import { svg } from '../utils/svg.ts';
import { atomWays, comet, crater, earth, fullMoon, galaxy, milkyWay, nucleus, planet, saturn, spark, stars, sun, system, wideGalaxy, type PlanetKind } from './cosmos.ts';
import { kept } from './kept.ts';
import { pen } from './pen.ts';
import { arcD, dashD, outside } from './shapes.ts';
import { flag, openBook, rocket, telescope } from './tools.ts';

type Pic = SVGSVGElement;

/** What the picture beside the calendar shows (which one at which hour: days.ts) */
export type View = 'planets' | 'galaxy' | 'system' | 'milkyway';
export function hourScene(view: View): Pic {
  const p = pen(132, 112, 21, 0.6);
  switch (view) {
    case 'system':
      stars(p, 132, 112, 54, 7, [[13, 15, 4], [106, 10, 3.4], [121, 92, 3.6], [20, 97, 2.8]], outside(66, 56, 72, 39, -13.75), 9);
      p.at(66, 56, 1, () => system(p, 8.4, [{ rx: 34, at: 338, r: 2.9 }, { rx: 48, at: 128, r: 3.5, kind: 'earth' }, { rx: 63, at: 206, r: 5.6, kind: 'ring' }], 0.48, 12, [1.22, 1.36, 1.52]), -13.75);
      break;
    case 'planets':
      // the Earth, and the moon on its way round it
      stars(p, 132, 112, 60, 76, [[14, 18, 4], [80, 8, 4.4], [126, 72, 3.4], [104, 98, 3]], outside(58, 62, 69, 47, -24), 9);
      p.at(58, 62, 1, () => { p.fine(dashD(63, 41, 5, 3), 'a-soft'); earth(p, 30); }, -24);
      p.at(107, 29, 1, () => { p.face('E0 0 13 13'); fullMoon(p, 9); });
      break;
    case 'galaxy':
      stars(p, 132, 112, 26, 100, [[10, 16, 4.6], [25, 25, 3.2], [119, 68, 4.4], [17, 95, 3.6]], outside(66, 56, 66, 34, -22), 9);
      p.at(66, 56, 1, () => galaxy(p, 62));
      break;
    default:
      milkyWay(p, 132, 108, 780, 4, [[22, 18, 4], [120, 74, 3.6], [58, 10, 2.8], [92, 98, 3]], 50);
      p.ink('M12 109.6 L58 109.4');
      // (no star touches its tube)
      p.at(34, 71, 0.66, () => p.face('M-46 -11 L-6 -14 L60 -20 L62 20 L-6 14 L-46 11 Z'), -36);
      p.at(34, 109.4, 0.66, () => telescope(p));
  }
  return p.done('a-hour');
}

/** The same on a wide page: 620 x 210 */
export function hourWide(view: View): Pic {
  const p = pen(620, 210, 22, 0.7);
  switch (view) {
    case 'system':
      stars(p, 620, 206, 150, 334, [[40, 26, 4], [160, 14, 3.2], [470, 12, 3.6], [590, 40, 4], [24, 182, 3.6], [600, 176, 3.4]], outside(310, 106, 303, 118), 14);
      p.at(310, 106, 1, () => system(p, 15, [
        { rx: 80, at: 214, r: 2.6, kind: 'dark' }, { rx: 112, at: 334, r: 4.6 }, { rx: 146, at: 152, r: 6, kind: 'earth' }, { rx: 184, at: 28, r: 3.6, kind: 'dark' },
        { rx: 232, at: 196, r: 14, kind: 'bands' }, { rx: 284, at: 322, r: 11.4, kind: 'ring' },
      ], 0.33, 16, [1.24, 1.4, 1.58]));
      break;
    case 'planets': {
      const row: ReadonlyArray<readonly [number, number, PlanetKind]> = [[158, 3.6, 'dark'], [186, 7.2, 'plain'], [219, 8.4, 'earth'], [249, 5, 'dark'], [314, 28, 'bands'], [422, 22, 'ring'], [511, 14.6, 'plain'], [566, 13.6, 'plain']];
      const tips = [[150, 30, 5], [262, 26, 3.4], [404, 20, 3.6], [540, 34, 4.2], [238, 172, 3.6], [392, 182, 4.2], [560, 170, 3.4]] as const;
      stars(p, 620, 210, 90, 302, tips, (x, y) => Math.abs(y - 105) > 44 && Math.hypot(x - 70, y - 105) > 76, 15);
      p.fine('M140 105 L371 105 M473 105 L606 105', 'a-soft');
      p.at(70, 105, 1, () => sun(p, 34));
      for (const [x, r, kind] of row) p.at(x, 105, 1, () => planet(p, r, kind));
      break;
    }
    case 'galaxy': {
      // fewer stars towards the left and the right end, so the field has no edge there
      const fade = rng(31), out = outside(330, 104, 204, 88, -11);
      const tips = [[52, 34, 5], [150, 24, 3.4], [118, 150, 4.2], [262, 16, 3], [590, 62, 4.6], [548, 120, 4], [470, 186, 4.4]] as const;
      stars(p, 620, 210, 190, 266, tips, (x, y) => out(x, y) && fade() < Math.min(1, (x + 10) / 130, (630 - x) / 90), 11);
      p.at(330, 104, 1, () => wideGalaxy(p, 192));
      break;
    }
    default:
      milkyWay(p, 620, 206, 2700, 3, [[60, 34, 5.4], [204, 22, 3.6], [342, 164, 4.4], [456, 26, 3.4], [580, 122, 5], [470, 178, 3.4]], 176);
      p.ink('M34 205 L176 204.6');
      p.at(104, 204.6, 1.24, () => telescope(p));
  }
  return p.done('a-hour-w');
}

export type Band = 'top' | 'mid' | 'low';
/** The result, a journey: the look through the telescope, on the way from the Earth to the moon, a flag on the moon */
export const scoreScene = (band: Band): Pic => kept(`score ${band}`, () => drawScore(band));
function drawScore(band: Band): Pic {
  const p = pen(180, 120, 31, 0.6);
  if (band === 'low') {
    // (none on the tube, none between the legs)
    const free = (x: number, y: number): boolean => (y < 60 || x < 40 || x > 140) && !(x > 28 && x < 128 && Math.abs(y - 52 + (x - 74) * 0.726) < 23);
    stars(p, 180, 88, 52, 332, [[152, 20, 7], [30, 26, 3.6], [112, 12, 3]], free, 11);
    p.ink('M28 113 L128 112.6'); p.at(74, 113, 1.06, () => telescope(p));
  } else if (band === 'mid') {
    // from the Earth to the moon, two thirds of the way done
    const at = (t: number): readonly [number, number] => [(1 - t) ** 2 * 62 + 2 * t * (1 - t) * 78 + t * t * 130, (1 - t) ** 2 * 66 + 2 * t * (1 - t) * 8 + t * t * 26];
    stars(p, 180, 118, 46, 178, [[24, 22, 4.4], [112, 94, 3.6], [166, 78, 3]], (x, y) => outside(38, 86, 34, 34)(x, y) && outside(148, 28, 20, 20)(x, y) && outside(96, 34, 46, 26)(x, y), 11);
    p.at(38, 86, 1, () => earth(p, 28)); p.at(148, 28, 1, () => fullMoon(p, 14));
    for (let t = 0; t < 0.95; t += 0.09) if (t < 0.44 || t > 0.8) p.fine(`M${at(t).join(' ')} L${at(t + 0.05).join(' ')}`, 'a-soft');
    p.at(...at(0.62), 0.72, () => rocket(p), 74);
  } else {
    const free = (x: number, y: number): boolean => Math.hypot(x - 40, y - 34) > 26 && Math.hypot((x - 142) / 27, (y - 24) / 14) > 1 && !(x > 92 && x < 140 && y > 40);
    stars(p, 180, 74, 46, 69, [[14, 52, 3.4], [66, 12, 4], [166, 52, 4]], free, 10);
    p.at(40, 34, 1, () => earth(p, 19)); p.at(142, 24, 1, () => saturn(p, 9));
    const ground = `${arcD(90, 222, 138, 138, -128, -52)} L172 118 L8 118 Z`;
    p.face(ground); p.ink(arcD(90, 222, 138, 138, -129, -51));
    for (const [x, y, r] of [[52, 103, 8], [84, 112, 5], [124, 100, 6.4], [146, 112, 4], [28, 113, 4.4]] as const) crater(p, x, y, r, 0.36);
    p.at(100, 84.6, 1, () => flag(p));
  }
  return p.done();
}

type Empty = 'records' | 'wrong' | 'forbidden';
export const emptyScene = (kind: Empty): Pic => kept(`empty ${kind}`, () => (kind === 'forbidden' ? lockedBook() : drawEmpty(kind)));

/** A book with a clasp, drawn in the size it has on the page (in the place of a lock) */
function lockedBook(): Pic {
  const p = pen(46, 56, 41, 0.5);
  p.at(-18, -1.8, 0.4, () => {
    const cover = 'M50 12 L140 12 C146 12 150 16 150 22 L150 124 C150 130 146 134 140 134 L50 134 Z';
    p.face(cover); p.wash('M50 12 L66 12 L66 134 L50 134 Z', 0, 0); p.ink(cover); p.ink('M66 12 L66 134');
    p.body('M106 66 L152 66 L152 92 L106 92 Z');
    p.body('E106 79 17 17'); p.fill('E106 75 5 5', 'a-star'); p.fill('M103.6 77 L108.4 77 L110.4 89 L101.6 89 Z', 'a-star');
  });
  spark(p, 24.8, 13.4, 4.4);
  return p.done();
}

function drawEmpty(kind: Exclude<Empty, 'forbidden'>): Pic {
  const p = pen(200, kind === 'records' ? 112 : 144, 41, 0.6);
  switch (kind) {
    case 'wrong':
      p.cast(116, 134, 54, 4);
      p.at(100, 74, 1, () => {
        p.body('M-42 -52 L42 -52 C46 -52 48 -50 48 -46 L48 54 C48 58 46 60 42 60 L-42 60 Z', true);
        p.face('M-44 -56 L38 -56 L44 -50 L44 56 L-44 56 Z'); p.fine('M-40 58 L44 58 L46 -46', 'a-soft');
        const cover = 'M-48 -58 L36 -58 C40 -58 42 -56 42 -52 L42 50 C42 54 40 56 36 56 L-48 56 Z';
        p.face(cover); p.wash('M-48 -58 L-34 -58 L-34 56 L-48 56 Z', 0, 0); p.ink(cover); p.ink('M-48 -58 L-48 56 M-34 -58 L-34 56');
        for (let y = -48; y < 54; y += 12) p.fine(`M-52 ${y} L-42 ${y}`);
        p.at(4, -10, 1, () => saturn(p, 14));
        p.fine('M-14 30 L22 30 M-6 38 L14 38', 'a-soft');
      }, -7);
      spark(p, 166, 36, 5.6); spark(p, 178, 56, 3.4); spark(p, 26, 102, 4.2);
      break;
    default:
      // the world that rises out of a book
      stars(p, 200, 58, 40, 76, [[58, 8, 4.2], [164, 12, 3.6], [20, 44, 3]], outside(100, 36, 84, 28.4), 12);
      p.at(100, 36, 1, () => system(p, 8, [{ rx: 42, at: 24, r: 3.6, kind: 'earth' }, { rx: 66, at: 196, r: 5.4, kind: 'ring' }], 0.33, 12, [1.22, 1.36, 1.5]));
      p.cast(104, 106, 72, 3.4);
      p.at(100, 98, 1.3, () => openBook(p));
  }
  return p.done();
}

/** The waiting picture: an atom, its electrons on their way (the only loop) */
export function waitingScene(): Pic {
  const p = pen(180, 84, 61, 0.5), r = 36;
  p.at(90, 42, 1, () => { atomWays(p, r); nucleus(p, 3.8); });
  const pic = p.done('a-waiting');
  [90, 30, -30].forEach((turn, i) => pic.append(svg('g', { transform: `translate(90 42) rotate(${turn})` },
    svg('g', { class: `a-el-x a-el-${i}` }, svg('g', { class: `a-el-y a-el-${i}` }, svg('circle', { r: 3.9, class: 'a-el-halo' }), svg('circle', { r: 2.6, class: 'a-star' }))))));
  return pic;
}

/** The big tile of Home: a comet that flies up over it, in the tile's own colours */
export const heroScene = (): Pic => kept('hero', () => {
  const p = pen(200, 64, 63, 0.5);
  p.at(176, 17, 1, () => comet(p, 172, 7), 194);
  for (const [x, y, r] of [[60, 13, 7], [128, 57, 5.6], [191, 47, 5.6]] as const) spark(p, x, y, r);
  p.dots([[24, 20], [94, 7], [156, 50], [130, 9]], 1.6);
  const pic = p.done('dash-doodle a-hero-sky');
  // on a wide tile it stands at the right end of its room, beside the arrow
  pic.setAttribute('preserveAspectRatio', 'xMaxYMid meet');
  return pic;
});

/** The end of Home: a telescope on the line above the footer */
export const endScene = (): Pic => kept('end', () => {
  const p = pen(70, 50, 71, 0.6);
  p.at(24, 49.8, 0.42, () => telescope(p));
  spark(p, 58, 14, 4); p.dots([[48, 10], [66, 28]], 1.6, 'a-far'); p.dots([[54, 27]], 1.1, 'a-far');
  return p.done('a-end');
});
