// v2.6 Home leaderboard as a hand-drawn chart (owner); v3.2: up to the top 5, x by rank (place 1 at the far right, the last
// shown place at the far left, evenly spaced), the height linear in the correct answers between the last and the first, and a
// smooth chalk line drawn through every dot. A viewer ranked outside the board gets a line under it instead of a dot. Layout
// (places, labels, one tap target per point) is in domain/rank-layout.ts. A tap / click / hover / visible focus shows the
// full line under the board. Same board, strokes and font as the most-missed board (components/chalk-board.ts).
import type { RankEntry, RankMe } from '../api/dashboard.ts';
import { BOARD_H_PHONE, BOARD_H_WIDE, BOARD_WIDE_FROM } from '../domain/dash.ts';
import { RANK_MAX, RANK_PAD, rankLayout, type RankLayout, type RankLayoutInput } from '../domain/rank-layout.ts';
import { circlePoly, hachure, rng, sketchCircle, sketchCurve, sketchLine } from '../domain/sketch.ts';
import { t } from '../i18n/index.ts';
import { h } from '../utils/dom.ts';
import { onClearUserData } from '../state/store.ts';
import { drawIn, inkDot, inkLine } from '../utils/draw-in.ts';
import { fitBoard, sizeBoard } from './chalk-board.ts';
import { strokes, svg } from '../utils/svg.ts';

/** One point of the chart: a ranked user (the viewer's own row too) */
export interface RankPoint {
  key: string;
  rank: number;
  name: string;
  answered: number;
  correct: number;
  self: boolean;
}

/** The points in board order, best first: the top five (the server may send fewer), then the viewer when ranked outside them
 * (key 'me': the board shows that one as a line under the chart, not as a dot) */
export function rankPoints(top: readonly RankEntry[], me: RankMe): RankPoint[] {
  const pts: RankPoint[] = top.slice(0, RANK_MAX).map((e) => ({ key: `r${e.rank}`, rank: e.rank, name: e.name, answered: e.answered, correct: e.correct, self: e.self }));
  if (me.rank !== null && !pts.some((e) => e.self)) {
    pts.push({ key: 'me', rank: me.rank, name: t('dash.rank.you'), answered: me.answered, correct: me.correct, self: true });
  }
  return pts;
}

const PAD = RANK_PAD;

let picked: { hover: string | null; pinned: string | null } = { hover: null, pinned: null };
/** The last layouts by width, height and what stands on the board: Home is drawn several times per visit with the same numbers, and the
 *  search for the label places is the dear part. Read only */
const layouts = new Map<string, RankLayout>();
export function layoutOf(input: readonly RankLayoutInput[], w: number, hh: number): RankLayout {
  const key = JSON.stringify([w, hh, input]);
  let lay = layouts.get(key);
  if (!lay) {
    lay = rankLayout(input, w, hh);
    // two: a board is drawn at the guessed and at its real width
    if (layouts.size >= 2) layouts.delete(layouts.keys().next().value!);
    layouts.set(key, lay);
  }
  return lay;
}
onClearUserData(() => { picked = { hover: null, pinned: null }; layouts.clear(); });

/** The name with the "You" mark on the viewer's own row */
const nameOf = (p: RankPoint): string => (p.self && p.key !== 'me' ? t('dash.rank.nameYou', { name: p.name }) : p.name);

/** Loading: the empty axes at the real board's height and with an empty detail line, so the page does not jump */
export function rankBoardSkeleton(): HTMLElement {
  const art = svg('svg', { class: 'dash-chalk', 'aria-hidden': 'true', focusable: 'false' });
  const board = h('div', { class: 'dash-board dash-rank-board dash-board-skel' }, art);
  fitBoard(board, 'home', (width) => {
    const w = Math.max(220, Math.round(width));
    const hh = w >= BOARD_WIDE_FROM ? BOARD_H_WIDE : BOARD_H_PHONE;
    const box = { w, h: hh };
    sizeBoard(board, art, box);
    const o = { x: PAD, y: hh - PAD };
    art.replaceChildren(
      ...strokes(sketchLine(o, { x: w - 10, y: o.y }, rng(11), box), 'dash-chalk-axis'),
      ...strokes(sketchLine(o, { x: o.x, y: 12 }, rng(12), box), 'dash-chalk-axis'));
  });
  return h('div', { class: 'dash-board-wrap', 'aria-hidden': 'true' }, board, h('div', { class: 'dash-pick' }));
}

/** v3.9: before any pick the box says where the viewer stands and how far the next place is (not ranked yet: the hint) */
function ownLines(all: readonly RankPoint[]): HTMLElement[] {
  const me = all.find((p) => p.self);
  if (!me) return [h('p', { class: 'dim dash-pick-hint' }, t('dash.rank.hint'))];
  const board = all.filter((p) => p.key !== 'me');
  const line = (first: string, second: string | null): HTMLElement[] =>
    [h('p', { class: 'dash-own-1' }, first), ...(second ? [h('p', { class: 'dash-own-2' }, second)] : [])];
  if (me.rank === 1) {
    const second = board.find((p) => p.rank === 2);
    const lead = second ? me.correct - second.correct : 0;
    return line(t('dash.rank.first', { correct: me.correct }), second && lead > 0 ? t('dash.rank.lead', { name: second.name, n: lead }) : null);
  }
  // The place right above, or (ranked outside the board) the last one on it
  const above = board.filter((p) => p.rank < me.rank).sort((x, y) => y.rank - x.rank)[0];
  const need = above ? above.correct - me.correct + 1 : 0;
  return line(t('dash.rank.own', { rank: me.rank, correct: me.correct }), above && need > 0 ? t('dash.rank.next', { n: need, name: above.name }) : null);
}

/** The leaderboard board, its detail line and (for a viewer ranked outside the board) the viewer's own line */
export function rankBoard(all: readonly RankPoint[]): HTMLElement {
  const points = all.filter((p) => p.key !== 'me').slice(0, RANK_MAX);
  // Only a pick whose point is gone is dropped (a repaint of Home must keep a hover)
  const keys = points.map((p) => p.key);
  if (!keys.includes(picked.pinned ?? '')) picked.pinned = null;
  if (!keys.includes(picked.hover ?? '')) picked.hover = null;
  const detail = h('div', { class: 'dash-pick dash-pick-stack dash-rank-pick', role: 'region', 'aria-label': t('dash.rank.title') });
  const buttons = new Map<string, HTMLButtonElement>();
  const art = svg('svg', { class: 'dash-chalk', 'aria-hidden': 'true', focusable: 'false' });
  const ring = svg('g', { class: 'dash-chalk-ring' });
  let spots: { key: string; x: number; y: number; r: number }[] = [];
  // Lead key -> the keys that share its tap target (the lead itself first); one entry per target
  let groups = new Map<string, string[]>();
  let box = { w: 300, h: BOARD_H_PHONE };
  const shown = (): string | null => picked.hover ?? picked.pinned;
  const describe = (p: RankPoint): string =>
    t('dash.rank.detail', { rank: p.rank, name: nameOf(p), answered: p.answered, correct: p.correct });
  const paint = (): void => {
    const id = shown();
    const p = points.find((x) => x.key === id);
    if (detail.childElementCount === 0) {
      // every line drawn once, layered in one cell (see chalk-board.ts pickLayers): hovering never changes the height
      detail.append(h('div', { class: 'dash-pick-layer dash-own', 'data-k': '' }, ...ownLines(all)),
        ...points.map((q) => h('div', { class: 'dash-pick-layer', 'data-k': q.key, 'aria-hidden': 'true' }, h('p', { class: 'dash-rank-line' }, describe(q)))),
        h('p', { class: 'sr-only rank-live', 'aria-live': 'polite' }));
    }
    for (const l of Array.from(detail.querySelectorAll<HTMLElement>('.dash-pick-layer'))) {
      const on = (l.dataset.k || null) === (p ? p.key : null);
      l.classList.toggle('on', on);
      l.toggleAttribute('aria-hidden', !on);
    }
    const live = detail.querySelector('.rank-live');
    if (live) live.textContent = p ? describe(p) : '';
    for (const [k, b] of buttons) {
      const members = groups.get(k) ?? [k];
      b.setAttribute('aria-pressed', String(members.includes(picked.pinned ?? '')));
      b.classList.toggle('on', members.includes(id ?? ''));
    }
    const s = spots.find((x) => x.key === id);
    ring.replaceChildren(...(s ? strokes(sketchCircle({ x: s.x, y: s.y }, s.r + 8, rng(500 + s.r), box), 'dash-chalk-hi') : []));
  };
  const items = points.map((p) => {
    const b = h('button', {
      id: `dash-pt-${p.key}`, class: 'dash-pt', type: 'button', 'aria-pressed': 'false', 'aria-label': describe(p),
      onclick: () => {
        // A shared target cycles through the points standing there, then closes
        const members = groups.get(p.key) ?? [p.key];
        const at = members.indexOf(picked.pinned ?? '');
        picked.pinned = at < 0 ? p.key : members[at + 1] ?? null;
        paint();
      },
      onpointerenter: (e: PointerEvent) => { if (e.pointerType === 'mouse') { picked.hover = p.key; paint(); } },
      onpointerleave: (e: PointerEvent) => { if (e.pointerType === 'mouse' && picked.hover === p.key) { picked.hover = null; paint(); } },
      onfocus: (e: FocusEvent) => { if ((e.target as HTMLElement).matches(':focus-visible')) { picked.hover = p.key; paint(); } },
      onblur: () => { if (picked.hover === p.key) { picked.hover = null; paint(); } },
    }) as HTMLButtonElement;
    buttons.set(p.key, b);
    return h('li', null, b);
  });
  const board = h('div', { class: 'dash-board dash-rank-board' }, art, h('ol', { class: 'dash-pts', 'aria-label': t('dash.rank.title') }, ...items));
  const draw = (width: number): void => {
    const w = Math.max(220, Math.round(width));
    const hh = w >= BOARD_WIDE_FROM ? BOARD_H_WIDE : BOARD_H_PHONE;
    box = { w, h: hh };
    sizeBoard(board, art, box);
    // The axes: the origin bottom left, arrows to the right (x) and up (y)
    const o = { x: PAD, y: hh - PAD };
    const xEnd = { x: w - 10, y: o.y };
    const yEnd = { x: o.x, y: 12 };
    const lines = svg('g', {},
      ...strokes(sketchLine(o, xEnd, rng(11), box), 'dash-chalk-axis'),
      ...strokes(sketchLine(o, yEnd, rng(12), box), 'dash-chalk-axis'),
      ...strokes(sketchLine(xEnd, { x: xEnd.x - 8, y: xEnd.y - 5 }, rng(13), box), 'dash-chalk-axis'),
      ...strokes(sketchLine(xEnd, { x: xEnd.x - 8, y: xEnd.y + 5 }, rng(14), box), 'dash-chalk-axis'),
      ...strokes(sketchLine(yEnd, { x: yEnd.x - 5, y: yEnd.y + 8 }, rng(15), box), 'dash-chalk-axis'),
      ...strokes(sketchLine(yEnd, { x: yEnd.x + 5, y: yEnd.y + 8 }, rng(16), box), 'dash-chalk-axis'));
    // x by rank, the height by the correct answers; the line passes through every dot. A crowded board shows the rank number
    // at a dot whose name does not fit (the viewer's number keeps the "you" mark, except where only the bare number has room)
    const lay = layoutOf(points.map((p) => ({
      value: p.correct, tag: p.self ? t('dash.rank.nameYou', { name: String(p.rank) }) : String(p.rank),
      name: `${p.rank}  ${nameOf(p)}`, sub: t('dash.rank.correctN', { n: p.correct }), self: p.self,
    })), w, hh);
    if (lay.curve.length > 1) lines.append(...strokes(sketchCurve(lay.curve, rng(17), box, { jitter: 1.2 }), 'dash-chalk-curve').map(inkLine));
    const texts = svg('g', { class: 'dash-chalk-text' },
      svg('text', { x: xEnd.x - 2, y: o.y + 16, 'text-anchor': 'end', class: 'dash-curve-t' }, document.createTextNode('x')),
      svg('text', { x: o.x - 12, y: yEnd.y + 6, 'text-anchor': 'middle', class: 'dash-curve-t' }, document.createTextNode('y')));
    spots = [];
    groups = new Map();
    lay.spots.forEach((sp, i) => {
      const p = points[i]!;
      const { x, y, r, label } = sp;
      spots.push({ key: p.key, x, y, r });
      // v3.9: a point appears when the line passes it
      const at = 90 + (640 * x) / w;
      // ... and the viewer's own point is blue
      const me = p.self ? ' dash-chalk-me' : '';
      const words = (el: SVGTextElement): SVGTextElement => inkDot(el, at + 60);
      lines.append(...[
        svg('path', { d: hachure(circlePoly({ x, y }, r - 0.6), 1.8, -41, rng(600 + i), box), class: `dash-chalk-fill${me}` }),
        ...strokes(sketchCircle({ x, y }, r, rng(700 + i), box), `dash-chalk-dot${me}`)].map((el) => inkDot(el, at)));
      // data-k ties each text to its point (the phone walk checks that words of different points never overlap)
      texts.append(words(svg('text', { x: label.x, y: label.nameY, 'text-anchor': label.anchor, class: i === 0 && label.form !== 'rank' ? 'dash-curve-n dash-curve-n1' : 'dash-curve-n', 'data-k': p.key }, document.createTextNode(label.nameShown))));
      if (!label.compact) {
        texts.append(words(svg('text', { x: label.x, y: label.subY, 'text-anchor': label.anchor, class: 'dash-curve-t', 'data-k': p.key }, document.createTextNode(t('dash.rank.correctN', { n: p.correct })))));
      }
      const members = lay.spots.map((q, j) => (q.lead === sp.lead ? j : -1)).filter((j) => j >= 0);
      if (sp.lead === i) groups.set(p.key, members.map((j) => points[j]!.key));
    });
    for (const [i, sp] of lay.spots.entries()) {
      const p = points[i]!;
      const b = buttons.get(p.key);
      if (!b) continue;
      const tg = sp.target;
      // A point that shares another's target has no button of its own: the lead's target stands for all of them
      b.hidden = !tg;
      b.dataset.cy = String(Math.round(sp.y));
      // The dot, for the phone walk's spacing and overlap checks
      b.dataset.cx = String(Math.round(sp.x * 10) / 10);
      b.dataset.dy = String(Math.round(sp.y * 10) / 10);
      b.dataset.r = String(sp.r);
      if (!tg) continue;
      b.setAttribute('aria-label', (groups.get(p.key) ?? [p.key]).map((k) => describe(points.find((q) => q.key === k)!)).join('; '));
      b.style.left = `${tg.x0}px`;
      b.style.top = `${tg.y0}px`;
      b.style.width = `${tg.x1 - tg.x0}px`;
      b.style.height = `${tg.y1 - tg.y0}px`;
    }
    lines.append(ring);
    art.replaceChildren(lines, texts);
    paint();
  };
  fitBoard(board, 'home', draw);
  drawIn(board, 'rank');
  const wrap = h('div', {
    class: 'dash-board-wrap',
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape' && picked.pinned) { picked.pinned = null; paint(); } },
  }, board, detail);
  paint();
  return wrap;
}
