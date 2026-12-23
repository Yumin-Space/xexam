// v3.7: the pictures of a question and its explanation: which ones to show, their address, and the arithmetic of the full-screen
// viewer. Pure functions, no DOM.
import type { Figure, Question, SheetPlan } from '../types/api.ts';
import { explainOf, type Lang } from './language.ts';

export type FigureSide = Figure['at'];

/**
 * The pictures of one side. All of them come from one language: the wanted one, else (explanation only) the language of the
 * explanation text really shown, else the first other one in the order the text of that side falls back.
 */
export function figuresOf(q: Question, side: FigureSide, want: Lang): Figure[] {
  const all = (q.figures ?? []).filter((f) => f.at === side);
  if (!all.length) return [];
  const order: Array<Lang | null> = side === 'stem'
    ? [want, 'en', 'zh', 'ja']
    : [want, explainOf(q, want).explanation.lang, 'zh', 'ja', 'en'];
  for (const l of order) {
    const own = all.filter((f) => f.lang === l);
    if (own.length) return own;
  }
  return [];
}

/** Codes of the import preview for pictures that are imported although they deserve a look; every other one = not imported */
const USED = new Set(['small', 'cropped', 'several']);
export const isUsed = (code: string): boolean => USED.has(code);

/**
 * How many notes about pictures the preview has: not imported, to look at, and not listed (a sheet lists at most 30, the
 * not-imported ones first; then the server says how many of those there are).
 */
export function noteTotals(sheets: ReadonlyArray<Pick<SheetPlan, 'figureNotes' | 'figureNotesMore' | 'figureNotesRefused'>>): { refused: number; look: number; more: number } {
  const sum = { refused: 0, look: 0, more: 0 };
  for (const s of sheets) {
    const notes = s.figureNotes ?? [];
    const more = s.figureNotesMore ?? 0;
    const refused = s.figureNotesRefused ?? notes.filter((n) => !isUsed(n.code)).length;
    sum.refused += refused;
    sum.look += notes.length + more - refused;
    sum.more += more;
  }
  return sum;
}

export const figureUrl = (bank: number, hash: string): string => `/api/figure?bank=${bank}&hash=${hash}`;

// ---- the viewer: the picture is `w` x `h` (its own size) in a stage of `sw` x `sh`; its place is (x, y, width) ----
export interface Size { w: number; h: number }
export interface Place { x: number; y: number; width: number }

/** The width at which the whole picture is visible (never more than its own size) */
export const containWidth = (p: Size, s: Size): number => Math.min(s.w, (s.h * p.w) / p.h, p.w);
/** The opening width: the whole picture, but at least as wide as the screen or 480 px (a portrait picture on a phone held sideways) */
export const openWidth = (p: Size, s: Size): number => Math.min(p.w, Math.max(containWidth(p, s), Math.min(s.w, 480)));
export const maxWidth = (p: Size, s: Size): number => Math.max(5 * containWidth(p, s), openWidth(p, s));

/** Keeps the picture in view: centred along an axis where it is smaller than the stage, else without a gap at the edges */
export function settle(p: Size, s: Size, at: Place): Place {
  const width = Math.max(containWidth(p, s), Math.min(maxWidth(p, s), at.width));
  const height = (width * p.h) / p.w;
  const axis = (v: number, size: number, room: number): number => (size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, v)));
  return { x: axis(at.x, width, s.w), y: axis(at.y, height, s.h), width };
}

/** The opening place: centred; a picture higher than the stage starts at its top */
export const opened = (p: Size, s: Size): Place => settle(p, s, { x: 0, y: 0, width: openWidth(p, s) });

/** Zooms to `width` while the point (px, py) of the stage stays over the same spot of the picture */
export function zoomAt(p: Size, s: Size, at: Place, width: number, px: number, py: number): Place {
  const to = Math.max(containWidth(p, s), Math.min(maxWidth(p, s), width));
  const k = to / at.width;
  return settle(p, s, { x: px - (px - at.x) * k, y: py - (py - at.y) * k, width: to });
}
