// v3.3: how the app navigates, decided once at boot. `tab` = a browser tab (today's history behaviour, unchanged); `app` = an
// installed app with one history entry (every move is a replace). `navPlatform()` says which kind of app: the back handling
// differs (iOS: app-made edge swipe, Android: CloseWatcher stack, desktop: keys / mouse). No localStorage / URL override; the
// only switch is the walk-only global `__XEXAM_NAV_FORCE__`, read once.
import { platformOf } from '../domain/push-env.ts';
import { installedNow, INSTALLED_MQ } from './media.ts';

export type NavMode = 'tab' | 'app';
export type NavPlatform = 'ios' | 'android' | 'desktop';
export type NavForce = NavPlatform | 'tab';

export interface NavInputs {
  /** `installedNow()` */
  installed: boolean;
  ua: string;
  maxTouchPoints: number;
  /** `'CloseWatcher' in window` */
  closeWatcher: boolean;
  /** the walk-only force value, unchecked */
  force?: unknown;
}
export interface NavDecision { mode: NavMode; platform: NavPlatform }

const FORCES: readonly string[] = ['ios', 'android', 'desktop', 'tab'];

/** Pure: the nav mode and platform. A garbage force is ignored; a valid one forces installed and the platform. */
export function decideNav(i: NavInputs): NavDecision {
  const p = platformOf(i.ua, i.maxTouchPoints);
  const real: NavPlatform = p === 'ios' || p === 'android' ? p : 'desktop';
  if (typeof i.force === 'string' && FORCES.includes(i.force)) {
    if (i.force === 'tab') return { mode: 'tab', platform: real };
    const f = i.force as NavPlatform;
    // a forced Android app still needs `CloseWatcher`, like a real one
    return { mode: f === 'android' && !i.closeWatcher ? 'tab' : 'app', platform: f };
  }
  if (!i.installed) return { mode: 'tab', platform: real };
  // an installed Android app without `CloseWatcher` has no way to take the back press: it stays as today
  if (real === 'android' && !i.closeWatcher) return { mode: 'tab', platform: real };
  return { mode: 'app', platform: real };
}

let decided: NavDecision | null = null;

function decideNow(): NavDecision {
  const g = globalThis as { navigator?: { userAgent?: string; maxTouchPoints?: number }; __XEXAM_NAV_FORCE__?: unknown };
  return decideNav({
    installed: installedNow(), ua: g.navigator?.userAgent ?? '', maxTouchPoints: g.navigator?.maxTouchPoints ?? 0,
    closeWatcher: 'CloseWatcher' in globalThis, force: g.__XEXAM_NAV_FORCE__,
  });
}

/** The nav mode, decided on the first call and kept until reload */
export function navMode(): NavMode { return (decided ??= decideNow()).mode; }
export function navPlatform(): NavPlatform { return (decided ??= decideNow()).platform; }
/** `app` mode on this platform */
export const isAppMode = (platform?: NavPlatform): boolean => navMode() === 'app' && (platform == null || navPlatform() === platform);

/** Test hook: forget the decision */
export function resetNavModeForTest(): void { decided = null; }

/**
 * Call once at boot: sets `html[data-nav-mode]` (fixed now) and `html.installed` (follows the media query live, CSS only;
 * a forced mode pins it). Returns false where there is no document.
 */
export function initAppMode(): boolean {
  const root = (globalThis as { document?: Document }).document?.documentElement;
  if (!root) return false;
  const d = (decided ??= decideNow());
  root.setAttribute('data-nav-mode', d.mode === 'app' ? `app-${d.platform}` : 'tab');
  const forced = (globalThis as { __XEXAM_NAV_FORCE__?: unknown }).__XEXAM_NAV_FORCE__;
  if (typeof forced === 'string' && FORCES.includes(forced)) {
    root.classList.toggle('installed', forced !== 'tab');
    return true;
  }
  const sync = (): void => { root.classList.toggle('installed', installedNow()); };
  sync();
  const mm = (globalThis as { matchMedia?: (q: string) => MediaQueryList }).matchMedia;
  if (typeof mm === 'function') mm.call(globalThis, INSTALLED_MQ).addEventListener?.('change', sync);
  return true;
}
