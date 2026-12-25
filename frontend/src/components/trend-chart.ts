// v3.9: the latest results as one hand-drawn line (Study records, on phones and wide screens alike). Same drawing as the Home
// boards: an aria-hidden SVG for the board's real width, with real <button>s over the points. The newest result is written at
// its point; the line under the board says the picked result in words and opens its record.
import { sayDay, TREND_GOOD, TREND_MAX, TREND_MIN, trendLayout } from '../domain/trend.ts';
import { circlePoly, hachure, rng, sketchCircle, sketchCurve, sketchLine } from '../domain/sketch.ts';
import { dateText, formatDay } from '../i18n/date-text.ts';
import { t, tn } from '../i18n/index.ts';
import { serverNow } from '../state/server-clock.ts';
import { onClearUserData } from '../state/store.ts';
import type { RecordSummary } from '../types/api.ts';
import { h } from '../utils/dom.ts';
import { drawIn, inkDot, inkLine } from '../utils/draw-in.ts';
import { fitBoard, sizeBoard } from './chalk-board.ts';
import { strokes, svg } from '../utils/svg.ts';
import { recordBankNames } from './common.ts';
import { miniIcon } from './mini-icons.ts';

/** The record that was tapped; kept while the page is drawn again */
let picked: number | null = null;
onClearUserData(() => { picked = null; });

/** The name of a day in the list: today, yesterday (by the clock of the records), or the date with its weekday */
export function dayText(iso: string, now = serverNow()): string {
  const say = sayDay(iso, now);
  if (say === 'today') return t('records.day.today');
  if (say === 'yesterday') return t('records.day.yesterday');
  const [y, m, d] = iso.split('-').map(Number);
  return t('records.day.date', { date: dateText(iso, say === 'dateYear'), weekday: formatDay(new Date(y!, m! - 1, d), { weekday: 'short' }) });
}

/** `rows`: newest first; null: too few results for a line. `href`: where a record opens */
export function trendChart(rows: readonly RecordSummary[], href: (r: RecordSummary) => string): HTMLElement | null {
  const recent = rows.slice(0, TREND_MAX).reverse();
  if (recent.length < TREND_MIN) return null;
  const newest = recent[recent.length - 1]!;
  const values = recent.map((r) => r.percent);
  let lay = trendLayout(values, 0);
  /** The point under the mouse: said while it is there. A click keeps it, else the way to the link would change it again */
  let over: number | null = null;
  const current = (): RecordSummary => recent.slice(lay.from).find((r) => r.id === (over ?? picked)) ?? newest;

  const art = svg('svg', { class: 'tr-art', 'aria-hidden': 'true', focusable: 'false' });
  const ring = svg('g');
  const caption = h('p', { class: 'tr-cap' });
  const points = h('ol', { class: 'tr-pts' });
  const board = h('div', { class: 'tr-board' }, art, caption, points);
  const say = h('span', { class: 'tr-say' });
  const open = h('a', { class: 'tr-open', id: 'rec-tr-open' }, t('records.trend.open'), miniIcon('fwd', 'tr-fwd'));
  const buttons = new Map<number, HTMLButtonElement>();

  /** The day of a result, with the year when it is another one, and with the time when more points are of that day */
  const dayOf = (r: RecordSummary): string => {
    const iso = r.at.slice(0, 10);
    const text = dateText(iso, iso.slice(0, 4) !== String(serverNow().getFullYear()));
    return recent.slice(lay.from).filter((x) => x.at.startsWith(iso)).length > 1 ? `${text} ${r.at.slice(11)}` : text;
  };
  /** The ring, the words and the pressed state: all that a tap changes */
  const paint = (): void => {
    const r = current();
    const p = lay.pts[recent.indexOf(r) - lay.from];
    ring.replaceChildren(...(p ? strokes(sketchCircle(p, 10.5, rng(400 + r.id), lay), 'tr-ring') : []));
    for (const [id, b] of buttons) {
      b.setAttribute('aria-pressed', String(id === r.id));
      b.tabIndex = id === r.id ? 0 : -1;
    }
    say.replaceChildren(
      h('span', { class: 'tr-day' }, dayOf(r)), h('span', { class: 'tr-bank' }, recordBankNames(r.banks)),
      h('b', { class: 'num' }, `${r.percent}%`));
    open.href = href(r);
  };
  const draw = (w: number): void => {
    lay = trendLayout(values, w);
    sizeBoard(board, art, lay);
    const { good } = lay;
    const marks = lay.pts.flatMap((p, i) => {
      const last = i === lay.pts.length - 1;
      const r = last ? 4.6 : 3.2;
      const seed = lay.from + i;
      // A point appears when the line passes it
      const at = 90 + (640 * p.x) / lay.w;
      return [
        svg('circle', { cx: p.x, cy: p.y, r, class: 'tr-under' }),
        svg('path', { d: hachure(circlePoly(p, r), last ? 1.2 : 1.5, -41, rng(500 + seed), lay), class: 'tr-fill' }),
        ...strokes(sketchCircle(p, r, rng(520 + seed), lay), last ? 'tr-dot tr-dot-last' : 'tr-dot'),
      ].map((x) => inkDot(x, at));
    });
    art.replaceChildren(
      svg('path', { d: sketchLine({ x: good.x1, y: good.y }, { x: good.x2, y: good.y }, rng(12), lay)[0], class: 'tr-good' }),
      svg('text', { x: good.x1 - 5, y: good.y + 4, 'text-anchor': 'end', class: 'tr-t' }, document.createTextNode(`${TREND_GOOD}%`)),
      ...strokes(sketchCurve(lay.pts, rng(11), lay, { jitter: 1.1 }), 'tr-line').map(inkLine),
      ...marks, ring,
      inkDot(svg('text', { x: lay.label.x, y: lay.label.y, 'text-anchor': 'middle', class: 'tr-t tr-t-last' }, document.createTextNode(`${newest.percent}%`)), 720));
    caption.textContent = tn('records.summary.recent', lay.pts.length);
    points.setAttribute('aria-label', t('records.summary.chart', { list: values.slice(lay.from).map((v) => `${v}%`).join(t('common.listSep')) }));
    buttons.clear();
    points.replaceChildren(...recent.slice(lay.from).map((r, i) => {
      const p = lay.pts[i]!;
      const btn = h('button', {
        class: 'tr-pt', type: 'button', id: `rec-tr-${r.id}`,
        'aria-label': t('records.trend.point', { day: dayOf(r), bank: recordBankNames(r.banks), pct: r.percent }),
        style: `left:${p.left}px;width:${p.width}px`,
        onclick: () => {
          picked = r.id;
          paint();
        },
        onpointerenter: (e: PointerEvent) => {
          if (e.pointerType !== 'mouse') return;
          over = r.id;
          paint();
        },
        onpointerleave: () => {
          if (over === null) return;
          over = null;
          paint();
        },
      });
      buttons.set(r.id, btn);
      return h('li', null, btn);
    }));
    paint();
  };
  // One Tab stop for the whole line; the arrow keys go from result to result
  points.addEventListener('keydown', (e) => {
    const ids = [...buttons.keys()];
    const at = ids.findIndex((id) => buttons.get(id) === document.activeElement);
    const to = e.key === 'ArrowLeft' ? at - 1 : e.key === 'ArrowRight' ? at + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : -2;
    const id = at < 0 ? undefined : ids[to];
    if (id === undefined) return;
    e.preventDefault();
    picked = id;
    paint();
    buttons.get(id)!.focus();
  });
  fitBoard(board, 'trend', draw);
  drawIn(board, 'trend', 1000);
  return h('div', { class: 'tr' }, board, h('p', { class: 'tr-foot' }, say, open));
}
