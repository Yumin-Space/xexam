// Path data for the pen (pen.ts): arcs, smooth lines, points of light, and the continents on a sphere. Pure: no DOM.
export type XY = readonly [number, number];

const RAD = Math.PI / 180;
const n2 = (v: number): string => String(Math.round(v * 100) / 100);
const P = ([x, y]: XY): string => `${n2(x)} ${n2(y)}`;

/** A point of an ellipse; degrees, clockwise from three o'clock */
export const onEllipse = (cx: number, cy: number, rx: number, ry: number, deg: number): XY =>
  [Math.round((cx + Math.cos(deg * RAD) * rx) * 100) / 100, Math.round((cy + Math.sin(deg * RAD) * ry) * 100) / 100];

/** A part of an ellipse; `join`: 'M' a line of its own, 'L' goes on from where the path is */
export function arcD(cx: number, cy: number, rx: number, ry: number, from: number, to: number, join: 'M' | 'L' = 'M'): string {
  const n = Math.max(1, Math.ceil(Math.abs(to - from) / 50)), s = (to - from) / n, k = (4 / 3) * Math.tan((s * RAD) / 4);
  let d = join + P(onEllipse(cx, cy, rx, ry, from));
  for (let i = 0; i < n; i++) {
    const a = (from + s * i) * RAD, b = a + s * RAD;
    d += ` C${P([cx + (Math.cos(a) - Math.sin(a) * k) * rx, cy + (Math.sin(a) + Math.cos(a) * k) * ry])}`
      + ` ${P([cx + (Math.cos(b) + Math.sin(b) * k) * rx, cy + (Math.sin(b) - Math.cos(b) * k) * ry])}`
      + ` ${P([cx + Math.cos(b) * rx, cy + Math.sin(b) * ry])}`;
  }
  return d;
}

/** Is a point outside of an ellipse round (cx, cy), turned by `turn` degrees? */
export const outside = (cx: number, cy: number, rx: number, ry: number, turn = 0) => (x: number, y: number): boolean => {
  const c = Math.cos(turn * RAD), s = Math.sin(turn * RAD), a = x - cx, b = y - cy;
  return Math.hypot((a * c + b * s) / rx, (b * c - a * s) / ry) > 1;
};

/** An ellipse round (0, 0) in dashes: `on` and `off` in degrees */
export function dashD(rx: number, ry: number, on: number, off: number): string {
  let d = '';
  for (let a = 0; a < 360 - off; a += on + off) d += arcD(0, 0, rx, ry, a, a + on) + ' ';
  return d.trim();
}

/** A smooth line through points; `join` as in arcD */
export function smoothD(pts: readonly XY[], close = false, join: 'M' | 'L' = 'M'): string {
  const n = pts.length, at = (i: number): XY => (close ? pts[(i + n) % n]! : pts[Math.max(0, Math.min(n - 1, i))]!);
  let d = join + P(at(0));
  for (let i = 0; i < (close ? n : n - 1); i++) {
    const [a, b, c, e] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += ` C${P([b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6])} ${P([c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6])} ${P(c)}`;
  }
  return close ? d + ' Z' : d;
}

/** A point of light with four fine tips */
export const sparkD = (x: number, y: number, r: number): string => {
  const q = r * 0.13;
  return `M${P([x, y - r])} Q${P([x + q, y - q])} ${P([x + r, y])} Q${P([x + q, y + q])} ${P([x, y + r])} Q${P([x - q, y + q])} ${P([x - r, y])} Q${P([x - q, y - q])} ${P([x, y - r])} Z`;
};

/** The coasts, simplified: longitude, latitude, ... */
const LANDS: readonly (readonly number[])[] = [
  // Africa
  [-17, 15, -16, 21, -10, 30, -6, 35.5, 3, 37, 10, 37, 11, 33.5, 20, 31, 25, 32, 32, 31, 34, 27, 37, 21, 39, 15, 43, 11.5, 51, 12, 48, 5, 42, -1, 39, -6, 40.5, -15, 35, -20, 35, -24, 32.5, -28, 27, -33.8, 18.5, -34.3, 15, -27, 12, -18, 13.5, -11, 12, -5, 9, -1, 9.5, 4, 5, 5.5, -2, 5, -8, 4.5, -13, 9],
  // Europe and the west of Asia
  [-9, 37, -9, 43, -2, 43.5, -1.5, 46.5, -4.7, 48.3, 1.5, 50.5, 8, 54, 9.5, 57, 11, 54.5, 20, 54.5, 23, 59, 30, 60, 40, 65, 55, 68.5, 75, 72, 95, 76, 95, 50, 75, 30, 66, 25, 57, 26, 50, 30, 56, 25, 59, 22, 52, 16, 44, 12.5, 39, 21, 35, 28, 36, 36.5, 27, 37, 23, 37, 19.5, 41, 13.5, 45.5, 18.5, 40, 16, 38, 10.5, 44, 3, 43, 0, 39.5, -2, 36.8, -5.5, 36],
  // Scandinavia, Great Britain
  [5.5, 59, 5, 62, 13, 66, 19, 70, 28, 71, 31, 69, 25, 65.5, 18, 61, 18.5, 59.5, 16, 56.5, 13, 55.5, 11, 59, 8, 58],
  [-5, 50, 1, 51.5, -1.5, 55, -3, 58.5, -5.5, 57, -3.5, 54],
  // North America, Greenland, South America
  [-168, 66, -156, 71, -128, 70, -115, 68, -95, 68, -82, 67, -94, 60, -83, 55, -79, 52, -77, 58, -78, 62, -65, 59, -56, 52, -66, 50, -64, 46, -70, 43.5, -74, 40, -76, 35, -81, 31, -80, 25.5, -84, 30, -90, 29.5, -97, 27, -97, 21, -92, 18.5, -87, 21.5, -88, 16, -83, 10, -78, 8.5, -85, 11, -92, 14.5, -105, 20, -113, 31, -117, 33, -124, 40, -124, 48, -133, 55, -145, 60, -160, 56, -165, 60],
  [-73, 78, -55, 82, -30, 83, -20, 75, -25, 70, -42, 60, -50, 62, -54, 70],
  [-78, 8, -72, 12, -62, 10.5, -52, 5, -50, 0, -35, -6, -39, -15, -41, -22, -48, -26, -54, -34, -58, -38.5, -65, -42, -66, -48, -69, -53, -74, -51, -73, -40, -71, -30, -70, -18, -76, -14, -81, -5, -80, 1],
];

/** The same with a calmer Europe, Scandinavia joined to it: the small bays and islands of the north lay over each other as a tangle of lines */
const FINE: readonly (readonly number[])[] = [
  LANDS[0]!,
  [-9, 37, -9.5, 43, -2, 43.5, -1.5, 47, -4, 48.5, 2, 51, 8, 54, 6, 58.5, 5.5, 62, 13, 66, 19, 70, 29, 71, 42, 67, 55, 68.5, 75, 72, 95, 76, 95, 50, 75, 30, 60, 26, 48, 29, 36, 36.5, 27, 37, 23, 38.5, 17, 40.5, 12.5, 43.5, 4, 43, 0, 39.5, -2, 36.8, -5.5, 36],
  ...LANDS.slice(4),
];
/** The great forms only, for a globe no larger than a coin */
const FORMS: readonly (readonly number[])[] = [
  // Africa
  [-17, 15, -10, 29, 2, 34.5, 14, 32, 25, 30, 34, 27, 44, 11, 51, 11, 40, -5, 35, -22, 26, -34, 18, -34, 12, -17, 9, 3, -8, 5],
  // Europe and Asia
  [-9, 38, -8, 43.5, -1, 47, 8, 55, 6, 61, 18, 69, 32, 69, 50, 68, 75, 72, 95, 74, 95, 50, 70, 30, 48, 28, 36, 36.5, 26, 38.5, 14, 41, 4, 42, -3, 37],
  // North America, Greenland, South America
  [-165, 62, -156, 71, -125, 70, -95, 69, -84, 66, -93, 59, -80, 52, -78, 60, -64, 59, -56, 51, -66, 45, -75, 37, -81, 27, -86, 30, -93, 28.5, -93, 20, -88, 20, -80, 9, -86, 9, -105, 20, -115, 30, -125, 42, -135, 58],
  [-70, 78, -45, 83, -22, 78, -25, 70, -43, 60, -53, 68],
  [-78, 8, -62, 10, -50, 0, -35, -7, -40, -21, -54, -34, -66, -46, -70, -54, -74, -48, -71, -22, -81, -5],
];

/**
 * The lands of a globe of radius r round (0, 0), looked at over (lon, lat), cut off at its edge. `land`: their surface, closed along the edge;
 * `line`: only the coast one sees, which ends at the edge. What lies nearer than `rim` to the edge counts as behind it: a coast right beside
 * the edge would only make its line thick
 */
export function coastsD(r: number, lon = -28, lat = 16, rim = 2, fine = r > 24): { land: string; line: string } {
  const s0 = Math.sin(lat * RAD), c0 = Math.cos(lat * RAD), near = Math.sqrt(1 - (1 - rim / r) ** 2);
  const land: string[] = [], line: string[] = [], deg = ([x, y]: XY): number => Math.atan2(y, x) / RAD;
  for (const l of fine ? FINE : FORMS) {
    const n = l.length / 2, at: XY[] = [], z: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = (l[2 * i]! - lon) * RAD, b = l[2 * i + 1]! * RAD;
      at.push([Math.cos(b) * Math.sin(a) * r, (s0 * Math.cos(b) * Math.cos(a) - c0 * Math.sin(b)) * r]);
      z.push(s0 * Math.sin(b) + c0 * Math.cos(b) * Math.cos(a));
    }
    const front = (i: number): boolean => z[i % n]! >= near;
    const start = at.findIndex((_, i) => front(i) && !front(i + n - 1));
    if (start < 0) {
      if (front(0)) for (const to of [land, line]) to.push(smoothD(at, true));
      continue;
    }
    /** The point of the edge between `i` in front and its neighbour `k` behind */
    const edge = (i: number, k: number): XY => {
      const [a, b, t] = [at[i % n]!, at[k % n]!, (z[i % n]! - near) / (z[i % n]! - z[k % n]!)];
      const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t, q = r / Math.hypot(x, y);
      return [x * q, y * q];
    };
    let d = '';
    for (let i = start; i < start + n;) {
      const seen: XY[] = [edge(i, i + n - 1)];
      for (; front(i) && i < start + n; i++) seen.push(at[i % n]!);
      seen.push(edge(i - 1, i));
      line.push(smoothD(seen));
      // behind: along the edge, the way the land goes there
      const from = deg(seen[seen.length - 1]!);
      let to = from;
      const go = (q: XY): void => { to += ((((deg(q) - to) % 360) + 540) % 360) - 180; };
      for (; !front(i); i++) go(at[i % n]!);
      go(edge(i, i - 1));
      d += `${smoothD(seen, false, d ? 'L' : 'M')} ${arcD(0, 0, r, r, from, to, 'L')} `;
    }
    land.push(d + 'Z');
  }
  return { land: land.join(' '), line: line.join(' ') };
}

/** The coasts of the small pictures under the questions, which stay as they are (Pen.old): one closed path each, points behind the edge are moved
 *  onto it. Looked at over (lon, lat), round (0, 0) */
export function landsD(r: number, lon = -28, lat = 16): string[] {
  const s0 = Math.sin(lat * RAD), c0 = Math.cos(lat * RAD);
  return LANDS.flatMap((l) => {
    let seen = 0;
    const pts: XY[] = [];
    for (let i = 0; i < l.length; i += 2) {
      const a = (l[i]! - lon) * RAD, b = l[i + 1]! * RAD;
      const x = Math.cos(b) * Math.sin(a), y = c0 * Math.sin(b) - s0 * Math.cos(b) * Math.cos(a), z = s0 * Math.sin(b) + c0 * Math.cos(b) * Math.cos(a);
      // (a point behind the edge is moved onto the edge)
      const k = z >= 0 ? 1 : 1 / (Math.hypot(x, y) || 1);
      if (z >= 0) seen++;
      pts.push([x * k * r, -y * k * r]);
    }
    return seen > 3 ? [smoothD(pts, true)] : [];
  });
}
