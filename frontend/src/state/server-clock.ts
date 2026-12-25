// The server's day. The records carry the server's local time ("2026-12-25 23:10"), so "today" has to come from the same clock: a browser in
// another time zone would count this evening's practice for yesterday or tomorrow. The regular check brings the time (`now` of
// GET /api/auth/state).

/** By how many minutes the server's clock on the wall is ahead of the browser's */
let ahead = 0;

/** The time as the server says it; without one (an older server, a text that is no time) the browser's clock counts */
export function noteServerNow(text: string | undefined, browser = new Date()): void {
  const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d)$/.exec(text ?? '');
  const minute = 60_000, [y, mo, d, h, mi] = (m ?? []).slice(1).map(Number);
  const diff = m ? Math.round((new Date(y!, mo! - 1, d, h, mi).getTime() - Math.floor(browser.getTime() / minute) * minute) / minute) : 0;
  // (the answer was on its way for a moment, and nobody's clock is quite right)
  ahead = Math.abs(diff) > 2 ? diff : 0;
}

/** Now, as the clock on the server's wall shows it */
export const serverNow = (browser = new Date()): Date => (ahead ? new Date(browser.getTime() + ahead * 60_000) : browser);
