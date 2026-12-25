// What lies at hand: books, and the tools one measures with. Each is drawn round its own origin (the middle of the foot, y up is
// negative), in the size it has on a phone; a scene only places and scales them. `p.old`: the lines the small pictures under the questions
// keep (pen.ts).
import type { Pen } from './pen.ts';
import { arcD, coastsD, landsD } from './shapes.ts';

/** A closed book lying on its side, from its lower left corner: spine left, page block in front and at the right */
function book(p: Pen, w: number, h: number, wash: boolean): void {
  const dx = 11, dy = -7;
  const pages = `M6 2.8 L${w - 2} 2.8 L${w - 2} ${h - 2.8} L6 ${h - 2.8} Z`;
  p.face(`M4 0 L${4 + dx} ${dy} L${w + dx} ${dy} L${w + dx} ${h + dy} L${w} ${h} L4 ${h} C-3 ${h} -3 0 4 0 Z`);
  if (wash) { p.wash(`M4 0 L${4 + dx} ${dy} L${w + dx} ${dy} L${w} 0 Z`); p.wash(`M4 0 L9 0 L9 ${h} L4 ${h} C-3 ${h} -3 0 4 0 Z`, 0.6, 0.6); }
  p.face(pages);
  p.ink(`M${w} 0 L4 0 C-3 0 -3 ${h} 4 ${h} L${w} ${h}`);
  p.ink(`M4 0 L${4 + dx} ${dy} L${w + dx} ${dy} L${w} 0`);
  p.fine(`M${w - 1} 2.8 L6 2.8 C2.6 ${h * 0.35} 2.6 ${h * 0.65} 6 ${h - 2.8} L${w - 1} ${h - 2.8}`);
  p.ink(`M${w + dx} ${dy} L${w + dx} ${h + dy - 0.5} L${w} ${h} M${w} 0.5 L${w} 2.6 M${w} ${h} L${w} ${h - 2.6}`);
  p.fine(`M${w - 1.4} 3 L${w - 1.4} ${h - 3}`);
  p.shade(`M${w + 0.6} 2.6 L${w + dx} ${dy + 2} L${w + dx} ${h + dy - 1} L${w + 0.6} ${h - 2} Z`, 2.2, -72);
  for (let y = 5.4; y < h - 4; y += 2.6) p.fine(`M${9 + (y % 4) * 3} ${y} L${w - 5 - (y % 3) * 5} ${y}`, 'a-soft');
}

/** Books lying on each other, from the lowest one up: how far each is moved in, its length, its thickness */
export function pile(p: Pen, books: readonly (readonly [number, number, number])[]): void {
  let y = 0;
  books.forEach(([x, w, h], i) => { y -= h; p.at(x, y, 1, () => book(p, w, h, i % 2 === 0)); });
}

/** An open book lying flat, seen from above the near edge; the origin is the near end of the gutter */
export function openBook(p: Pen): void {
  p.body('M-45 -21 L-52 5 C-36 0 -12 1 0 9 C12 1 36 0 52 5 L45 -21 Z', true);
  const l = 'M0 -20 C-12 -28 -30 -28 -43 -23 L-49 1 C-34 -4 -10 -3 0 5 Z', r = 'M0 -20 C12 -28 30 -28 43 -23 L49 1 C34 -4 10 -3 0 5 Z';
  p.face(l); p.face(r);
  p.shade('M0 -20 C4 -22.6 6 -23.4 9 -24.4 L6 0 C4 .8 2 3 0 5 Z', 2.4, -38);
  p.ink(l); p.ink(r);
  p.fine('M-48.4 3 C-34 -2 -10 -1 0 7 C10 -1 34 -2 48.4 3', 'a-soft');
  for (let i = 0; i < 4; i++) {
    const y = -17.4 + i * 4.6, e = i * 1.1;
    p.fine(`M${-37 - e} ${y - 3} C-26 ${y - 5.6} -15 ${y - 4.6} -6 ${y + 0.4}`, 'a-soft');
    const end = (i === 3 ? 26 : 37) + e, at = (t: number): number => 16 + (end - 16) * t;
    p.fine(`M16 ${y - 4.4} C${at(0.38)} ${y - 5.4} ${at(0.67)} ${y - 4.6} ${end} ${y - 3}`, 'a-soft');
  }
}

/** A pencil lying down, its point at the origin, the body to the right */
export function pencil(p: Pen, len: number): void {
  p.face(`M0 0 L9 -3.4 L${len} -3.4 L${len} 3.4 L9 3.4 Z`);
  p.wash(`M9 -3.4 L${len - 9} -3.4 L${len - 9} 3.4 L9 3.4 Z`, 1, 1.4);
  p.ink(`M9 -3.4 L0 0 L9 3.4 L${len - 4} 3.4 C${len + 0.6} 3.4 ${len + 0.6} -3.4 ${len - 4} -3.4 L9 -3.4`);
  p.fine(`M9 -3.4 C11 -1.6 11 1.6 9 3.4 M${len - 9} -3.4 L${len - 9} 3.4 M${len - 12} -3.4 L${len - 12} 3.4 M10.4 -.6 L${len - 13} -.6`);
  p.fill('M0 0 L3.4 -1.3 L3.4 1.3 Z', 'a-dark');
}

/** A globe on its stand, the axis leaning to the right, 82 wide and 101 high; `fine`: with its bays, where it is drawn large */
export function globe(p: Pen, fine = false): void {
  const r = 34, R = r + 7, q = r + 3.4;
  p.body('M-19 -4 C-19 -9.6 19 -9.6 19 -4 C19 1.8 -19 1.8 -19 -4 Z', true);
  p.fine('M-18 -2.6 C-14 2.6 14 2.6 18 -2.6');
  p.body('M-4.4 -7 C-2.6 -12 -2.6 -16 -2.8 -21 L2.8 -21 C2.6 -16 2.6 -12 4.4 -7 C2.6 -5.6 -2.6 -5.6 -4.4 -7 Z');
  p.at(0, -(R + 19), 1, () => {
    p.body(`${arcD(0, 0, R, R, -90, 90)} ${arcD(0, 0, q, q, 90, -90, 'L')} Z`, true);
    for (const s of [-1, 1]) p.body(`M-2.4 ${s * (r - 0.6)} L-2.4 ${s * (R + 4)} L2.4 ${s * (R + 4)} L2.4 ${s * (r - 0.6)} Z`);
    p.face(`E0 0 ${r} ${r}`);
    // the net of degrees, the land over it
    p.fine(`${arcD(0, 0, r * 0.52, r, 0, 360)} M0 ${-r} L0 ${r} ${arcD(0, -r * 0.5, r * 0.866, r * 0.13, 174, 6)} ${arcD(0, 0, r, r * 0.16, 176, 4)} ${arcD(0, r * 0.5, r * 0.866, r * 0.13, 174, 6)}`, 'a-soft');
    if (p.old) for (const d of landsD(r, -30, 12)) { p.face(d); p.wash(d, 0, 0); p.fine(d); }
    else {
      const { land, line } = coastsD(r, -30, 12, fine ? 2 : 2.4, fine);
      p.wash(land, 0, 0); p.fine(line);
    }
    p.shade(`${arcD(0, 0, r, r, -62, 108)} ${arcD(-0.3 * r, -0.12 * r, 1.03 * r, 1.03 * r, 84, -44, 'L')} Z`, 2.7, -30);
    p.ink(`E0 0 ${r} ${r}`);
  }, 23.4);
}

/** A pair of compasses standing on its needle, 100 high; the needle at the left (-21, 0), the lead at the right (25, -1) */
export function compasses(p: Pen): void {
  p.body('M-2.2 -100 L2.2 -100 L2.8 -88 L-2.8 -88 Z'); p.fine('M-2.4 -97 L2.4 -97 M-2.5 -94 L2.5 -94');
  p.body('M-5.4 -80 L.4 -78.4 L-13.6 -27 L-18 -28.2 Z', true); p.ink('M-15.8 -27.6 L-21 0'); p.fine('M-17.4 -20 L-13.6 -19');
  p.body('M-.4 -78.4 L5.4 -80 L18.6 -34 L14.2 -32.8 Z', true);
  p.body('M13.6 -35 L19.2 -36.6 L24.4 -15 L19.8 -13.8 Z'); p.fine('M20.6 -26 L25 -27.2'); p.face('M20.4 -14 L23.8 -14.8 L25.4 -1 Z'); p.fine('M20.4 -14 L25.4 -1 L23.8 -14.8');
  p.fill('M23.6 -6 L25 -6.2 L25.4 -1 Z', 'a-dark');
  p.body('E0 -83 7.4 7.4'); p.fine('E0 -83 2.2 2.2');
}

/** A ruler lying flat, its zero at the origin, `len` long, 13 high; the marks on its upper edge */
export function ruler(p: Pen, len: number): void {
  const d = `M0 0 L0 -13 L${len} -13 L${len} 0 Z`;
  p.face(d); p.wash(`M0 0 L0 -4 L${len} -4 L${len} 0 Z`, 0, 0); p.ink(d);
  let m = '';
  for (let x = 5, i = 1; x < len - 2; x += 5, i++) m += `M${x} -13 L${x} ${i % 5 ? -9.8 : -7} `;
  p.fine(m.trim());
}

/** A set square, its right angle at the origin, `w` to the right and `h` up; one looks through it */
export function setSquare(p: Pen, w: number, h: number): void {
  const d = `M0 0 L0 ${-h} L${w} 0 Z`, k = 0.22, hole = `M${w * k * 0.62} ${-h * k * 0.52} L${w * k * 0.62} ${-h * 0.62} L${w * 0.6} ${-h * k * 0.52} Z`;
  p.fill(d, 'a-glass'); p.ink(d); p.fine(hole);
  let m = '';
  for (let x = 5, i = 1; x < w * 0.86; x += 5, i++) m += `M${x} 0 L${x} ${i % 5 ? -2.6 : -4.6} `;
  p.fine(m.trim());
}

/** A telescope on its tripod, looking up to the right; the origin is under its middle, 99 high */
export function telescope(p: Pen): void {
  if (p.old) {
    p.ink('M-1 -47 L-23 0'); p.ink('M1 -47 L25 0'); p.ink('M0 -47 L3 -2'); p.fine('M-11 -24 L13 -24');
    p.body('M-5 -53 L5 -53 L4 -45 L-4 -45 Z', true);
  } else {
    p.ink('M-2 -42 L-23 0'); p.ink('M2 -42 L25 0'); p.ink('M0 -42 L3 -1.4'); p.fine('M-11.5 -23 L12.4 -23');
    p.body('M-4.6 -53 L4.6 -53 L3.8 -40.6 L-3.8 -40.6 Z');
  }
  p.at(0, -58, 1, () => {
    p.body('M-41 -4.2 L-29 -4.6 L-29 4.6 L-41 4.2 C-42.6 2 -42.6 -2 -41 -4.2 Z', true);
    p.body('M-29 -6.6 L-5 -7.4 L-5 7.4 L-29 6.6 Z'); p.fine('M-25 -6.8 L-25 6.8');
    p.body('M-5 -9.4 L40 -11.4 L40 11.4 L-5 9.4 Z', true); p.shade('M-4 2 L39 3 L39 10.8 L-4 8.8 Z', 2.6, 40); p.fine('M0 -9.6 L0 9.6');
    p.body('M40 -13.4 L51 -14 C54 -8 54 8 51 14 L40 13.4 Z');
  }, -36);
}

/** A rocket on its way, its nose up; the origin is its middle, about 40 high with its fire */
export function rocket(p: Pen): void {
  p.body('M-5.6 -1 L-11.4 6 L-10.6 15 L-5.4 8.6 Z', true); p.body('M5.6 -1 L11.4 6 L10.6 15 L5.4 8.6 Z', true);
  p.body('M0 -18 C7.4 -11 7.8 2 5 11 L-5 11 C-7.8 2 -7.4 -11 0 -18 Z');
  p.fine('M-5.2 -9.6 C-2 -8 2 -8 5.2 -9.6'); p.body('E0 -2.4 2.8 2.8', true);
  p.fine('M-2.8 14 L-3.6 19 M0 14 L0 22.6 M2.8 14 L3.6 19');
}

/** An hourglass, 58 high */
export function hourglass(p: Pen): void {
  p.ink('M-13.4 -52 L-13.4 -5'); p.ink('M13.4 -52 L13.4 -5');
  const glass = 'M-10 -52 C-11 -38 -3 -34 -1.5 -28.6 C-3 -23 -11 -19 -10 -5 L10 -5 C11 -19 3 -23 1.5 -28.6 C3 -34 11 -38 10 -52 Z';
  p.face(glass); p.fine(glass);
  p.fill('M-8.2 -43 Q0 -40 8.2 -43 C6.6 -36.6 1.8 -34 0 -29 C-1.8 -34 -6.6 -36.6 -8.2 -43 Z', 'a-wash'); p.fill('M-9.4 -5.4 C-7 -12 -3 -14 0 -17 C3 -14 7 -12 9.4 -5.4 Z', 'a-wash');
  p.fine('M-8.2 -43 Q0 -40 8.2 -43 M-9.4 -7 C-6 -12.6 -3 -14 0 -17 C3 -14 6 -12.6 9.4 -7 M0 -29 L0 -18');
  p.body('M-17 -57.6 L17 -57.6 L17 -52 L-17 -52 Z', true); p.body('M-17 -5.4 L17 -5.4 L17 0 L-17 0 Z', true);
}

/** The points of a five-pointed star */
export const star5 = (cx: number, cy: number, r: number, turn = 0): string => 'M' + Array.from({ length: 10 }, (_, i) => {
  const a = ((i * 36 - 90 + turn) * Math.PI) / 180, q = i % 2 ? r * 0.46 : r;
  return `${(cx + Math.cos(a) * q).toFixed(2)} ${(cy + Math.sin(a) * q).toFixed(2)}`;
}).join(' L') + ' Z';

/** A flag with a tick on its pole, 38 high */
export function flag(p: Pen): void {
  p.ink('M0 0 L0 -38');
  const f = 'M0 -38 C9.5 -41 17.1 -34 28.5 -37.4 L27.4 -19 C17.1 -16 9.5 -23.6 0 -19 Z';
  p.fill(f, 'a-pick'); p.ink(f);
  p.face('M8.4 -28.6 L10.6 -30.8 L13.2 -28 L19.4 -34.2 L21.6 -32 L13.2 -23.4 Z');
}
