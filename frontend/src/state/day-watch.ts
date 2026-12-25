// v3.9: what a page says by the clock: "today" and "yesterday" (the greeting, the calendar, the days of the record list), and on Home the picture of
// the hour. A page may stay open for days, the app of a phone mostly does. When the clock has gone past what was drawn, the page is drawn
// again where it stands: when somebody comes back to it, and once a minute while it is on screen. As long as nothing changed that costs two dates
// and a comparison.
import { handMode } from '../components/hand-mode.ts';
import { dayKey, partOfDay } from '../domain/week.ts';
import { serverNow } from './server-clock.ts';
import { S } from './store.ts';

const MINUTE = 60_000;

/** The day of the records, and with Home's drawings the part of the day they show (that one by the clock of this device) */
const says = (): string => dayKey(serverNow()) + (S.route.name === 'home' && handMode() ? ` ${partOfDay(new Date().getHours())}` : '');
let drawn = '';

/** A page is drawn now (main.ts) */
export function noteDrawn(): void {
  drawn = says();
}

/** Called once at the start of the app. `redraw`: draws the page again in its place, now or as soon as no list is open */
export function watchDay(redraw: () => void): void {
  const look = (): void => {
    if (document.visibilityState === 'hidden' || says() === drawn) return;
    // (asked for once, also when the page has to wait or has nothing to do with the day)
    noteDrawn();
    redraw();
  };
  const id = window.setInterval(look, MINUTE);
  // (node: the tests must be able to end)
  (id as unknown as { unref?: () => void }).unref?.();
  document.addEventListener('visibilitychange', look);
  for (const back of ['pageshow', 'focus']) window.addEventListener(back, look);
}
