// v3.9, the hand-written look: the small drawings, 44 x 44 (Home's tiles, beside page titles)
import type { TileKind } from './types.ts';
import { kept } from './kept.ts';
import { pen } from './pen.ts';

export const tileIcon = (kind: TileKind): SVGSVGElement => kept(`tile ${kind}`, () => drawTile(kind));

function drawTile(kind: TileKind): SVGSVGElement {
  const p = pen(44, 44, 51, 0.55);
  switch (kind) {
    case 'study':
      p.body('M7 8 L31 7.6 L31.6 40 L7.4 40 Z', true);
      p.body('M13 5 L25 5 L25.6 11 L12.6 11 Z');
      p.fine('M11.4 18.4 L13.2 20.4 L16.4 16 M11.4 26 L13.2 28 L16.4 23.6 M11.4 33.6 L13.2 35.6 L16.4 31.2 M20 18.6 L27 18.4 M20 26.2 L25 26 M20 33.8 L23 33.6');
      p.at(25.6, 38.6, 1, () => { p.body('M0 0 L2 -5.6 L2 -23 C2 -26 -4 -26 -4 -23 L-4 -5.6 Z'); }, 33);
      break;
    case 'records':
      p.body('M6 4 L30 4 L38 12 L38 40 L6 40 Z'); p.fine('M30 4 L30 12 L38 12');
      p.body('M11.6 27 L17 27 L17 35 L11.6 35 Z', true); p.body('M19.6 21.6 L25 21.6 L25 35 L19.6 35 Z', true); p.body('M27.6 16 L33 16 L33 35 L27.6 35 Z', true);
      break;
    case 'wrong':
      p.body('M9 4 L33 4 C36 4 37 5 37 8 L37 36 C37 39 36 40 33 40 L9 40 Z', true);
      p.ink('M9 4 L9 40'); p.fine('M14.6 4 L14.6 40');
      p.ink('M20.6 14 L30 23.4 M30 14 L20.6 23.4');
      p.fill('M27 34 L32 34 L32 45 L29.5 42.4 L27 45 Z', 'a-pick'); p.fine('M27 34 L27 45 L29.5 42.4 L32 45 L32 34 Z');
      break;
    case 'ai':
      p.body('M22 6 C33 6 40 12 40 20.6 C40 29 33 35 22 35 C20 35 18 34.8 16.4 34.4 L8.6 40 L9.8 31.2 C6 28.6 4 25 4 20.6 C4 12 11 6 22 6 Z', true);
      p.face('M22 11.6 C22.8 17.6 24.8 19.8 31 20.8 C24.8 21.8 22.8 24 22 30 C21.2 24 19.2 21.8 13 20.8 C19.2 19.8 21.2 17.6 22 11.6 Z');
      p.ink('M22 11.6 C22.8 17.6 24.8 19.8 31 20.8 C24.8 21.8 22.8 24 22 30 C21.2 24 19.2 21.8 13 20.8 C19.2 19.8 21.2 17.6 22 11.6 Z');
      break;
    case 'banks':
      // books on a shelf
      p.body('M6 8 L14 8 L14 38 L6 38 Z', true); p.fine('M6 14 L14 14 M6 32 L14 32');
      p.body('M14 4 L23 4 L23 38 L14 38 Z'); p.fine('M16.6 27 L20 27 M16.6 31 L20 31');
      p.at(25.4, 38, 1, () => { p.body('M0 0 L0 -31 L8 -31 L8 0 Z', true); p.fine('M0 -25 L8 -25 M0 -6 L8 -6'); }, -14);
      p.ink('M3 38.6 L41 38.4');
      break;
    case 'settings': {
      // a gear: eight teeth on a ring
      const at = (deg: number, r: number): string => { const a = (deg * Math.PI) / 180; return `${22 + Math.cos(a) * r} ${22 + Math.sin(a) * r}`; };
      let d = '';
      for (let i = 0; i < 8; i++) { const a = i * 45 - 90; d += `${i ? 'L' : 'M'}${at(a - 14, 13.6)} L${at(a - 9.5, 18.4)} L${at(a + 9.5, 18.4)} L${at(a + 14, 13.6)} `; }
      p.body(d + 'Z', true); p.body('E22 22 6 6');
      break;
    }
    default:
      // a card with one's picture, the slot for its ribbon at the top
      p.body('M9 6 L35 6 C37 6 38 7 38 9 L38 37 C38 39 37 40 35 40 L9 40 C7 40 6 39 6 37 L6 9 C6 7 7 6 9 6 Z', true);
      p.body('M17.6 10 L26.4 10 L26.4 12.6 L17.6 12.6 Z');
      p.body('E22 21 4.6 4.8'); p.body('M13.6 34.8 C14 26.4 30 26.4 30.4 34.8 Z');
  }
  return p.done('a-ico');
}
