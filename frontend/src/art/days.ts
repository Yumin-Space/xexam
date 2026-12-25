// v3.9, the hand-written look: the study days of Home as a wall calendar: a red mark with a white number on every study day.
// It stands in the page's `.days-box` (styles/contrib.css), the same frame as the graph of the system look, with the picture of the hour
// beside it: a small one, or on a wide page one that takes the free room up to the greeting (main.ts draws Home again when the width changes
// that, state/day-watch.ts when the day or the hour does).
import { percentOf } from '../domain/grading.ts';
import { daysOf } from '../domain/week.ts';
import { dateText } from '../i18n/date-text.ts';
import { t, tn } from '../i18n/index.ts';
import { svg } from '../utils/svg.ts';
import { pickDay, pickedDay } from '../state/picked-day.ts';
import { serverNow } from '../state/server-clock.ts';
import { S } from '../state/store.ts';
import type { RecordSummary } from '../types/api.ts';
import { h } from '../utils/dom.ts';
import { drawIn } from '../utils/draw-in.ts';
import { matches, WIDE_ART_MQ } from '../utils/media.ts';
import { calendarDays, DAY_MARK, markAt, viewOf, type CalendarDay } from './calendar.ts';
import { pen } from './pen.ts';
import { keptIn } from './kept.ts';
import { hourScene, hourWide } from './scenes.ts';

const COL = 30.6, ROW = 26.8, TOP = 15, W = 216, H = 123;

const sayDay = (d: CalendarDay): string => {
  const date = dateText(d.date);
  return d.rounds ? tn('dash.week.day', d.questions, { date, pct: percentOf(d.correct, d.questions) }) : t('dash.week.dayNone', { date });
};

export function days(records: readonly RecordSummary[] | null): HTMLElement {
  // The days come from the clock of the records, the picture from the hour where the person is
  const by = daysOf(records ?? [], S.days), list = calendarDays(by, serverNow()), today = list.findIndex((d) => d.today), view = viewOf(new Date().getHours());
  // (today's questions and the days in a row stand in the greeting above)
  const n = list.filter((d) => d.rounds > 0).length;
  const line = records === null ? '' : !by.size ? t('dash.cal.new') : n ? tn('dash.cal.days', n) : t('dash.cal.none');
  const sentence = (): string => {
    const d = records && list.find((x) => x.date === pickedDay());
    return d ? sayDay(d) : line;
  };
  const say = h('p', { class: 'a-days-say' }, sentence());

  const at = (i: number): { x: number; y: number } => ({ x: 16.2 + (i % 7) * COL, y: TOP + ROW * (Math.floor(i / 7) + 0.5) });
  const p = pen(W, H, 73, 0.8);
  const pic = p.done('a-cal');
  // The numbers in a few texts, each with its words in their places, and all marks but today's in one path: a text of its own for every day is
  // slow to lay out on a phone
  const words = (cls: string, list: ReadonlyArray<readonly [number, number, string]>): SVGElement[] => (list.length ? [svg('text', { class: cls },
    ...list.map(([x, y, s]) => svg('tspan', { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 }, document.createTextNode(s))))] : []);
  const labels = (cls: string, is: (d: CalendarDay) => boolean): SVGElement[] =>
    words(cls, list.flatMap((d, i) => (!d.today && is(d) ? [[at(i).x, at(i).y + 4.6, d.label] as const] : [])));
  const marks = list.flatMap((d, i) => (d.rounds && !d.today ? [markAt(at(i).x, at(i).y)] : []));
  if (marks.length) pic.append(svg('path', { class: 'a-day-mark', d: marks.join('') }));
  pic.append(...words('a-cal-w', [...t('dash.week.letters')].map((c, i) => [at(i).x, 9.4, c])),
    ...labels('', (d) => !d.rounds && !d.ahead), ...labels('a-ahead', (d) => !d.rounds && d.ahead), ...labels('a-on', (d) => d.rounds > 0));
  const now0 = list[today]!, { x: tx, y: ty } = at(today);
  pic.append(svg('g', { transform: `translate(${tx} ${ty})`, class: now0.rounds ? 'a-now a-on' : 'a-now' },
    ...(now0.rounds ? [svg('path', { class: 'a-day-mark', d: DAY_MARK })] : []), svg('text', { y: 4.6 }, document.createTextNode(now0.label))));
  // today's mark is put down once, when it is first seen; a later record of the same day changes nothing any more
  if (now0.rounds) drawIn(pic, `mark:${now0.date}`, 400, true);

  // a tap on a day puts its sentence in the place of the line, a second one (or one beside the days) brings the line back
  const cal = h('div', {
    // (a screen reader has the sentence above it)
    class: 'a-cal-box', 'aria-hidden': 'true',
    onclick: (e: MouseEvent) => {
      const b = pic.getBoundingClientRect(), k = W / b.width;
      const c = Math.floor(((e.clientX - b.left) * k - 0.9) / COL), r = Math.floor(((e.clientY - b.top) * k - TOP) / ROW);
      const d = c >= 0 && c < 7 && r >= 0 ? list[r * 7 + c] : undefined;
      pickDay(d && !d.ahead && d.date !== pickedDay() ? d.date : null);
      say.textContent = sentence();
    },
  }, pic);
  const wide = matches(WIDE_ART_MQ);
  const art = keptIn(h('div', { class: 'a-days-art', 'aria-hidden': 'true' }), `hour ${view}${wide ? ' wide' : ''}`, () => (wide ? hourWide(view) : hourScene(view)));
  return h('section', { class: `days-box a-days${wide ? ' a-wide' : ''}`, 'aria-label': t('dash.cal.title') },
    say, cal, art);
}
