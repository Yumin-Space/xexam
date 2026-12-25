// Back core of the installed-app modes: fake CloseWatcher (spec groups), fake location / history / window / document.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { parseHash, routeHash, type Route } from '../router.ts';
import { resetNavModeForTest } from '../utils/app-mode.ts';
import {
  backAction, docIdForTest, goHash, installAppNav, noteBackState, noteUrl, registerBackLayer, resetAppBackForTest, seenForeignForTest,
  syncBack, whenRouteApplied,
} from './app-back.ts';
import type { BackHost } from './app-back.ts';

// --- fakes ------------------------------------------------------------------------------------------------------------------

interface Ev {
  type: string; defaultPrevented: boolean; stopped: boolean; target?: unknown; cancelable: boolean;
  [k: string]: unknown;
  preventDefault(): void; stopImmediatePropagation(): void;
}
const mkEv = (type: string, extra: Record<string, unknown> = {}): Ev => ({
  type, defaultPrevented: false, stopped: false, cancelable: true,
  preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() { this.stopped = true; }, ...extra,
});

class Bus {
  ls: Array<{ type: string; fn: (e: Ev) => void }> = [];
  addEventListener(type: string, fn: (e: Ev) => void): void { this.ls.push({ type, fn }); }
  removeEventListener(type: string, fn: (e: Ev) => void): void { this.ls = this.ls.filter((l) => !(l.type === type && l.fn === fn)); }
  emit(e: Ev): Ev {
    for (const l of [...this.ls]) { if (l.type === e.type) l.fn(e); if (e.stopped) break; }
    return e;
  }
  count(type: string): number { return this.ls.filter((l) => l.type === type).length; }
}

/**
 * The HTML spec's close watcher manager: `allowed` groups start at 1; a user activation adds one group only when a watcher
 * was made since the last one counted ("next user interaction allows a new group"); a new watcher opens a group while
 * groups < allowed, else joins the last group; a processed close request closes the newest group and lowers `allowed` by one
 * (never below 1); `destroy` drops a watcher (empty groups go) without changing `allowed`.
 */
class FakeCloseWatcher {
  static groups: FakeCloseWatcher[][] = [];
  static allowed = 1;
  static nextAllows = true;
  static created = 0;
  static reset(): void { FakeCloseWatcher.groups = []; FakeCloseWatcher.allowed = 1; FakeCloseWatcher.nextAllows = true; FakeCloseWatcher.created = 0; }
  /** a user activation */
  static activate(): void {
    if (!FakeCloseWatcher.nextAllows) return;
    FakeCloseWatcher.allowed++;
    FakeCloseWatcher.nextAllows = false;
  }
  /** the system back: closes the newest group (every watcher in it gets `close`, newest first, each its own event) */
  static press(before?: () => void): number {
    const g = FakeCloseWatcher.groups.pop();
    if (!g) return 0;
    before?.();
    for (const w of [...g].reverse()) { w.dead = true; w.onclose?.({}); }
    if (FakeCloseWatcher.allowed > 1) FakeCloseWatcher.allowed--;
    return g.length;
  }
  static total(): number { return FakeCloseWatcher.groups.reduce((n, g) => n + g.length, 0); }
  onclose: ((e: unknown) => void) | null = null;
  dead = false;
  constructor() {
    FakeCloseWatcher.created++;
    const gs = FakeCloseWatcher.groups;
    if (gs.length < FakeCloseWatcher.allowed) gs.push([this]); else gs[gs.length - 1]!.push(this);
    FakeCloseWatcher.nextAllows = true;
  }
  destroy(): void {
    this.dead = true;
    for (const g of FakeCloseWatcher.groups) { const i = g.indexOf(this); if (i >= 0) g.splice(i, 1); }
    FakeCloseWatcher.groups = FakeCloseWatcher.groups.filter((g) => g.length > 0);
  }
}

interface Env {
  win: Bus; doc: Bus; attrs: Map<string, string>; dialogs: Array<{ cls: string; closed: number }>;
  loc: { hash: string; replace(h: string): void };
  hist: { length: number; replaced: Array<string>; replaceState(s: unknown, t: string, u: string): void };
  replaces: string[]; active: { isActive: boolean };
}
let env: Env;
let st: { route: Route; ready: boolean; auth: boolean; gate: boolean; went: Route[]; left: number; urls: Array<string | undefined> };
let host: BackHost;

const g = globalThis as Record<string, unknown>;
const saved: Record<string, PropertyDescriptor | undefined> = {};
function setG(k: string, v: unknown): void {
  if (!(k in saved)) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
}

function setup(force: 'android' | 'desktop' | 'ios' | 'tab', opts: { hist?: number; mac?: boolean } = {}): void {
  FakeCloseWatcher.reset();
  const win = new Bus();
  const doc = new Bus();
  const attrs = new Map<string, string>();
  const dialogs: Env['dialogs'] = [];
  const replaces: string[] = [];
  const loc = {
    hash: '#/',
    replace(h: string) {
      replaces.push(h);
      loc.hash = h;
      setTimeout(() => { win.emit(mkEv('popstate')); win.emit(mkEv('hashchange', { newURL: `http://x/${h}` })); }, 0);
    },
  };
  const hist = { length: opts.hist ?? 1, replaced: [] as string[], replaceState(_s: unknown, _t: string, u: string) { hist.replaced.push(u); loc.hash = u; } };
  const active = { isActive: false };
  env = { win, doc, attrs, dialogs, loc, hist, replaces, active };
  setG('window', win);
  setG('document', Object.assign(doc, {
    documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v), classList: { toggle() {} } },
    querySelectorAll: () => dialogs.filter((d) => d.closed === 0).map((d) => ({
      classList: { contains: (c: string) => c === d.cls },
      requestClose: () => { d.closed++; },
    })),
  }));
  setG('location', loc);
  setG('history', hist);
  setG('navigator', { userAgent: opts.mac ? 'Macintosh' : 'x', platform: opts.mac ? 'MacIntel' : 'Win32', maxTouchPoints: 0, userActivation: active });
  setG('CloseWatcher', FakeCloseWatcher);
  setG('__XEXAM_NAV_FORCE__', force);
  setG('innerWidth', 400);
  resetNavModeForTest();
  st = { route: { name: 'home' }, ready: true, auth: false, gate: false, went: [], left: 0, urls: [] };
  host = {
    route: () => st.route, ready: () => st.ready, authView: () => st.auth, gate: () => st.gate,
    go: (r, o) => { st.went.push(r); st.urls.push(o?.url); goHash(o?.url ?? routeHash(r)); },
    leaveQuiz: () => { st.left++; goHash('#/study'); },
  };
}

/** The app's router, as in actions.ts: a hashchange that reaches it sets the route and renders (end-of-render hook) */
function installRouter(): void {
  env.win.addEventListener('hashchange', () => { st.route = parseHash(env.loc.hash); noteBackState(); });
}
/** installAppNav (its guard listens first, as in main.ts) plus the router */
function install(): boolean {
  const r = installAppNav(host);
  installRouter();
  return r;
}
const tap = (): void => { FakeCloseWatcher.activate(); env.active.isActive = true; env.doc.emit(mkEv('click')); };
/** Lets the queued tasks run (the back batch, then the replace events it causes): a few timer turns */
const flush = async (): Promise<void> => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 1)); };

beforeEach(() => { resetAppBackForTest(); });
afterEach(async () => {
  await flush(); // no queued event of this test reaches the next one
  resetAppBackForTest();
  for (const [k, d] of Object.entries(saved)) { if (d) Object.defineProperty(globalThis, k, d); else delete g[k]; }
  for (const k of Object.keys(saved)) delete saved[k];
  resetNavModeForTest();
});

// --- tests ------------------------------------------------------------------------------------------------------------------

test('tab mode installs nothing and goHash sets the hash', () => {
  setup('tab');
  assert.equal(installAppNav(host), false);
  assert.equal(env.win.count('popstate'), 0);
  goHash('#/records');
  assert.equal(env.loc.hash, '#/records');
  assert.deepEqual(env.replaces, []);
});

test('goHash replaces in app mode and skips the same hash', async () => {
  setup('desktop');
  install();
  goHash('#/records');
  assert.deepEqual(env.replaces, ['#/records']);
  goHash('#/records');
  assert.equal(env.replaces.length, 1);
  await flush();
  assert.equal(st.route.name, 'records');
  assert.equal(seenForeignForTest(), false);
});

test('two moves before their events: neither is taken for a foreign entry', async () => {
  setup('desktop');
  install();
  goHash('#/records');
  goHash('#/records/7');
  await flush();
  assert.equal(seenForeignForTest(), false);
  assert.deepEqual(env.hist.replaced, []);
  assert.deepEqual(st.route, { name: 'record', id: 7 });
});

test('tab mode: goHash with replace replaces the entry (leaving the quiz)', () => {
  setup('tab');
  installAppNav(host);
  goHash('#/study', { replace: true });
  assert.deepEqual(env.replaces, ['#/study']);
});

test('android: depth 0 -> 2 -> 1 creates and destroys watchers: the free group plus one per activation', () => {
  setup('android');
  install();
  assert.equal(FakeCloseWatcher.total(), 0);
  assert.equal(env.attrs.get('data-back-depth'), '0');
  tap();
  st.route = { name: 'record', id: 5 }; // depth 2
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 2); // the free group, and the one this activation allows
  assert.equal(FakeCloseWatcher.groups.length, 2); // each its own group (the spec allowed two)
  noteBackState();
  assert.equal(FakeCloseWatcher.created, 2);
  assert.equal(env.attrs.get('data-back-depth'), '2');
  st.route = { name: 'records' }; // depth 1
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 1);
  st.route = { name: 'home' };
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 0);
});

test('android: without an activation only the free first group is made', () => {
  setup('android');
  install();
  st.route = { name: 'userRecord', user: 3, id: 9 }; // depth 3
  noteBackState();
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 1);
  assert.equal(FakeCloseWatcher.created, 1);
});

test('android: a grouped batch of 3 is one level up, then it is topped up', async () => {
  setup('android');
  install();
  st.route = { name: 'userRecord', user: 3, id: 9 };
  noteBackState();
  // three watchers end up in one group (all made without a new activation allowance)
  env.active.isActive = true;
  usedReset();
  FakeCloseWatcher.allowed = 1;
  noteBackState();
  usedReset();
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 3);
  const grouped = FakeCloseWatcher.press();
  await flush();
  assert.equal(grouped, 3);
  assert.deepEqual(st.went, [{ name: 'userRecords', user: 3 }]); // one level, not grouped-count levels
});

function usedReset(): void { env.doc.emit(mkEv('keydown')); }

test('android: quiz from Home (+2 in one tap) -> one back -> Exam & practice, saved once', async () => {
  setup('android');
  install();
  tap();
  st.route = { name: 'quiz' }; // depth 2 in one tap
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 2);
  FakeCloseWatcher.press();
  await flush();
  assert.equal(st.left, 1);
  assert.equal(st.route.name, 'study');
  assert.deepEqual(st.went, []);
  assert.equal(FakeCloseWatcher.total(), 1); // depth 1: the first watcher is still there
  FakeCloseWatcher.press();
  await flush();
  assert.deepEqual(st.went, [{ name: 'home' }]);
});

test('android: a press that also closed a modal dialog (grouped with ours) moves nothing more', async () => {
  setup('android');
  install();
  tap();
  st.route = { name: 'record', id: 5 };
  noteBackState();
  // the dialog's own watcher joined our newest group: the press cancels the dialog, then closes our watcher
  const dlg = { tagName: 'DIALOG' };
  FakeCloseWatcher.press(() => { env.doc.emit(mkEv('cancel', { target: dlg })); env.doc.emit(mkEv('close', { target: dlg })); });
  await flush();
  assert.deepEqual(st.went, []);
  assert.equal(st.route.name, 'record');
});

test('android: cold start at depth 3 -> three presses: userRecords, users, Home, then none left', async () => {
  setup('android');
  st.route = { name: 'userRecord', user: 7, id: 1 };
  env.loc.hash = '#/users/7/records/1';
  install();
  assert.equal(FakeCloseWatcher.total(), 1);
  FakeCloseWatcher.press(); await flush();
  assert.deepEqual(st.route, { name: 'userRecords', user: 7 });
  FakeCloseWatcher.press(); await flush();
  FakeCloseWatcher.press(); await flush();
  assert.deepEqual(st.went, [{ name: 'userRecords', user: 7 }, { name: 'users' }, { name: 'home' }]);
  assert.equal(st.route.name, 'home');
  assert.equal(FakeCloseWatcher.total(), 0);
  assert.equal(FakeCloseWatcher.press(), 0); // Home: the system closes the app
});

test('android: a layer closes before the page goes up; layers count in the depth', async () => {
  setup('android');
  install();
  let open = false;
  registerBackLayer({ id: 'menu', isOpen: () => open, close: () => { open = false; noteBackState(); } });
  tap();
  open = true;
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 1);
  FakeCloseWatcher.press(); await flush();
  assert.equal(open, false);
  assert.deepEqual(st.went, []);
  assert.equal(FakeCloseWatcher.total(), 0);
});

test('android: depth is 0 while not ready, in sign-in views and behind the gate', () => {
  setup('android');
  install();
  st.route = { name: 'record', id: 1 };
  st.ready = false;
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 0);
  st.ready = true; st.auth = true;
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 0);
  st.auth = false; st.gate = true;
  noteBackState();
  assert.equal(FakeCloseWatcher.total(), 0);
});

test('syncBack(depth) overrides the computed depth', () => {
  setup('android');
  install();
  syncBack(1);
  assert.equal(FakeCloseWatcher.total(), 1);
  syncBack(0);
  assert.equal(FakeCloseWatcher.total(), 0);
});

test('a top dialog is closed first (requestClose), a viewer at chat level goes to the list', () => {
  setup('desktop');
  install();
  st.route = { name: 'record', id: 1 };
  env.dialogs.push({ cls: 'dlg', closed: 0 });
  assert.equal(backAction(), true);
  assert.equal(env.dialogs[0]!.closed, 1);
  assert.deepEqual(st.went, []);
  let chat = true;
  registerBackLayer({ id: 'viewerChat', isOpen: () => chat, close: () => { chat = false; } });
  env.dialogs.push({ cls: 'dlg-viewer', closed: 0 });
  backAction();
  assert.equal(chat, false);
  assert.equal(env.dialogs[1]!.closed, 0);
  backAction();
  assert.equal(env.dialogs[1]!.closed, 1);
});

test('foreign popstate / hashchange: the URL is restored, propagation stopped, no render', async () => {
  setup('desktop');
  let rendered = 0;
  install();
  env.win.addEventListener('popstate', () => { rendered++; });
  env.win.addEventListener('hashchange', () => { rendered++; });
  goHash('#/records'); // own: both events reach the app's listeners
  await flush();
  assert.equal(rendered, 2);
  noteBackState(); // ownUrl = '#/records'
  rendered = 0;
  env.loc.hash = '#/legacy';
  const p = env.win.emit(mkEv('popstate'));
  assert.equal(p.stopped, true);
  assert.deepEqual(env.hist.replaced, ['#/records']);
  assert.equal(env.loc.hash, '#/records');
  env.loc.hash = '#/legacy2';
  const h = env.win.emit(mkEv('hashchange', { newURL: 'http://x/#/legacy2' }));
  assert.equal(h.stopped, true);
  assert.equal(rendered, 0);
  assert.equal(seenForeignForTest(), true);
});

test('noteUrl follows an own replaceState', () => {
  setup('desktop');
  install();
  env.loc.hash = '#/users?tab=ai';
  noteUrl();
  env.loc.hash = '#/x';
  env.win.emit(mkEv('popstate'));
  assert.deepEqual(env.hist.replaced, ['#/users?tab=ai']);
});

test('link interceptor: plain in-app links navigate (query kept); modified clicks are left alone', () => {
  setup('ios');
  install();
  const a = (href: string, attrs: Record<string, string> = {}): unknown => ({
    closest: () => ({ getAttribute: (k: string) => (k === 'href' ? href : attrs[k] ?? null), hasAttribute: (k: string) => k in attrs }),
  });
  const e1 = env.doc.emit(mkEv('click', { target: a('#/users?tab=ai'), button: 0 }));
  assert.equal(e1.defaultPrevented, true);
  assert.deepEqual(st.went, [{ name: 'users' }]);
  assert.equal(st.urls[0], '#/users?tab=ai');
  const e2 = env.doc.emit(mkEv('click', { target: a('#/records'), button: 0, ctrlKey: true }));
  assert.equal(e2.defaultPrevented, false);
  const e3 = env.doc.emit(mkEv('click', { target: a('#/records', { target: '_blank' }), button: 0 }));
  assert.equal(e3.defaultPrevented, false);
  const e4 = env.doc.emit(mkEv('click', { target: { closest: () => null }, button: 0 }));
  assert.equal(e4.defaultPrevented, false);
  assert.equal(st.went.length, 1);
});

test('desktop keys: back goes up, editable / repeat ignored, mac needs Cmd+[, forward swallowed', async () => {
  setup('desktop');
  install();
  env.loc.hash = '#/records';
  st.route = { name: 'records' };
  const key = (extra: Record<string, unknown>): Ev => env.doc.emit(mkEv('keydown', { altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, repeat: false, target: {}, ...extra }));
  const k1 = key({ key: 'ArrowLeft', altKey: true });
  assert.equal(k1.defaultPrevented, true);
  assert.deepEqual(st.went, [{ name: 'home' }]);
  await flush();
  env.loc.hash = '#/records';
  st.route = { name: 'records' };
  key({ key: 'ArrowLeft', altKey: true, target: { tagName: 'INPUT' } });
  key({ key: 'ArrowLeft', altKey: true, repeat: true });
  assert.equal(st.went.length, 1);
  const fw = key({ key: 'ArrowRight', altKey: true });
  assert.equal(fw.defaultPrevented, true);
  assert.equal(st.went.length, 1);
  const bk = key({ key: 'BrowserBack' });
  assert.equal(bk.defaultPrevented, true);
  assert.equal(st.went.length, 2);
  await flush();
  const m4 = env.doc.emit(mkEv('mouseup', { button: 3 }));
  assert.equal(m4.defaultPrevented, true);
  assert.equal(st.went.length, 2); // Home after BrowserBack: mouse back goes nowhere
  const m5 = env.doc.emit(mkEv('mouseup', { button: 4 }));
  assert.equal(m5.defaultPrevented, true);
});

test('desktop on a Mac: Option+Left is word-left (untouched), Cmd+[ goes back', () => {
  setup('desktop', { mac: true });
  install();
  st.route = { name: 'about' };
  const key = (extra: Record<string, unknown>): Ev => env.doc.emit(mkEv('keydown', { altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, repeat: false, target: {}, ...extra }));
  assert.equal(key({ key: 'ArrowLeft', altKey: true }).defaultPrevented, false);
  assert.equal(key({ key: '[', metaKey: true }).defaultPrevented, true);
  assert.deepEqual(st.went, [{ name: 'home' }]);
  assert.equal(key({ key: ']', metaKey: true }).defaultPrevented, true);
});

test('desktop installs no watchers; android installs no key handlers', () => {
  setup('desktop');
  install();
  st.route = { name: 'record', id: 1 };
  noteBackState();
  assert.equal(FakeCloseWatcher.created, 0);
  resetAppBackForTest();
  setup('android');
  install();
  assert.equal(env.doc.count('mouseup'), 0);
});

test('ios: legacy entries at start turn the edge guard on; it blocks edge touches, not controls', () => {
  setup('ios', { hist: 3 });
  install();
  assert.equal(env.attrs.get('data-hist'), '3');
  assert.equal(env.attrs.has('data-edge-guard'), true);
  const touch = (x: number, onControl: boolean): Ev => env.doc.emit(mkEv('touchstart', {
    touches: [{ clientX: x }], target: { closest: () => (onControl ? {} : null) },
  }));
  assert.equal(touch(5, false).defaultPrevented, true);
  assert.equal(touch(5, true).defaultPrevented, false);
  assert.equal(touch(200, false).defaultPrevented, false);
  assert.equal(touch(395, false).defaultPrevented, true);
});

test('ios: no guard on a clean start; a foreign entry turns it on', () => {
  setup('ios');
  install();
  assert.equal(env.attrs.has('data-edge-guard'), false);
  assert.equal(env.doc.count('touchstart'), 0);
  env.loc.hash = '#/foreign';
  env.win.emit(mkEv('popstate'));
  assert.equal(env.attrs.has('data-edge-guard'), true);
  assert.equal(env.doc.count('touchstart'), 1);
});

test('whenRouteApplied resolves at the end of the next render (of the named route)', async () => {
  setup('desktop');
  install();
  let done = false;
  let named = false;
  void whenRouteApplied().then(() => { done = true; });
  void whenRouteApplied('records').then(() => { named = true; });
  await flush();
  assert.equal(done, false);
  noteBackState(); // a layer change on Home
  await flush();
  assert.equal(done, true);
  assert.equal(named, false);
  goHash('#/records');
  await flush();
  assert.equal(named, true);
});

// --- browser tab: the quiz entry -------------------------------------------------------------------------------------------

/** A browser tab's history for one document: `location.hash =` pushes, `replace` / `replaceState` replace, `go` traverses */
function tabHistory(start: string): { entries: Array<{ hash: string; state: unknown }>; at: () => number } {
  const entries: Array<{ hash: string; state: unknown }> = [{ hash: start, state: null }];
  let i = 0;
  const push = (hash: string, state: unknown): void => { entries.splice(i + 1); entries.push({ hash, state }); i++; };
  const loc = {
    get hash() { return entries[i]!.hash; },
    set hash(h: string) { push(h, null); },
    replace(h: string) { entries[i] = { hash: h, state: null }; },
  };
  const hist = {
    get state() { return entries[i]!.state; },
    get length() { return entries.length; },
    replaceState(s: unknown, _t: string, u?: string) { entries[i] = { hash: u ?? entries[i]!.hash, state: s }; },
    pushState(s: unknown, _t: string, u: string) { push(u, s); },
    go(n: number) { i = Math.max(0, Math.min(entries.length - 1, i + n)); },
  };
  setG('location', loc);
  setG('history', hist);
  return { entries, at: () => i };
}

test('tab mode: leaving a quiz pushed from Exam & practice goes back over its entry (the next Back leaves the page)', () => {
  setup('tab');
  const h = tabHistory('#/');
  goHash('#/study');
  goHash('#/quiz', { quiz: 'enter' });
  assert.deepEqual(h.entries[2], { hash: '#/quiz', state: { xqFrom: '#/study', xqDoc: docIdForTest() } });
  goHash('#/study', { replace: true, quiz: 'leave' });
  assert.equal(h.at(), 1);
  assert.equal(h.entries[h.at()]!.hash, '#/study');
  // no second Exam & practice entry: one Back reaches Home
  assert.equal(h.entries[h.at() - 1]!.hash, '#/');
});

test('tab mode: the answer sheet entry carries the mark; leaving from it goes back two entries', () => {
  setup('tab');
  const h = tabHistory('#/study');
  goHash('#/quiz', { quiz: 'enter' });
  const st0 = history.state as object;
  history.pushState({ ...st0, qzSheet: true }, '', location.hash); // as quiz-drawer openSheet
  goHash('#/study', { replace: true, quiz: 'leave' });
  assert.equal(h.at(), 0);
  assert.equal(location.hash, '#/study');
});

test('tab mode: a quiz started from a result page: the submit goes back to that result entry', () => {
  setup('tab');
  const h = tabHistory('#/study');
  goHash('#/result');
  goHash('#/quiz', { quiz: 'enter' });
  goHash('#/result', { replace: true, quiz: 'leave' });
  assert.deepEqual(h.entries.slice(0, h.at() + 1).map((e) => e.hash), ['#/study', '#/result']);
});

test('tab mode: a quiz from another page, a reload or a link replaces its entry', () => {
  setup('tab');
  // started from Home: Save and exit replaces the quiz entry with Exam & practice
  let h = tabHistory('#/');
  goHash('#/quiz', { quiz: 'enter' });
  goHash('#/study', { replace: true, quiz: 'leave' });
  assert.deepEqual(h.entries.map((e) => e.hash), ['#/', '#/study']);
  assert.equal(h.at(), 1);
  // marked by an earlier page load (a reload on the quiz): never walked back over
  h = tabHistory('#/study');
  location.hash = '#/quiz';
  history.replaceState({ xqFrom: '#/study', xqDoc: 'an-earlier-load' }, '');
  goHash('#/study', { replace: true, quiz: 'leave' });
  assert.deepEqual(h.entries.map((e) => e.hash), ['#/study', '#/study']);
  // a move that did not push (document still loading, history at its cap): no mark, so leaving replaces
  h = tabHistory('#/study');
  const loc = location as unknown as { hash: string; replace(x: string): void };
  Object.defineProperty(loc, 'hash', { configurable: true, get: () => h.entries[h.at()]!.hash, set: (x: string) => loc.replace(x) });
  goHash('#/quiz', { quiz: 'enter' });
  assert.equal(history.state, null);
  goHash('#/study', { replace: true, quiz: 'leave' });
  assert.deepEqual(h.entries.map((e) => e.hash), ['#/study']);
  // a deep link / push link: no mark
  h = tabHistory('#/quiz');
  goHash('#/study', { replace: true, quiz: 'leave' });
  assert.deepEqual(h.entries.map((e) => e.hash), ['#/study']);
  assert.equal(h.at(), 0);
});

test('app mode: the quiz options change nothing (every move replaces)', () => {
  setup('desktop');
  install();
  goHash('#/quiz', { quiz: 'enter' });
  goHash('#/study', { replace: true, quiz: 'leave' });
  assert.deepEqual(env.replaces, ['#/quiz', '#/study']);
  assert.deepEqual(env.hist.replaced, []);
});
