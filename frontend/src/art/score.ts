// v3.9, the hand-written look: the result: a ring drawn by hand in the place of the big number (two strokes; its arc is the score), and a small scene
// where the card has free room.
import { strokes, svg } from '../utils/svg.ts';
import { rng, sketchCurve, type Pt } from '../domain/sketch.ts';
import { h } from '../utils/dom.ts';
import { once } from './once.ts';
import type { ScoreInfo } from './types.ts';
import { fromMiddle, placeFree } from './room.ts';
import { scoreScene, type Band } from './scenes.ts';

const S = 132, C = S / 2, R = 55;

function curve(from: number, sweep: number, r: number, seed: number, jitter: number): [string, string] {
  const n = Math.max(2, Math.ceil(Math.abs(sweep) / 0.42));
  const pts: Pt[] = Array.from({ length: n + 1 }, (_, i) => {
    const a = from + (sweep * i) / n;
    return { x: C + Math.cos(a) * r, y: C + Math.sin(a) * (r - 0.6) };
  });
  return sketchCurve(pts, rng(seed), { w: S, h: S }, { jitter });
}

// everything answered so far is right: on the way up, whatever is still open
const bandOf = ({ pct, good, wrong }: ScoreInfo): Band => (pct >= 90 ? 'top' : pct >= 70 || (good && !wrong) ? 'mid' : 'low');

export function score(x: ScoreInfo): HTMLElement {
  const share = Math.max(0, Math.min(100, x.pct)) / 100;
  const top = -Math.PI / 2;
  // the full circle runs a little past its start, like every circle of this pen
  const arcs = share > 0 ? strokes(curve(top, Math.PI * 2 * share + (share === 1 ? 0.12 : 0), R, 83, 0.45), 'a-arc') : [];
  arcs.forEach((a) => a.setAttribute('pathLength', '1'));
  const ring = svg('svg', { class: 'a-ring', viewBox: `0 0 ${S} ${S}`, 'aria-hidden': 'true', focusable: 'false' },
    svg('circle', { class: 'a-ring-wash', cx: C + 2.4, cy: C + 2, r: R - 7 }),
    svg('path', { class: 'a-track', d: curve(top + 0.3, Math.PI * 2 + 0.1, R, 81, 0.45)[0] }), ...arcs);
  const digits = (): Array<string | HTMLElement> => [String(x.pct), h('small', null, '%')];
  const scene = h('span', { class: 'a-score-art' }, scoreScene(bandOf(x)));
  // the small picture ends where the words and the keys of the card end, at the height where they leave room for it
  placeFree(scene, '.score', (w, hh, _box, card) => {
    const el = scene.closest('.score')!, end = card.right - el.clientLeft - parseFloat(getComputedStyle(el).paddingRight);
    return fromMiddle(card.top + 10, card.bottom - 10, hh).map((y) => [end - w, y] as const);
  });
  // the plain number stays as the measure of the block (not seen), so the card is the same with Aa on and off
  return h('div', { class: `big num a-score ${once('score:' + x.key) ? 'a-go' : ''}`, role: 'img', 'aria-label': x.label },
    h('span', { class: 'a-keep', 'aria-hidden': 'true' }, ...digits()),
    h('span', { class: 'a-ring-box', 'aria-hidden': 'true' }, ring, h('span', { class: 'a-num' + (x.pct === 100 ? ' a-100' : '') }, ...digits())),
    scene);
}
