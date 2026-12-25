// The named media queries of the v1.0 layout (spec, "How to read it"). Every stylesheet repeats the PHONE query verbatim as
// `@media (max-width: 600px), (orientation: landscape) and (max-height: 500px) { /* PHONE */ … }`, so CSS and code agree on
// what a phone is. A query that is not here is asked for, not added on the side.

/** PHONE: portrait phones up to 600 px wide, and any short landscape screen (a phone turned sideways) */
export const PHONE_MQ = '(max-width: 600px), (orientation: landscape) and (max-height: 500px)';

/** A phone turned sideways: little height, so fixed bars and boxes get smaller */
export const SHORT_LANDSCAPE_MQ = '(orientation: landscape) and (max-height: 500px)';

/** The practice / exam action bar sits under the AI+ panel, pinned to the bottom (spec 2.6): up to 880 px, or short landscape */
export const BAR_MQ = '(max-width: 880px), (orientation: landscape) and (max-height: 500px)';

/**
 * v3.9: beside Home's calendar there is room for the wide picture of the hour (art/days.ts): a tablet, also a small one held upright, or a wider window; not a phone held sideways.
 * Asked only by the script: the stylesheet goes by the class it sets, and main.ts draws Home again when the answer changes
 */
export const WIDE_ART_MQ = '(min-width: 700px) and (min-height: 481px)';

/** A touch screen as the main pointer */
export const TOUCH_MQ = '(pointer: coarse)';

/** v3.1: the page runs as an installed app (a Home Screen app, an installed web app) */
export const STANDALONE_MQ = '(display-mode: standalone)';

/**
 * v3.3: the display modes an installed Xexam can have (`minimal-ui` is still a browser window and does not count).
 * Not `fullscreen`: the manifest asks for `standalone`, and a plain tab in F11 / kiosk fullscreen reports `fullscreen` too.
 */
export const INSTALLED_MQ = '(display-mode: standalone), (display-mode: window-controls-overlay)';

/** Whether the media query matches now; false where `matchMedia` does not exist (node tests, very old browsers) */
export function matches(q: string): boolean {
  const mm = (globalThis as { matchMedia?: (query: string) => MediaQueryList }).matchMedia;
  return typeof mm === 'function' ? mm.call(globalThis, q).matches : false;
}

/** v3.3: the page runs as an installed app now: one of the app display modes, or the iOS `navigator.standalone` flag */
export function installedNow(): boolean {
  const nav = (globalThis as { navigator?: { standalone?: boolean } }).navigator;
  return matches(INSTALLED_MQ) || nav?.standalone === true;
}
