// v3.9 Home, system look (owner): the study days as a contribution graph, a green square per day, the greener the more questions.
// As many weeks as the width holds, the newest at the right. The first line says how many days there were, or, while a square is
// pointed at, tapped or reached with the arrow keys, what was done on that day.
import '../styles/contrib.css';
import { contribOf, moveDay, weeksIn, YEAR_WEEKS, type Contrib, type ContribDay } from '../domain/contrib.ts';
import { percentOf } from '../domain/grading.ts';
import { daysOf, weekOf } from '../domain/week.ts';
import { dateText, formatDay } from '../i18n/date-text.ts';
import { t, tn } from '../i18n/index.ts';
import { pickDay, pickedDay } from '../state/picked-day.ts';
import { serverNow } from '../state/server-clock.ts';
import { S } from '../state/store.ts';
import type { RecordSummary } from '../types/api.ts';
import { h } from '../utils/dom.ts';
import { matches } from '../utils/media.ts';

const GAP = 3;
/** The column of the weekday names, with its distance to the squares */
const NAMES = 25;
/** The screens with the higher box (styles/contrib.css: the same query) have room for squares of 11 px */
const WIDE = '(min-width: 900px) and (min-height: 481px)';

/** The name of the month or of the weekday of a day ("2026-12-24"); at noon: no time zone makes another day of it */
const nameOf = (date: string, how: Intl.DateTimeFormatOptions): string => formatDay(new Date(`${date}T12:00:00`), how);

/** "Dec 24: 26 questions, 80% correct"; the year only when it is not this one */
function sayDay(d: ContribDay, now: Date): string {
  const date = dateText(d.date, d.date.slice(0, 4) !== String(now.getFullYear()));
  return d.questions ? tn('dash.week.day', d.questions, { date, pct: percentOf(d.correct, d.questions) }) : t('dash.week.dayNone', { date });
}

/** `records` null: not read yet; the empty graph keeps the place */
export function contribGraph(records: readonly RecordSummary[] | null): HTMLElement {
  const now = serverNow();
  const by = daysOf(records ?? [], S.days);
  const { streak } = weekOf(by, now);
  const run = streak >= 2 ? t('dash.week.streak', { n: streak }) : '';
  let graph: Contrib = { days: [], months: [], active: 0 };
  let cells: HTMLElement[] = [];
  let text = '';
  let cell = 10;
  /** The day the first line speaks of: its square, and its date, which begins with the one of the page before this one (read now: the graph
   *  that is taken away loses the focus and forgets it) */
  let on: number | null = null;
  let date = pickedDay();

  const say = h('span', { class: 'cg-say' });
  const live = h('span', { class: 'sr-only', 'aria-live': 'polite' });
  const grid = h('div', { class: 'cg-grid', 'aria-hidden': 'true' });
  const map = h('div', { class: 'cg-map', id: 'dash-days', role: 'img', tabindex: '0' }, grid);
  const inner = h('div', { class: 'cg-in' },
    h('p', { class: 'cg-head', 'aria-hidden': 'true' }, say),
    map,
    live);
  const box = h('section', { class: 'days-box cg' }, inner);

  const show = (i: number | null, aloud = false): void => {
    if (on !== null) cells[on]?.classList.remove('on');
    on = i;
    if (i !== null) cells[i]?.classList.add('on');
    const day = i === null ? undefined : graph.days[i];
    date = day?.date ?? null;
    pickDay(date);
    say.textContent = day ? sayDay(day, now) : text;
    live.textContent = day && aloud ? say.textContent : '';
  };

  const draw = (width: number): void => {
    cell = matches(WIDE) ? 11 : 10;
    const weeks = weeksIn(width - NAMES, cell, GAP);
    graph = contribOf(by, now, weeks);
    text = !records ? '' : !by.size ? t('dash.days.new')
      : weeks === YEAR_WEEKS ? tn('dash.days.year', graph.active) : tn('dash.days.weeks', graph.active, { weeks });
    // A whole year may be narrower than the box: it stands in the middle, with its lines
    inner.style.maxWidth = weeks === YEAR_WEEKS ? `${NAMES + weeks * (cell + GAP) - GAP}px` : '';
    map.setAttribute('aria-label', t('dash.days.aria', { say: [text, run].filter(Boolean).join(' · ') }));
    cells = graph.days.map((d) => h('i', { class: `cg-d cg-l${d.level}` }));
    const name = (row: number): string => (row % 2 ? nameOf(graph.days[row]!.date, { weekday: 'short' }) : '');
    // The grid fills column by column: the weekday names first, then for each week the month's name (or nothing) and its days
    const cols: HTMLElement[] = [h('span'), ...[0, 1, 2, 3, 4, 5, 6].map((row) => h('span', { class: 'cg-wd' }, name(row)))];
    for (let c = 0; c < weeks; c++) {
      const m = graph.months.find((x) => x.col === c);
      cols.push(h('span', { class: 'cg-mo' }, m ? nameOf(m.date, { month: 'short' }) : ''), ...cells.slice(7 * c, 7 * c + 7));
    }
    grid.replaceChildren(...cols);
    on = null;
    const at = graph.days.findIndex((d) => d.date === date);
    show(at < 0 ? null : at);
  };

  /** The square under the pointer or next to it (they are small, and the gaps belong to a square too); null outside the graph */
  const dayAt = (e: PointerEvent): number | null => {
    const first = cells[0]?.getBoundingClientRect();
    if (!first) return null;
    const col = Math.floor((e.clientX - first.left + GAP / 2) / (cell + GAP));
    const row = Math.floor((e.clientY - first.top + GAP / 2) / (cell + GAP));
    const i = 7 * col + row;
    return col >= 0 && row >= 0 && row < 7 && i < cells.length ? i : null;
  };
  map.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { const i = dayAt(e); if (i !== on) show(i); } });
  map.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') show(null); });
  // A tap (a finger that scrolls the page ends in pointercancel instead); the same square again: back to the sum
  map.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') { const i = dayAt(e); show(i === on ? null : i); } });
  // (on a page that is drawn again the focus comes back before the squares are there)
  map.addEventListener('focus', () => { if (cells.length && map.matches(':focus-visible')) show(cells.length - 1); });
  map.addEventListener('blur', () => show(null));
  map.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' && on !== null) { show(null); return; }
    const to = on === null && e.key.startsWith('Arrow') ? cells.length - 1 : moveDay(on ?? cells.length - 1, e.key, cells.length);
    if (to === null) return;
    e.preventDefault();
    show(to, true);
  });

  // The first call comes before the first picture of the page, so the graph is never seen at a wrong width. Its box has a fixed
  // height and takes its width from the page: drawing at once changes neither
  let drawn = 0;
  const ro = new ResizeObserver(() => {
    if (!box.isConnected) { ro.disconnect(); return; }
    const w = Math.floor(box.clientWidth - parseFloat(getComputedStyle(box).paddingLeft) - parseFloat(getComputedStyle(box).paddingRight));
    if (w > 0 && w !== drawn) { drawn = w; draw(w); }
  });
  ro.observe(box);
  return box;
}
