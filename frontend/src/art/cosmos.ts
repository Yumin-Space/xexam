// The very large and the very small: sun, planets, stars, galaxy; atom, molecule, helix. Each is drawn round its own origin (its middle),
// in the size it has on a phone; a scene only places and scales them. `p.old`: the lines the small pictures under the questions keep (pen.ts).
import { rng } from '../domain/sketch.ts';
import type { Pen } from './pen.ts';
import { arcD, coastsD, landsD, onEllipse, smoothD, sparkD, type XY } from './shapes.ts';

const disc = (r: number): string => `E0 0 ${r} ${r}`;
/** The side turned away from the light (lower right): a crescent on the disc */
const duskD = (r: number): string => `${arcD(0, 0, r, r, -53.8, 136.6)} ${arcD(-0.34 * r, -0.3 * r, 1.06 * r, 1.06 * r, 111.4, -28.6, 'L')} Z`;

export const spark = (p: Pen, x: number, y: number, r: number): void => p.fill(sparkD(x, y, r), 'a-star');

type Free = (x: number, y: number) => boolean;
/** A star with four tips: where it stands and how large it is */
type Tip = readonly [number, number, number];
/** Nearer to each other than `d`? (Compared are the squares: a sky of stars asks this tens of thousands of times) */
const near = (a: number, b: number, x: number, y: number, d: number): boolean => (a - x) ** 2 + (b - y) ** 2 < d * d;
/** A point may stand where `free` says so, but not within `gap` px of a star with four tips */
const clearOf = (at: readonly Tip[], free: Free, gap = 2.4): Free => (x, y) => free(x, y) && !at.some(([a, b, r]) => near(a, b, x, y, r + gap));
/** Points of three sizes, far away: grey on white paper (ink.css), where black ones look like specks of dirt */
const far = (p: Pen, size: readonly (readonly XY[])[], widths: readonly number[]): void => size.forEach((at, i) => p.dots(at, widths[i]!, p.old ? '' : 'a-far'));

/** Stars over w x h: many small points, a few larger ones, and some with four tips: at the given places, or so many. `free`: where one may
 *  stand. `gap`: how far each stays from its neighbours (px), so no two read as a colon and no three as a row of dots */
export function stars(p: Pen, w: number, h: number, n: number, seed: number, sparks: number | readonly Tip[] = 0, free: Free = () => true, gap = 0): void {
  const rnd = rng(seed), size: XY[][] = [[], [], []], tips: Tip[] = typeof sparks === 'number' ? [] : [...sparks];
  for (let tries = 0; typeof sparks === 'number' && tips.length < sparks && tries < 90; tries++) {
    const x = w * (0.04 + rnd() * 0.92), y = h * (0.06 + rnd() * 0.88);
    if (free(x, y) && !tips.some(([a, b]) => near(a, b, x, y, 16))) tips.push([x, y, 2.8 + rnd() * 2.4]);
  }
  const ok = clearOf(tips, free, gap || 2.4);
  const alone = (x: number, y: number): boolean => !gap || !size.some((at) => at.some(([a, b]) => near(a, b, x, y, gap)));
  for (let i = 0; i < n; i++) {
    const x = rnd() * w, y = rnd() * h, k = rnd();
    if (ok(x, y) && alone(x, y)) size[k < 0.62 ? 0 : k < 0.92 ? 1 : 2]!.push([x, y]);
  }
  far(p, size, [1, 1.5, 2.1]);
  for (const [x, y, r] of tips) spark(p, x, y, r);
}

/** Where the rays of a sun begin, where the short and where the long ones end (times its radius) */
type Beam = readonly [number, number, number];
export function sun(p: Pen, r: number, rays = 16, beam: Beam = [1.26, 1.48, 1.76]): void {
  for (let i = 0; i < rays; i++) {
    const a = (360 / rays) * i - 90, from = onEllipse(0, 0, r * beam[0], r * beam[0], a), l = r * (i % 2 ? beam[1] : beam[2]), to = onEllipse(0, 0, l, l, a);
    p.fine(`M${from.join(' ')} L${to.join(' ')}`);
  }
  p.fill(disc(r), 'a-light'); p.ink(disc(r));
}

/** A ball with its dark side. The outline is drawn last, so it is as wide on the dark side as on the light one */
function ball(p: Pen, r: number): void {
  if (p.old) p.body(disc(r));
  else p.face(disc(r));
  p.wash(duskD(r), 0, 0);
  if (!p.old) p.ink(disc(r));
}

/** The full moon with its craters */
export function fullMoon(p: Pen, r: number): void {
  ball(p, r);
  for (const [x, y, k] of [[-0.34, -0.3, 0.2], [0.16, -0.5, 0.11], [0.3, 0.1, 0.17], [-0.2, 0.34, 0.13], [-0.58, 0.14, 0.09]] as const) p.fine(`E${x * r} ${y * r} ${k * r} ${k * r * 0.86}`, 'a-soft');
}

/** A crater on the ground of the moon, its far wall in the shade; `flat`: how low one looks at it */
export function crater(p: Pen, x: number, y: number, r: number, flat: number): void {
  p.wash(`${arcD(x, y, r, r * flat, 180, 360)} Q${x} ${y + r * flat * 0.55} ${x - r} ${y} Z`, 0, 0);
  p.fine(`E${x} ${y} ${r} ${r * flat}`);
}

/** The Earth from far away */
export function earth(p: Pen, r: number): void {
  if (p.old) {
    p.body(disc(r));
    for (const d of landsD(r)) { p.wash(d, 0, 0); p.fine(d, 'a-soft'); }
  } else {
    const { land, line } = coastsD(r);
    p.face(disc(r)); p.wash(land, 0, 0); p.fine(line, 'a-soft');
  }
  p.ink(disc(r));
}

/** A ringed planet, its ring tilted; a small one has a ring of two fine lines without grey, more would run together */
export function saturn(p: Pen, r: number, tilt = -17): void {
  const small = !p.old && r < 7.5;
  p.at(0, 0, 1, () => {
    const [X, Y, x, y] = [r * 2.18, r * 0.62, r * 1.44, r * 0.38];
    // (each half runs a little past the tips of the ring, so neither joint is seen)
    const over = p.old ? 0 : 6;
    const ring = (from: number): void => {
      const a = from - over, b = from + 180 + over, edge = arcD(0, 0, X, Y, a, b), band = `${edge} ${arcD(0, 0, x, y, b, a, 'L')} Z`;
      if (p.old || small) p.face(band);
      if (!small) p.wash(band, 0, 0);
      if (small) p.fine(edge);
      else p.ink(edge);
      p.fine(arcD(0, 0, x, y, a, b));
    };
    ring(180);
    ball(p, r);
    if (r > 9) p.fine(`${arcD(0, -r * 0.5, r * 0.84, r * 0.2, 166, 14)} ${arcD(0, -r * 0.18, r * 0.95, r * 0.24, 170, 10)}`, 'a-soft');
    ring(0);
    if (r > 12) p.fine(`${arcD(0, 0, r * 1.84, r * 0.51, 8, 172)}`, 'a-soft');
    if (p.old) p.fine(`M${X} 0 L${x} 0 M${-X} 0 L${-x} 0`, 'a-soft');
  }, tilt);
}

/** A planet with bands and its spot */
function jupiter(p: Pen, r: number): void {
  p.at(0, 0, 1, () => {
    p.face(disc(r));
    p.wash(`${arcD(0, 0, r, r, 200, 162)} ${arcD(0, 0, r, r, 18, -20, 'L')} Z`, 0, 0);
    for (const y of [-0.62, -0.36, 0.3, 0.6]) { const x = Math.sqrt(1 - y * y); p.fine(`M${-x * r} ${y * r} C${-x * r * 0.4} ${y * r + r * 0.07} ${x * r * 0.4} ${y * r + r * 0.07} ${x * r} ${y * r}`, r > 10 ? '' : 'a-soft'); }
    if (r > 7) { p.face(`E${r * 0.34} ${r * 0.1} ${r * 0.2} ${r * 0.11}`); p.fine(`E${r * 0.34} ${r * 0.1} ${r * 0.2} ${r * 0.11}`); }
    p.ink(disc(r));
  }, -8);
}

/** The Earth no larger than a pea: America at the left, Europe and Africa at the right (times its radius) */
const PEA = 'M-.86 -.5 C-.7 -.8 -.4 -.92 -.16 -.98 C-.02 -.72 -.3 -.62 -.44 -.4 C-.52 -.26 -.6 -.2 -.5 -.08 C-.3 -.12 .02 .08 -.04 .28 C-.1 .5 -.3 .6 -.36 .92 C-.62 .8 -.72 .3 -.72 .12 C-.72 -.06 -.96 -.1 -.98 -.18 Z'
  + ' M.34 -.94 C.22 -.72 .34 -.62 .3 -.46 C.16 -.32 .12 -.1 .3 .02 C.44 .1 .52 .08 .52 .24 C.52 .44 .56 .6 .68 .74 C.9 .5 1 .2 1 0 C1 -.4 .7 -.8 .34 -.94 Z';

export type PlanetKind = 'plain' | 'dark' | 'ring' | 'bands' | 'earth';
export function planet(p: Pen, r: number, kind: PlanetKind = 'plain'): void {
  // the way it goes on ends a little before it
  if (kind !== 'ring') p.face(disc(r + 2.2));
  else if (!p.old) { p.at(0, 0, 1, () => p.face(`E0 0 ${r * 2.18 + 2.4} ${r * 0.62 + 2.4}`), -17); p.face(disc(r + 2.4)); }
  if (kind === 'ring') saturn(p, r);
  else if (kind === 'bands') jupiter(p, r);
  else if (kind === 'dark') p.fill(disc(r), 'a-dark');
  else if (kind === 'plain') { if (r > 3) ball(p, r); else p.body(disc(r)); }
  else if (p.old) { p.body(disc(r)); for (const d of landsD(r)) p.fill(d, 'a-star'); }
  else {
    p.face(disc(r));
    if (r < 5) p.at(0, 0, r, () => p.fill(PEA, 'a-star'));
    else p.fill(coastsD(r, -40, 5, 0.6).land, 'a-star');
    p.fine(disc(r));
  }
}

interface Way {
  /** The half width of the ellipse it goes on */
  rx: number;
  /** Where it is (degrees) */
  at: number;
  r: number;
  kind?: PlanetKind;
}
/** The sun and planets on their ways, seen from a little above; `beam`: short enough that no ray touches the first way */
export function system(p: Pen, sunR: number, ways: readonly Way[], flat = 0.34, rays = 12, beam?: Beam): void {
  // (each line begins and ends behind its planet)
  for (const w of ways) { const from = p.old ? 0 : w.at; p.fine(arcD(0, 0, w.rx, w.rx * flat, from, from + 360), 'a-soft'); }
  if (p.old) p.face(disc(sunR * 1.42));
  sun(p, sunR, rays, beam);
  for (const w of ways) { const [x, y] = onEllipse(0, 0, w.rx, w.rx * flat, w.at); p.at(x, y, 1, () => planet(p, w.r, w.kind)); }
}

/** The sun and the eight planets in a row on one fine line, 230 long; the origin is the line's left end */
export function planetRow(p: Pen): void {
  p.fine('M46 0 L141 0 M179 0 L226 0', 'a-soft');
  p.at(20, 0, 1, () => sun(p, 13, 12));
  const row: ReadonlyArray<readonly [number, number, PlanetKind]> = [[57, 1.9, 'dark'], [68, 3.2, 'plain'], [82, 4.2, 'earth'], [95, 2.4, 'dark'], [118, 11, 'bands'], [160, 8, 'ring'], [194, 5.2, 'plain'], [213, 4.8, 'plain']];
  for (const [x, r, kind] of row) p.at(x, 0, 1, () => planet(p, r, kind));
}

/** A comet; its tail runs to the upper right */
export function comet(p: Pen, len: number, r = 4.4): void {
  for (const [a, l, side] of [[-41, 0.6, -5], [-35, 0.9, -2.4], [-29, 1, 0], [-23, 0.86, 2.4], [-17, 0.56, 5]] as const) {
    const f = onEllipse(0, 0, r + 2.4, r + 2.4, a + side), t = onEllipse(0, 0, len * l, len * l, a), m = onEllipse(0, 0, len * l * 0.5, len * l * 0.5, a + side * 1.2);
    p.fine(`M${f.join(' ')} Q${m.join(' ')} ${t.join(' ')}`, side ? 'a-soft' : '');
  }
  p.fill(disc(r), 'a-light'); p.ink(disc(r));
}

/** A spiral galaxy of fine points, seen aslant (the small one; owner: keep it as it is) */
export function galaxy(p: Pen, r: number, tilt = -22, flat = 0.44, seed = 5): void {
  const rnd = rng(seed), size: XY[][] = [[], [], []], T = (tilt * Math.PI) / 180;
  const put = (a: number, q: number, s: number): void => {
    const x = Math.cos(a) * q, y = Math.sin(a) * q * flat;
    size[s]!.push([x * Math.cos(T) - y * Math.sin(T), x * Math.sin(T) + y * Math.cos(T)]);
  };
  const n = Math.round(r * 4.4);
  for (let arm = 0; arm < 2; arm++) for (let i = 0; i < n; i++) {
    const t = i / n, a = arm * Math.PI + 0.5 + t * 4.7, q = r * (0.16 + 0.84 * t ** 0.9), blur = (rnd() + rnd() - 1) * (0.3 + 0.06 * t);
    put(a + blur * 1.6, q * (1 + blur * 0.7), t < 0.42 ? (rnd() < 0.5 ? 2 : 1) : rnd() < 0.3 ? 1 : 0);
  }
  // the faint light between the arms, and the bright middle
  for (let i = 0; i < n * 0.6; i++) put(rnd() * 6.283, r * Math.sqrt(rnd()) * 0.98, 0);
  for (let i = 0; i < n * 0.5; i++) put(rnd() * 6.283, r * 0.17 * Math.sqrt(rnd()), 2);
  p.dots(size[0]!, Math.max(0.8, r / 60)); p.dots(size[1]!, Math.max(1.1, r / 42)); p.dots(size[2]!, Math.max(1.5, r / 32));
}

/** The same for a wide picture: two arms like clouds, faint light between them, a bright middle */
export function wideGalaxy(p: Pen, r: number, tilt = -11, flat = 0.4, seed = 5): void {
  const rnd = rng(seed), size: XY[][] = [[], [], []], T = (tilt * Math.PI) / 180, bell = (): number => rnd() + rnd() + rnd() - 1.5;
  const put = (a: number, q: number, s: number): void => {
    const x = Math.cos(a) * q, y = Math.sin(a) * q * flat;
    size[s]!.push([x * Math.cos(T) - y * Math.sin(T), x * Math.sin(T) + y * Math.cos(T)]);
  };
  const n = Math.round(r * 5.8);
  for (let arm = 0; arm < 2; arm++) for (let i = 0; i < n; i++) {
    const t = rnd() ** 0.8, a = arm * Math.PI + 0.5 + t * 4.7, q = r * (0.16 + 0.84 * t ** 0.9), blur = bell() * (0.2 + 0.12 * t);
    put(a + blur * 1.3, q * (1 + bell() * 0.1), rnd() < 0.62 - t * 0.5 ? (rnd() < 0.4 ? 2 : 1) : rnd() < 0.24 ? 1 : 0);
  }
  for (let i = 0; i < n * 0.55; i++) put(rnd() * 6.283, r * Math.sqrt(rnd()) * 0.98, 0);
  for (let i = 0; i < n * 0.42; i++) put(rnd() * 6.283, r * 0.2 * Math.abs(bell()), rnd() < 0.5 ? 2 : 1);
  p.dots(size[0]!, 0.9); p.dots(size[1]!, 1.2); p.dots(size[2]!, 1.6);
}

/** The Milky Way: a band of fine points from the lower left to the upper right of w x h, closest in its middle; farther up a dark cleft parts
 *  it. `tips`: stars with four tips; `from`: it begins there, right of what stands in front of it */
export function milkyWay(p: Pen, w: number, h: number, n: number, seed: number, tips: readonly Tip[] = [], from = 0): void {
  const free = clearOf(tips, () => true), rnd = rng(seed), size: XY[][] = [[], [], []], len = Math.hypot(w, h), ux = w / len, uy = -h / len;
  for (let i = 0; i < n; i++) {
    const t = -0.04 + rnd() * 1.08, side = (rnd() + rnd() + rnd() - 1.5) * h * (rnd() < 0.55 ? 0.15 : 0.32);
    const cleft = Math.abs(side - h * (Math.sin(t * 7) * 0.03 - 0.02)) < h * 0.02 * Math.min(1, t * 4 - 1.44, 6.1 - t * 6) * (0.6 + 0.8 * rnd());
    const x = ux * len * t - uy * side, y = h + uy * len * t + ux * side;
    // thinner towards the edges, so it ends nowhere sharply
    const edge = Math.min((x - from) / (w * 0.14), (w - x) / (w * 0.14), y / (h * 0.1), (h - y) / (h * 0.3));
    if (cleft || edge < rnd() || !free(x, y)) continue;
    const k = rnd() * (1 - Math.abs(side) / (h * 0.6));
    size[k > 0.92 ? 2 : k > 0.62 ? 1 : 0]!.push([x, y]);
  }
  far(p, size, [0.9, 1.2, 1.7]);
  for (const [x, y, r] of tips) spark(p, x, y, r);
}

/** The Plough and the way it points to the Pole Star, 104 x 78; the origin is its upper left corner */
export function plough(p: Pen): void {
  const s: readonly XY[] = [[2, 58], [22, 48], [38, 52], [58, 58], [62, 76], [90, 74], [92, 54]];
  p.fine(`M${s.slice(0, 7).map((q) => q.join(' ')).join(' L')} L58 58`, 'a-soft');
  for (let i = 1; i < 7; i++) p.fine(`M${92 + i * 1.2} ${54 - i * 7} L${92.7 + i * 1.2} ${50.5 - i * 7}`, 'a-soft');
  for (const [x, y] of s) { p.face(`E${x} ${y} 3.8 3.8`); p.fill(`E${x} ${y} 1.9 1.9`, 'a-star'); }
  spark(p, 101, 4, 6);
}

/** The three ways of the electrons */
export const atomWays = (p: Pen, r: number): void => [90, 30, -30].forEach((turn) => p.at(0, 0, 1, () => p.fine(arcD(0, 0, r, r * 0.36, 0, 368)), turn));
/** An atom: the nucleus and three electrons on their ways */
export function atom(p: Pen, r: number, still: readonly [number, number, number] = [206, -24, 158]): void {
  atomWays(p, r);
  [90, 30, -30].forEach((turn, i) => p.at(0, 0, 1, () => {
    const [x, y] = onEllipse(0, 0, r, r * 0.36, still[i]!), e = Math.max(1.8, r * 0.066);
    p.face(`E${x} ${y} ${e + 2} ${e + 2}`); p.fill(`E${x} ${y} ${e} ${e}`, 'a-star');
  }, turn));
  nucleus(p, r * 0.115);
}
export function nucleus(p: Pen, r: number): void {
  p.face(`E0 0 ${r * 2.5} ${r * 2.5}`);
  for (const [x, y, dark] of [[-0.95, -0.75, 0], [0.95, -0.85, 1], [0, -1.35, 0], [-1.25, 0.6, 1], [1.2, 0.65, 0], [0, 1.2, 1], [0, 0, 0]] as const) {
    p.face(`E${x * r} ${y * r} ${r} ${r}`);
    if (dark) p.fill(`E${x * r} ${y * r} ${r} ${r}`, 'a-star');
    p.fine(`E${x * r} ${y * r} ${r} ${r}`);
  }
}

/** A molecule in balls and sticks: a ring of six with three arms, about 100 x 84 */
export function molecule(p: Pen): void {
  const R = 20, v = (k: number, q = R): XY => onEllipse(0, 0, q, q, k * 60 - 90);
  const stick = (a: XY, b: XY): void => p.ink(`M${a.join(' ')} L${b.join(' ')}`);
  const arms: ReadonlyArray<readonly [XY, XY]> = [[v(0), v(0, 41)], [v(2), v(2, 42)], [v(4), v(4, 42)], [v(2, 42), [v(2, 42)[0] + 17, v(2, 42)[1] - 11]]];
  for (const [a, b] of arms) stick(a, b);
  for (let k = 0; k < 6; k++) { stick(v(k), v(k + 1)); if (k % 2) p.fine(`M${v(k + 0.12, R - 5).join(' ')} L${v(k + 0.88, R - 5).join(' ')}`); }
  const ball = ([x, y]: XY, r: number, dark = false): void => { p.face(`E${x} ${y} ${r} ${r}`); if (dark) p.fill(`E${x} ${y} ${r} ${r}`, 'a-star'); else p.at(x, y, 1, () => p.wash(duskD(r), 0, 0)); p.ink(`E${x} ${y} ${r} ${r}`); };
  for (let k = 0; k < 6; k++) ball(v(k), 3.6, true);
  ball(v(0, 41), 6.4); ball(v(2, 42), 5); ball(v(4, 42), 6.4); ball([v(2, 42)[0] + 17, v(2, 42)[1] - 11], 4, true);
}

/** The double helix, lying, `len` long */
export function helix(p: Pen, len: number, amp = 13): void {
  const wave = 46, at = (x: number, s: number): XY => [x, s * Math.sin((x / wave) * Math.PI * 2) * amp];
  for (let x = 4; x < len; x += wave / 8) { const y = at(x, 1)[1]; if (Math.abs(y) > 3.4) p.fine(`M${x} ${y} L${x} ${-y}`, 'a-soft'); }
  for (const s of [1, -1]) {
    // where the two cross, one of them passes behind
    const cut: number[] = [];
    for (let k = 1; k * wave / 2 < len; k++) if ((k % 2 === 0) === (s === 1)) cut.push(k * wave / 2);
    const ends = [0, ...cut.flatMap((c) => [c - 2.2, c + 2.2]), len];
    for (let i = 0; i < ends.length; i += 2) {
      const pts: XY[] = [];
      for (let x = ends[i]!; x < ends[i + 1]!; x += 4) pts.push(at(x, s));
      pts.push(at(ends[i + 1]!, s));
      p.ink(smoothD(pts));
    }
  }
}
