// v3.9: the drawings of the hand-written look (html[data-ink], set by src/boot.js and components/hand-mode.ts). With the look switched off the
// pages have none. What there is to draw: types.ts; how it is drawn: pack.ts, a file of its own that is fetched while the data of the page are
// on their way, or when a finger comes to the key Aa.
import './ink.css';
import './signin.css';
import { handMode } from '../components/hand-mode.ts';
import { h } from '../utils/dom.ts';
import { inPlace } from '../utils/in-place.ts';
import { inTime } from '../utils/in-time.ts';
import type { ArtPack, EmptyKind } from './types.ts';

export { once } from './once.ts';

/** How long one try may take, and how long the first page waits for it */
const LOAD_MS = 8000, WAIT_MS = 1000;
let pack: ArtPack | null = null;
let coming: Promise<void> | null = null;
/** A page was drawn without them */
let missed = false;
let fetchPack = (): Promise<{ pack: ArtPack }> => new Promise(() => {});
let redraw = (): void => {};

/** main.ts says how the drawings are fetched (the import stands there, beside those of the other late parts: from here it would tear the main
 *  file apart) and what to do when they come after a page was drawn without them */
export function installArt(from: () => Promise<{ pack: ArtPack }>, late: () => void): void {
  fetchPack = from;
  redraw = late;
  if (handMode()) void loadArt();
}

/** Fetches the drawings once. It never fails: a page without them has its plain icons, and the next page that asks for them tries again */
export function loadArt(): Promise<void> {
  coming ??= inTime(fetchPack().then((m) => {
    if (pack) return;
    pack = m.pack;
    if (missed && handMode()) inPlace(redraw);
  }), LOAD_MS).catch(() => {
    if (!pack) coming = null;
  });
  return coming;
}

let firstWait: Promise<void> | null = null;
/** For the first page: the drawings, or the end of the short time it waits for them, once (later ones draw the page again) */
export const awaitArt = (): Promise<void> => (firstWait ??= inTime(loadArt(), WAIT_MS).catch(() => {}));

export function art(): ArtPack {
  if (!handMode()) return {};
  if (!pack) {
    missed = true;
    void loadArt();
  }
  return pack ?? {};
}

/** The picture of an empty state in its frame */
export function emptyArt(kind: EmptyKind): HTMLElement | null {
  const pic = art().empty?.(kind) ?? null;
  return pic ? h('div', { class: `empty-art empty-art-${kind}`, 'aria-hidden': 'true' }, pic) : null;
}
