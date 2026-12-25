// Home's calendar of the hand-written look and the picture beside it. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import type { RecordSummary } from '../types/api.ts';
import { type FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });
installFakeDom();
let wide = false;
const asked: string[] = [];
Object.assign(globalThis, {
  matchMedia: (q: string) => { asked.push(q); return { matches: wide }; },
  requestAnimationFrame: (fn: () => void) => { fn(); return 1; },
});
const { calendarDays, DAY_MARK, markAt } = await import('./calendar.ts');
const { days } = await import('./days.ts');
const { noteServerNow } = await import('../state/server-clock.ts');
const { pickDay } = await import('../state/picked-day.ts');
const { WIDE_ART_MQ } = await import('../utils/media.ts');

/** Friday, 25 December 2026, 9 o'clock */
const NOW = new Date(2026, 11, 25, 9);
const rec = (at: string, total = 10, correct = 8): RecordSummary => ({ at, total, answered: null, correct } as RecordSummary);
const RECS = [rec('2026-12-25 08:00', 7, 7), rec('2026-12-24 21:00', 20, 16), rec('2026-12-24 07:00', 6, 5), rec('2026-12-09 10:00'), rec('2026-11-30 10:00'), rec('2026-11-29 10:00')];
/** Home is drawn with it, and shown (a picture that is needed for the first time is drawn after that) */
function draw(recs: readonly RecordSummary[] | null = RECS): FakeEl {
  const box = days(recs) as unknown as FakeEl;
  page.body.replaceChildren(box);
  mock.timers.tick(1);
  return box;
}
const say = (box: FakeEl): string => box.querySelector('.a-days-say')!.textContent;
const numbers = (box: FakeEl, cls: string): string[] => box.querySelectorAll('text').filter((e) => e.className === cls).flatMap((e) => e.querySelectorAll('tspan').map((s) => s.textContent));
/** Taps the day in column c and row r of the calendar */
function tap(box: FakeEl, c: number, r: number): void {
  const cal = box.querySelector('.a-cal')!;
  cal.getBoundingClientRect = () => ({ left: 0, top: 0, width: 216, height: 123, right: 216, bottom: 123 });
  fire(cal, 'click', { clientX: 16.2 + c * 30.6, clientY: 15 + (r + 0.5) * 26.8 });
}

beforeEach(() => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW });
  wide = false;
  noteServerNow(undefined);
  pickDay(null);
});
afterEach(() => mock.timers.reset());

test('every day with a record has the very same mark, and no other day has one', () => {
  const box = draw(), list = calendarDays(new Map(), NOW);
  const spot = (date: string): string => {
    const i = list.findIndex((d) => d.date === date);
    return markAt(16.2 + (i % 7) * 30.6, 15 + 26.8 * (Math.floor(i / 7) + 0.5));
  };
  const [past, today, ...more] = box.querySelectorAll('.a-day-mark');
  assert.equal(past!.getAttribute('d'), ['2026-11-30', '2026-12-09', '2026-12-24'].map(spot).join(''), 'all days before today in one path, in their places');
  assert.equal(today!.getAttribute('d'), DAY_MARK, 'today by itself: it is put down when Home is seen');
  assert.deepEqual(more, []);
  // each number once: white on a mark, quiet after today
  assert.deepEqual(numbers(box, 'a-on'), ['30', '9', '24']);
  assert.deepEqual(numbers(box, 'a-ahead'), ['26', '27']);
  assert.equal(numbers(box, '').length, 28 - 3 - 2 - 1);
  assert.deepEqual([box.querySelector('.a-now')!.className, box.querySelector('.a-now')!.textContent], ['a-now a-on', '25']);
});

test('today without a record has no mark', () => {
  const box = draw(RECS.slice(1));
  assert.equal(box.querySelectorAll('.a-day-mark').length, 1);
  assert.equal(box.querySelector('.a-now')!.className, 'a-now');
  assert.equal(draw([]).querySelectorAll('.a-day-mark').length, 0);
});

test('today is the day of the records, the picture that of the hour here', () => {
  // the server is 13 hours ahead: there it is Saturday evening already
  noteServerNow('2026-12-26 22:00', NOW);
  const box = draw([rec('2026-12-26 20:00')]);
  assert.deepEqual([box.querySelector('.a-now')!.className, box.querySelector('.a-now')!.textContent], ['a-now a-on', '26']);
  const pic = (b: FakeEl): string => b.querySelector('.a-days-art')!.querySelectorAll('path').map((p) => p.getAttribute('d')).join('');
  noteServerNow(undefined);
  assert.equal(pic(box), pic(draw()), 'nine o\'clock here: the morning picture');
  mock.timers.setTime(new Date(2026, 11, 25, 20).getTime());
  assert.notEqual(pic(draw()), pic(box));
});

test('a tap opens the sentence of a day, another tap closes it; on a page that is drawn again it is still open', () => {
  const box = draw(), line = say(box);
  tap(box, 3, 3);
  const open = say(box);
  assert.match(open, /24.*26.*81/, 'the date, the questions of both rounds, how many were right');
  assert.equal(say(draw()), open);
  tap(box, 3, 3);
  assert.equal(say(box), line);
  // midnight passes meanwhile: the sentence is about its day, not about its place
  tap(box, 4, 3);
  const friday = say(box);
  mock.timers.setTime(new Date(2026, 11, 28, 0, 1).getTime());
  const monday = draw();
  assert.equal(monday.querySelector('.a-now')!.textContent, '28');
  assert.equal(say(monday), friday);
  // four weeks later the day is gone from the calendar, and its sentence too
  mock.timers.setTime(new Date(2027, 0, 26, 9).getTime());
  assert.notEqual(say(draw()), friday);
});

test('a tap on a day to come, or beside the days, opens nothing', () => {
  const box = draw(), line = say(box);
  for (const [c, r] of [[5, 3], [6, 3], [2, -1], [2, 4], [7, 1]] as const) { tap(box, c, r); assert.equal(say(box), line, `${c} ${r}`); }
  assert.equal(say(draw(null)), '', 'the records are not read yet');
});

test('one picture stands beside the calendar: the wide one where utils/media.ts says there is room for it', () => {
  const art = (b: FakeEl): (string | null)[] => b.querySelector('.a-days-art')!.children.map((p) => p.getAttribute('viewBox'));
  asked.length = 0;
  const small = draw();
  assert.ok(asked.includes(WIDE_ART_MQ));
  assert.deepEqual([small.className, art(small)], ['days-box a-days', ['0 0 132 112']]);
  wide = true;
  const large = draw();
  assert.deepEqual([large.className, art(large)], ['days-box a-days a-wide', ['0 0 620 210']]);
});
