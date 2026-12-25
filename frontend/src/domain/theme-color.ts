// The browser bar colour (the `theme-color` metas of index.html, spec SH-6). index.html has two: one for a light system, one
// for a dark one (`media`). A forced theme must set both to its own colour, or the dark meta would win on a dark system
// while the page is forced light. No DOM, so it runs under `node --test`.

export const LIGHT_BAR = '#F6F8FA';
/** v3.9: the light page of the hand-written look is white paper (art/ink.css, --page) */
export const PAPER_BAR = '#FFFFFF';
export const DARK_BAR = '#000000';

let light = LIGHT_BAR;
/** Which look is shown (components/hand-mode.ts) */
export const setPaper = (hand: boolean): void => { light = hand ? PAPER_BAR : LIGHT_BAR; };

export type ThemeChoice = 'system' | 'light' | 'dark';

/**
 * The colour for one `theme-color` meta. `media` is its media attribute: "follow system" gives each meta its own colour back
 * (the light one light, the one for a dark system dark); a meta without media follows the current system theme instead.
 */
export function barColor(theme: ThemeChoice, media: string | null, systemDark: boolean): string {
  if (theme === 'dark') return DARK_BAR;
  if (theme === 'light') return light;
  if (media && /dark/.test(media)) return DARK_BAR;
  if (media && /light/.test(media)) return light;
  return systemDark ? DARK_BAR : light;
}

/** Whether a saved choice is drawn dark right now ("system" shows what the system asks for). */
export function drawnDark(theme: ThemeChoice, systemDark: boolean): boolean {
  return theme === 'dark' || (theme === 'system' && systemDark);
}

/** What one press of the top-bar toggle saves: the opposite of what is on screen, always a fixed value. */
export function toggledTheme(theme: ThemeChoice, systemDark: boolean): 'light' | 'dark' {
  return drawnDark(theme, systemDark) ? 'light' : 'dark';
}

/**
 * v3.9, the key on the sign-in page: what is left to save once somebody has signed in. `own`: the theme before the first press. Back at the
 * look one came from it is nothing (null), so a theme that follows the system goes on following it.
 */
export function themeToKeep(own: ThemeChoice, systemDark: boolean, next: 'light' | 'dark'): 'light' | 'dark' | null {
  return drawnDark(own, systemDark) === (next === 'dark') ? null : next;
}
