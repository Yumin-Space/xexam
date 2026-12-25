// v2.6 Home "most missed questions": the places stand on a hand-drawn curve on a small black board (v3.2: slots 4 2 1 3 5,
// each point as high as its miss count, the line a smooth curve through them; no award symbols). The drawing is an
// aria-hidden SVG redrawn for the board's real width (so texts and dots keep their size); the interaction is real <button>s
// laid over the points. The strokes come from domain/sketch.ts (seeded, so a repaint draws the very same lines); the
// geometry from domain/dash.ts.
// Mouse hover or visible keyboard focus shows a question, a tap / click pins it (again unpins), Escape clears a pin; the
// detail region under the board is aria-live polite.
import { htmlLang } from '../domain/language.ts';
import { boardLayout, boardWidthIn, detailId, podiumOrder, togglePin, type BoardLayout, type WrongRow } from '../domain/dash.ts';
import { circlePoly, hachure, rng, sketchCircle, sketchCurve } from '../domain/sketch.ts';
import { t } from '../i18n/index.ts';
import { onClearUserData } from '../state/store.ts';
import { h } from '../utils/dom.ts';
import { drawIn, inkDot, inkLine } from '../utils/draw-in.ts';
import { strokes, svg } from '../utils/svg.ts';

/** The picked point: `hover` = a mouse over it or the keyboard on it, `pinned` = a tap or click; both survive a repaint */
const pick: { hover: string | null; pinned: string | null } = { hover: null, pinned: null };

onClearUserData(() => { pick.hover = null; pick.pinned = null; });

/** Drops a pick of an earlier visit whose question is no longer on the board */
export function keepPick(ids: readonly string[]): void {
  if (!ids.includes(pick.pinned ?? '')) pick.pinned = null;
  if (!ids.includes(pick.hover ?? '')) pick.hover = null;
}

/** The boards that are equally wide: those of Home, the line of the study records, the bar of the notebook */
type BoardKind = 'home' | 'trend' | 'meter';
/** The last width of each kind: the next draw starts from it, so the page does not jump (none yet: a guess) */
const widths = new Map<BoardKind, number>();
const startWidth = (kind: BoardKind): number => widths.get(kind) ?? boardWidthIn(document.documentElement.clientWidth, window.innerHeight);

/**
 * Keeps a board drawn at its real width: draws once at the last known width, then again whenever the width changes (a
 * ResizeObserver; it stops once the board has left the page).
 */
export function fitBoard(board: HTMLElement, kind: BoardKind, draw: (w: number) => void): void {
  let drawn = startWidth(kind);
  draw(drawn);
  if (typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(() => {
    if (!board.isConnected) { ro.disconnect(); return; }
    const w = Math.round(board.clientWidth);
    if (w > 0 && w !== drawn) { drawn = w; widths.set(kind, w); window.requestAnimationFrame(() => draw(w)); }
  });
  ro.observe(board);
}

/** Sizes the SVG and the board to a layout */
export function sizeBoard(board: HTMLElement, art: SVGSVGElement, lay: { w: number; h: number }): void {
  art.setAttribute('viewBox', `0 0 ${lay.w} ${lay.h}`);
  art.setAttribute('width', String(lay.w));
  art.setAttribute('height', String(lay.h));
  board.style.height = `${lay.h}px`;
}

/** The chalk curve on its own (the board of the loading state and the base of the real one) */
const curvePaths = (lay: BoardLayout): SVGPathElement[] =>
  strokes(sketchCurve(lay.curve, rng(7), lay, { jitter: 1.4 }), 'dash-chalk-curve');

/** The detail region's content: the shown point's question, or the hint before any pick */
function pickBody(row: WrongRow, stats: (row: WrongRow) => string): HTMLElement[] {
  return [
    h('p', { class: 'dash-pick-stem', lang: htmlLang(row.lang) }, row.stem),
    ...(row.answer.length ? [h('div', { class: 'dash-pick-ans' },
      h('span', { class: 'dash-pick-ans-h' }, t('result.q.correctTag')),
      ...row.answer.map((line) => h('p', { class: 'dash-pick-ans-l', lang: htmlLang(row.lang) }, line)))] : []),
    h('p', { class: 'dash-pick-meta' }, stats(row)),
  ];
}

/**
 * The detail region's layers: the hint and one layer per question, all in the same grid cell. Only the shown layer is
 * visible; with a mouse the hidden ones still take their room (the region is as tall as the tallest question, so moving
 * from point to point never changes the page height — owner: the page jumped up and down), on touch screens they are left
 * out of the layout (no tall empty box under the hint). A screen-reader line repeats the shown question. `reserve` = the
 * questions of the other banks: never shown here, they only take their room in the same way, so choosing another bank does not
 * change the page height either (owner, v3.5: the whole page moved). With a mouse the region is at most 320 px high and scrolls
 * inside (dashboard.css): one very long question must not stretch the card of every bank. Another question starts at its top.
 */
function pickLayers(rows: readonly WrongRow[], stats: (row: WrongRow) => string, reserve: readonly WrongRow[] = []): { el: HTMLElement[]; show: (id: string | null) => void } {
  let shown: string | null = null;
  const hint = h('div', { class: 'dash-pick-layer on' }, h('p', { class: 'dim dash-pick-hint' }, t('dash.wrong.hint')));
  const layers = new Map(rows.map((r) => [r.id, h('div', { class: 'dash-pick-layer', 'aria-hidden': 'true' }, ...pickBody(r, stats))]));
  const room = reserve.map((r) => h('div', { class: 'dash-pick-layer', 'aria-hidden': 'true' }, ...pickBody(r, stats)));
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const show = (id: string | null): void => {
    const on = id ? layers.get(id) ?? null : null;
    hint.classList.toggle('on', !on);
    hint.toggleAttribute('aria-hidden', !!on);
    for (const [k, l] of layers) {
      l.classList.toggle('on', l === on);
      l.toggleAttribute('aria-hidden', l !== on);
      void k;
    }
    if (id !== shown && hint.parentElement) hint.parentElement.scrollTop = 0;
    shown = id;
    const row = id ? rows.find((r) => r.id === id) : undefined;
    live.textContent = row ? `${row.stem} ${row.answer.length ? t('result.q.correctTag') + ' ' + row.answer.join(' / ') : ''}` : '';
  };
  return { el: [hint, ...layers.values(), ...room, live], show };
}

const missesText = (n: number): string => (n === 1 ? t('dash.wrong.miss') : t('dash.wrong.misses', { n }));

/** The board and its detail region; `stats` is the muted line under the stem (bank, sheet, answered, missed), `reserve` the
 *  questions of the other banks (pickLayers) */
export function chalkBoard(rows: readonly WrongRow[], stats: (row: WrongRow) => string, reserve: readonly WrongRow[] = []): HTMLElement {
  const detail = h('div', { class: 'dash-pick dash-pick-stack', role: 'region', 'aria-label': t('dash.wrong.region') });
  const layers = pickLayers(rows, stats, reserve);
  detail.append(...layers.el);
  const labels: Record<number, string> = {};
  const counts: Record<number, number> = {};
  for (const r of rows) { labels[r.rank] = missesText(r.wrong); counts[r.rank] = r.wrong; }
  const buttons = new Map<string, HTMLButtonElement>();
  const rankOf = new Map(rows.map((r) => [r.id, r.rank]));
  const first = rows.find((r) => r.rank === 1)?.id ?? rows[0]?.id ?? '';
  let lay = boardLayout(startWidth('home'), labels, counts);
  // The ring around the shown point lives in its own group: hover, focus and taps redraw only it (and the buttons' state)
  const ring = svg('g', { class: 'dash-chalk-ring' });
  const drawRing = (): void => {
    const rank = rankOf.get(detailId(pick.hover, pick.pinned) ?? first);
    const p = lay.places.find((x) => x.rank === rank);
    ring.replaceChildren(...(p ? strokes(sketchCircle({ x: p.x, y: p.y }, p.r + 8, rng(200 + p.rank), lay), 'dash-chalk-hi') : []));
  };
  const paint = (): void => {
    // v3.9: nothing picked: the question missed most often, instead of an empty box
    const shownId = detailId(pick.hover, pick.pinned) ?? first;
    layers.show(shownId);
    for (const [id, b] of buttons) {
      b.setAttribute('aria-pressed', String(pick.pinned === id));
      b.classList.toggle('on', shownId === id);
    }
    drawRing();
  };
  const place = (r: WrongRow): HTMLElement => {
    const btn = h('button', {
      id: `dash-wp-${r.rank}`, class: `dash-pt dash-pt-${r.rank}`, type: 'button', 'aria-pressed': 'false',
      'aria-label': t('dash.wrong.aria', { rank: r.rank, misses: missesText(r.wrong) }),
      onclick: () => { pick.pinned = togglePin(pick.pinned, r.id); paint(); },
      // A mouse shows the question while it is over the point; a keyboard while the point has the focus (the focus a click
      // leaves behind does not count, or unpinning would seem to do nothing)
      onpointerenter: (e: PointerEvent) => { if (e.pointerType === 'mouse') { pick.hover = r.id; paint(); } },
      onpointerleave: (e: PointerEvent) => { if (e.pointerType === 'mouse' && pick.hover === r.id) { pick.hover = null; paint(); } },
      onfocus: (e: FocusEvent) => { if ((e.target as HTMLElement).matches(':focus-visible')) { pick.hover = r.id; paint(); } },
      onblur: () => { if (pick.hover === r.id) { pick.hover = null; paint(); } },
    }) as HTMLButtonElement;
    buttons.set(r.id, btn);
    return h('li', null, btn);
  };
  const art = svg('svg', { class: 'dash-chalk', 'aria-hidden': 'true', focusable: 'false' });
  const board = h('div', { class: 'dash-board' },
    art, h('ol', { class: 'dash-pts', 'aria-label': t('dash.wrong.podium') }, ...podiumOrder(rows).map(place)));
  const draw = (w: number): void => {
    lay = boardLayout(w, labels, counts);
    sizeBoard(board, art, lay);
    const lines = svg('g', {}, ...curvePaths(lay).map(inkLine));
    const texts = svg('g', { class: 'dash-chalk-text' });
    for (const r of rows) {
      const p = lay.places.find((x) => x.rank === r.rank);
      if (!p) continue;
      const c = { x: p.x, y: p.y };
      // v3.9: a point appears when the line passes it
      const at = 90 + (640 * p.x) / lay.w;
      lines.append(...[
        svg('path', { d: hachure(circlePoly(c, p.r - 0.6), 1.8, -41, rng(300 + p.rank), lay), class: 'dash-chalk-fill' }),
        ...strokes(sketchCircle(c, p.r, rng(100 + p.rank), lay), 'dash-chalk-dot')].map((x) => inkDot(x, at)));
      texts.append(...[
        svg('text', { x: p.numX, y: p.numY, 'text-anchor': 'middle', class: p.rank === 1 ? 'dash-curve-n dash-curve-n1' : 'dash-curve-n' }, document.createTextNode(String(p.rank))),
        svg('text', { x: p.labelX, y: p.labelY, 'text-anchor': p.anchor, class: `dash-curve-t dash-t${p.labelPx}` }, document.createTextNode(labels[p.rank] ?? ''))].map((x) => inkDot(x, at + 60)));
      const b = buttons.get(r.id);
      if (b) {
        b.style.left = `${p.target.x}px`;
        b.style.top = `${p.target.y}px`;
        b.style.width = `${p.target.w}px`;
        b.style.height = `${p.target.h}px`;
      }
    }
    lines.append(ring);
    art.replaceChildren(lines, texts);
    drawRing();
  };
  fitBoard(board, 'home', draw);
  drawIn(board, 'missed');
  const wrap = h('div', {
    class: 'dash-board-wrap',
    onkeydown: (e: KeyboardEvent) => { if (e.key === 'Escape' && pick.pinned) { pick.pinned = null; paint(); } },
  }, board, detail);
  paint();
  return wrap;
}

/** A bank with nothing open: the clean board with one line on it. An invisible drawn board with its detail region stands behind
 *  it, so it is exactly as high as the boards of the other banks (`reserve`) and choosing a bank does not move the page */
export function emptyBoard(text: string, stats: (row: WrongRow) => string, reserve: readonly WrongRow[]): HTMLElement {
  const ghost = h('div', { class: 'dash-board' });
  fitBoard(ghost, 'home', (w) => { ghost.style.height = `${boardLayout(w).h}px`; });
  return h('div', { class: 'dash-none-stack' },
    h('div', { class: 'dash-board-wrap', 'aria-hidden': 'true' }, ghost,
      h('div', { class: 'dash-pick dash-pick-stack' }, ...pickLayers([], stats, reserve).el)),
    h('div', { class: 'dash-board dash-board-none' }, h('p', null, text)));
}

/** Loading: the empty board with a faint chalk curve, the same height as the real one */
export function boardSkeleton(): HTMLElement {
  const art = svg('svg', { class: 'dash-chalk', 'aria-hidden': 'true', focusable: 'false' });
  const board = h('div', { class: 'dash-board dash-board-skel' }, art);
  fitBoard(board, 'home', (w) => {
    const lay = boardLayout(w);
    sizeBoard(board, art, lay);
    art.replaceChildren(...curvePaths(lay));
  });
  return h('div', { class: 'dash-board-wrap', 'aria-hidden': 'true' }, board, h('div', { class: 'dash-pick' }));
}
