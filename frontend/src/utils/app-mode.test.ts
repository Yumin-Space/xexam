import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideNav, initAppMode, resetNavModeForTest, type NavInputs } from './app-mode.ts';
import { installedNow, INSTALLED_MQ } from './media.ts';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Version/17.4 Mobile/15E148 Safari/604.1';
const IPAD_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36';
const inp = (o: Partial<NavInputs>): NavInputs => ({ installed: true, ua: WIN, maxTouchPoints: 0, closeWatcher: true, ...o });

test('not installed is always tab (minimal-ui included)', () => {
  assert.deepEqual(decideNav(inp({ installed: false, ua: IPHONE })), { mode: 'tab', platform: 'ios' });
  assert.deepEqual(decideNav(inp({ installed: false })), { mode: 'tab', platform: 'desktop' });
});

test('installed iOS, iPadOS (Mac UA + touch), desktop: app', () => {
  assert.deepEqual(decideNav(inp({ ua: IPHONE, closeWatcher: false })), { mode: 'app', platform: 'ios' });
  assert.deepEqual(decideNav(inp({ ua: IPAD_MAC, maxTouchPoints: 5, closeWatcher: false })), { mode: 'app', platform: 'ios' });
  assert.deepEqual(decideNav(inp({ ua: IPAD_MAC, maxTouchPoints: 0 })), { mode: 'app', platform: 'desktop' });
  assert.deepEqual(decideNav(inp({})), { mode: 'app', platform: 'desktop' });
});

test('installed Android needs CloseWatcher', () => {
  assert.deepEqual(decideNav(inp({ ua: ANDROID })), { mode: 'app', platform: 'android' });
  assert.deepEqual(decideNav(inp({ ua: ANDROID, closeWatcher: false })), { mode: 'tab', platform: 'android' });
});

test('force: valid values win, garbage is ignored', () => {
  assert.deepEqual(decideNav(inp({ installed: false, force: 'ios' })), { mode: 'app', platform: 'ios' });
  assert.deepEqual(decideNav(inp({ ua: IPHONE, force: 'tab' })), { mode: 'tab', platform: 'ios' });
  assert.deepEqual(decideNav(inp({ installed: false, force: 'android' })), { mode: 'app', platform: 'android' });
  assert.deepEqual(decideNav(inp({ installed: false, force: 'android', closeWatcher: false })), { mode: 'tab', platform: 'android' });
  assert.deepEqual(decideNav(inp({ installed: false, force: 'nope' })), { mode: 'tab', platform: 'desktop' });
  assert.deepEqual(decideNav(inp({ installed: false, force: 3 })), { mode: 'tab', platform: 'desktop' });
});

test('installedNow: display modes and navigator.standalone', () => {
  const g = globalThis as Record<string, unknown>;
  const old = Object.getOwnPropertyDescriptor(g, 'navigator');
  const setNav = (v: unknown): void => { Object.defineProperty(g, 'navigator', { value: v, configurable: true, writable: true }); };
  try {
    g.matchMedia = (q: string) => ({ matches: q === INSTALLED_MQ });
    setNav({});
    assert.equal(installedNow(), true);
    g.matchMedia = () => ({ matches: false });
    assert.equal(installedNow(), false);
    setNav({ standalone: true });
    assert.equal(installedNow(), true);
    setNav({ standalone: false });
    assert.equal(installedNow(), false);
  } finally {
    delete g.matchMedia;
    if (old) Object.defineProperty(g, 'navigator', old); else delete g.navigator;
  }
});

test('initAppMode: a forced mode sets data-nav-mode and the installed class before the first render', () => {
  const g = globalThis as Record<string, unknown>;
  const keys = ['document', 'navigator', '__XEXAM_NAV_FORCE__'] as const;
  const old = keys.map((k) => Object.getOwnPropertyDescriptor(g, k));
  const set = (k: string, v: unknown): void => { Object.defineProperty(g, k, { value: v, configurable: true, writable: true }); };
  const attrs = new Map<string, string>();
  const cls = new Set<string>();
  try {
    set('document', {
      documentElement: {
        setAttribute: (k: string, v: string) => attrs.set(k, v),
        classList: { toggle: (c: string, on: boolean) => { if (on) cls.add(c); else cls.delete(c); } },
      },
    });
    set('navigator', { userAgent: IPHONE, maxTouchPoints: 5 });
    for (const [force, mode, installed] of [['ios', 'app-ios', true], ['desktop', 'app-desktop', true], ['tab', 'tab', false]] as const) {
      set('__XEXAM_NAV_FORCE__', force);
      resetNavModeForTest();
      assert.equal(initAppMode(), true);
      assert.equal(attrs.get('data-nav-mode'), mode, force);
      assert.equal(cls.has('installed'), installed, force);
    }
  } finally {
    keys.forEach((k, i) => { const d = old[i]; if (d) Object.defineProperty(g, k, d); else delete g[k]; });
    resetNavModeForTest();
  }
});
