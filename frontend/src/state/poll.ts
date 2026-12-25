// v3.8: when the page asks the server for news (what this account did on another device) without a page change: the window is
// focused, the network is back, and every 20 s while the page is on screen and somebody is there. After 20 minutes without any
// input (moving the mouse counts) it only listens, once a minute: a computer left open must not go on showing as unfinished what was
// finished on the phone. Those questions are no activity for the server, so an open page never keeps a sign-in alive. After half a day
// it stops. The next input asks at once and starts it again.
export const POLL_MS = 20_000;
export const POLL_IDLE_MS = 20 * 60_000;
export const POLL_SLOW_MS = 60_000;
export const POLL_STOP_MS = 12 * 3_600_000;
/** The regular call came this late: the computer was asleep */
const SLEPT_MS = POLL_MS + 70_000;
/** Pages that show what another device may change meanwhile */
const PAGES: readonly string[] = ['home', 'study', 'quiz'];

/** How the next poll asks the server: not at all, as usual, or only listening (nobody has touched the page for a while) */
export type Poll = 'no' | 'ask' | 'listen';

/** `page`: the route, null when no page of the app is up (signed out, loading); `sinceMs`: since the last question */
export function pollDue(o: { page: string | null; hidden: boolean; idleMs: number; sinceMs: number }): Poll {
  if (o.page == null || !PAGES.includes(o.page) || o.hidden || o.idleMs >= POLL_STOP_MS) return 'no';
  if (o.idleMs < POLL_IDLE_MS) return 'ask';
  // (a second less: the regular call is never exactly on time)
  return o.sinceMs >= POLL_SLOW_MS - 1000 ? 'listen' : 'no';
}

export interface NewsHost {
  page(): string | null;
  /** Asks the server (nothing when it is being asked already). `listen`: nobody is here, so nothing is told to it, not even the clock */
  check(listen: boolean): void;
  /** The network is back: asks the server, after a question that is still on its way */
  online(): void;
  /** The window got the focus: the person is back (this asks the server too) */
  focus(): void;
  /** The computer slept since about `at` without a word from the browser: the person is back (this asks the server too) */
  slept(at: number): void;
}

const INPUTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

/** Called once at the start of the app */
export function watchForNews(host: NewsHost): void {
  let last = Date.now();
  let asked = last;
  const ask = (): void => {
    const now = Date.now();
    const how = pollDue({ page: host.page(), hidden: document.visibilityState === 'hidden', idleMs: now - last, sinceMs: now - asked });
    if (how === 'no') return;
    asked = now;
    host.check(how === 'listen');
  };
  let beat = Date.now();
  const id = window.setInterval(() => {
    const before = beat;
    beat = Date.now();
    // (a hidden page is called once a minute; that it is shown again is told by the browser)
    if (beat - before > SLEPT_MS && document.visibilityState !== 'hidden' && host.page() != null) host.slept(before);
    else ask();
  }, POLL_MS);
  // (node: the tests must be able to end)
  (id as unknown as { unref?: () => void }).unref?.();
  const input = (): void => {
    const idle = Date.now() - last >= POLL_IDLE_MS;
    last = Date.now();
    if (idle) ask();
  };
  for (const type of INPUTS) window.addEventListener(type, input, { capture: true, passive: true });
  window.addEventListener('focus', () => {
    if (host.page() == null) return;
    last = Date.now();
    host.focus();
  });
  window.addEventListener('online', () => {
    if (host.page() != null) host.online();
  });
}
