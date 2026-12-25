// The hand-written look ("Aa", v2.6): the hand-written face (Xiaolai subset) and, since v3.9, the ink drawings instead of the normal UI font.
// The switch sits in the top bar of every page and in Settings › Text. v3.9 (owner): it belongs to the account like the theme and the
// language (Settings.handMode, on by default); this file only shows it (html[data-hand]) and says whether it is on. Before the sign-in the
// page shows the one of the last user on this browser (state/settings-cache.ts).
import { setHandDrawn } from '../domain/sketch.ts';
import { setPaper } from '../domain/theme-color.ts';
import { notePlace } from '../utils/in-place.ts';

let shown = true;

/** Whether the page is hand-written now */
export const handMode = (): boolean => shown;

const NS = 'http://www.w3.org/2000/svg';

/**
 * The "hand-drawn" filter for icons in blackboard mode: low-frequency noise bends every straight stroke a little, so the
 * line icons look drawn by hand (CSS adds an offset retrace with drop-shadow). One hidden <svg> per page, added on demand.
 */
function ensureWobbleFilter(): void {
  if (document.getElementById('xexam-hand-defs')) return;
  const svg = document.createElementNS(NS, 'svg');
  svg.id = 'xexam-hand-defs';
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  // (not as an attribute: the Content-Security-Policy refuses that, and the svg would take 24 px at the end of every page)
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  const el = (tag: string, attrs: Record<string, string>, ...kids: Element[]): Element => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.append(...kids);
    return e;
  };
  // the ragged edge of red ink (the correct / incorrect marks): fine noise moves the outline by about a pixel
  svg.append(el('filter', { id: 'xexam-crayon', x: '-15%', y: '-15%', width: '130%', height: '130%' },
    el('feTurbulence', { type: 'fractalNoise', baseFrequency: '1.4', numOctaves: '1', seed: '5', result: 'n' }),
    el('feDisplacementMap', { in: 'SourceGraphic', in2: 'n', scale: '1.1', xChannelSelector: 'R', yChannelSelector: 'G' })));
  svg.append(el('filter', { id: 'xexam-hand', x: '-20%', y: '-20%', width: '140%', height: '140%' },
    el('feTurbulence', { type: 'fractalNoise', baseFrequency: '0.06', numOctaves: '2', seed: '3', result: 'n' }),
    el('feDisplacementMap', { in: 'SourceGraphic', in2: 'n', scale: '1.6', xChannelSelector: 'R', yChannelSelector: 'G' })));
  document.body.append(svg);
}

/** Shows the mode on the page: html[data-hand] for the face, html[data-ink] for the drawings (art/), always both, like src/boot.js before the first
 *  paint. The caller draws the page again */
export function applyHandMode(on: boolean): void {
  shown = on;
  setHandDrawn(on);
  setPaper(on);
  if (typeof document === 'undefined') return;
  if (on && document.body) ensureWobbleFilter();
  const marks = document.documentElement.dataset;
  if ((marks.hand !== undefined) !== on) notePlace();
  if (on) {
    marks.hand = '1';
    marks.ink = '';
  } else {
    delete marks.hand;
    delete marks.ink;
  }
}
