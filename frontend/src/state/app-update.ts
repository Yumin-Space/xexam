// v3.8: an open page notices that the server was upgraded. The installed app stays in memory for days, so the old script would go
// on talking to a new server, and its page parts (hashed files) are gone. What counts is the entry script that index.html
// names now: another one than the running one = a new app is there. The version of the server alone does not say so (the page and
// the server are separate images), it only tells when to look.
//   · the page is loaded again by itself only when the person has just come back to it and nothing can be lost, or when they
//     asked for the new version (the tapped notification) or a part of the old one is missing; at most once per new script;
//   · otherwise a quiet line with a reload button stands above the page (never in the quiz or over a result).
import type { Route } from '../router.ts';
import { S } from './store.ts';
import { unsentResults } from './unsent-results.ts';

/** `back`: the person came back to the page; `needed`: the new version was asked for, or the old one lacks a file; `seen`: anything else */
export type UpdateCause = 'back' | 'needed' | 'seen';

/** What is going on in the page when the answer is there */
export interface PageBusy {
  route: Route['name'];
  /** a dialog, typed text, an upload, a running answer, a result that is not saved, ... */
  busy: boolean;
  /** the person already uses the page: it was touched since they came back to it, or they came back a while ago */
  inUse: boolean;
}

/** Pages that look the same after a reload */
const PLAIN: readonly string[] = ['home', 'records', 'record', 'wrong', 'settings', 'about'];
/** Pages whose content is gone after a reload: no reload, and no line either */
const NEVER: readonly string[] = ['quiz', 'result'];

/** The path of the entry script an index.html names; null for anything else (a sign-in page of a proxy, the dev server) */
export function entryScript(html: string): string | null {
  for (const tag of html.match(/<script\b[^>]*>/g) ?? []) {
    const src = /\stype="module"/.test(tag) ? /\ssrc="(\/assets\/index-[\w-]+\.js)"/.exec(tag)?.[1] : undefined;
    if (src) return src;
  }
  return null;
}

/** What to do about the script index.html names now. `tried`: the script this browser tab was already reloaded for */
export function updateStep(running: string | null, latest: string | null, tried: string | null, cause: UpdateCause, page: PageBusy): 'none' | 'offer' | 'reload' {
  if (!running || !latest || running === latest) return 'none';
  if (tried === latest || page.busy || NEVER.includes(page.route)) return 'offer';
  if (cause === 'needed') return 'reload';
  return cause === 'back' && !page.inUse && PLAIN.includes(page.route) ? 'reload' : 'offer';
}

const TRIED_KEY = 'xexam.reloadedFor.v1';
/** How often index.html is read while the server says another version than at the start, and at all when the person comes back */
const ASK_MS = 60_000;
const ASK_BACK_MS = 10 * 60_000;
/** Later than this after the person came back a reload would interrupt their reading (a slow answer, or the network that returned) */
const JUST_BACK_MS = 10_000;

let running: string | null = null;
let startVersion = '';
let askedAt = 0;
/** Why index.html is being read just now */
let asking: UpdateCause | null = null;
/** The person looks at the page, and when they last came back to it (0 = not since the page was loaded) */
let here = true;
let backAt = 0;
let touchedAt = 0;
let offered = false;
/** The person closed the line and did not leave the page since */
let closed = false;
let redraw: () => void = () => {};
const holds: Array<() => boolean> = [];

/** A part of the app that would lose something in a reload says so while it is busy (main.ts registers them) */
export function holdReload(isBusy: () => boolean): void {
  holds.push(isBusy);
}

/** Text the person typed (a search, a form) or a focused text field */
function typedText(): boolean {
  const text = 'textarea, input:not([type]), input:is([type="text"], [type="search"], [type="password"], [type="email"], [type="url"], [type="number"])';
  return Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(text)).some((f) => f.value !== '' || f === document.activeElement);
}

function pageBusy(): PageBusy {
  const busy = S.phase !== 'ready' || S.authView != null || S.navOpen || (S.cfg.selected?.size ?? 0) > 0
    || (S.result?.unsaved != null && S.result.unsaved.state !== 'saved') || unsentResults().length > 0
    || document.querySelector('dialog[open]') != null || typedText() || holds.some((busyNow) => busyNow());
  return { route: S.route.name, busy, inUse: touchedAt >= backAt || Date.now() - backAt > JUST_BACK_MS };
}

function readTried(): string | null | undefined {
  try {
    return sessionStorage.getItem(TRIED_KEY);
  } catch {
    return undefined;
  }
}

/** Remembers the script a reload is for; false = it cannot be remembered, so no reload by itself (it could go on for ever) */
function noteTried(script: string): boolean {
  try {
    sessionStorage.setItem(TRIED_KEY, script);
    return sessionStorage.getItem(TRIED_KEY) === script;
  } catch {
    return false;
  }
}

async function latestScript(): Promise<string | null> {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), 15_000);
  try {
    const r = await fetch('/index.html', { cache: 'no-cache', credentials: 'same-origin', signal: stop.signal });
    return r.ok ? entryScript(await r.text()) : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Reads index.html and reloads or offers the reload when it names another script. Never fails. `version`: what the server says it
 * runs; while the page is still the newest one there is, that is the version to show.
 */
export async function checkAppUpdate(cause: UpdateCause, version?: string): Promise<void> {
  if (!running) return;
  if (asking) {
    // The new version was asked for while a check runs: that one answers it
    if (cause === 'needed') asking = cause;
    return;
  }
  asking = cause;
  askedAt = Date.now();
  const latest = await latestScript();
  const why = asking;
  asking = null;
  const tried = readTried();
  const step = updateStep(running, latest, tried ?? null, why, pageBusy());
  if (step === 'none') {
    if (latest && version) S.info = { ...S.info, version };
    return;
  }
  if (step === 'reload' && latest && tried !== undefined && noteTried(latest)) {
    window.location.reload();
    return;
  }
  if (offered || (closed && why !== 'needed')) return;
  offered = true;
  redraw();
}

/** Called with every answer about the session: `version` is the one the server runs (an older server does not say it) */
export function noteServerVersion(version: string | undefined, back: boolean): void {
  startVersion ||= S.info.version || version || '';
  // (a closed line stays closed: nothing to look for until the person comes back)
  if (closed) return;
  const other = !!version && version !== startVersion;
  if (Date.now() - askedAt >= (other ? ASK_MS : ASK_BACK_MS) && (other || back)) void checkAppUpdate(back ? 'back' : 'seen', version);
}

/** Once at the start (main.ts). `draw` draws the page again */
export function installAppUpdate(draw: () => void): void {
  redraw = draw;
  running = entryScript(document.querySelector('script[type="module"][src]')?.outerHTML ?? '');
  askedAt = Date.now();
  const touch = (): void => { touchedAt = Date.now(); };
  for (const type of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(type, touch, { capture: true, passive: true });
  // When the person came back is noted at once: the answers about the session and index.html come later, a tap may be faster
  const look = (now: boolean): void => {
    if (now && !here) {
      backAt = Date.now();
      closed = false;
    }
    here = now;
  };
  here = document.visibilityState === 'visible';
  document.addEventListener('visibilitychange', () => look(document.visibilityState === 'visible'));
  window.addEventListener('blur', () => look(false));
  window.addEventListener('focus', () => look(true));
  // A page part of the old version is gone from the server (Vite reports every import() that fails)
  window.addEventListener('vite:preloadError', () => void checkAppUpdate('needed'));
}

/** Whether the line with the reload button shows on this page */
export const updateOffered = (): boolean => offered && !NEVER.includes(S.route.name);

/** The person closed the line: it comes back the next time they return to the page */
export function closeUpdateOffer(): void {
  offered = false;
  closed = true;
  askedAt = 0;
  redraw();
}
