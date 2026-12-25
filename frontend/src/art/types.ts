// v3.9: what the hand-written look can draw. Every function is optional: what it leaves out stays as in the system look.
import type { RecordSummary } from '../types/api.ts';

export type TileKind = 'study' | 'records' | 'wrong' | 'ai' | 'banks' | 'settings' | 'profile';
export type EmptyKind = 'records' | 'wrong' | 'banks' | 'history' | 'missed' | 'forbidden' | 'allright' | 'chats' | 'memory';

export interface ScoreInfo {
  /** The same for one result (for once()) */
  key: string;
  pct: number;
  /** Answered right, answered wrong */
  good: number;
  wrong: number;
  /** The accessible name of the score */
  label: string;
}

/** Where a drawing of the sign-in pages stands: behind everything, on the card's upper edge and under the language row (phones, tablets),
 *  or beside the card */
export type SigninPlace = 'sky' | 'shelf' | 'left' | 'right' | 'foot';

export interface ArtPack {
  /** The drawings round the card of the sign-in pages, one call per place; they never move the card */
  signin?(place: SigninPlace): Element | null;
  /** Home: the study days, in the place and at the size of the system look's graph (components/contrib-graph.ts): the outer element
   *  has the class `days-box`, which gives both the same fixed height (styles/contrib.css). null records: not read yet; the box
   *  stands all the same, so nothing under it moves when they come */
  days?(records: readonly RecordSummary[] | null): HTMLElement | null;
  /** Home: the picture of a tile (`study` = the big one's icon at the left) */
  tileIcon?(kind: TileKind): Element | null;
  /** Home: the decoration of the big tile */
  heroArt?(): Element | null;
  /** Result page and record detail: takes the place of the big number (`.big`) */
  score?(x: ScoreInfo): HTMLElement | null;
  /** Practice: takes the place of the "Correct" / "Wrong" pill; `fresh`: the answer was checked just now */
  verdict?(ok: boolean, text: string, fresh: boolean): HTMLElement | null;
  /** The picture of an empty state (stands before its title) */
  empty?(kind: EmptyKind): Element | null;
  /** A small picture in a page's head, right of the title (`name`: the route's name) */
  head?(name: string): Element | null;
  /** Practice and exam: a small picture on the lower edge of the page (`n`: the number of the question, from 0) */
  still?(n: number): Element | null;
  /** The end of Home, above the footer */
  end?(): Element | null;
  /** The waiting page */
  waiting?(): Element | null;
}
