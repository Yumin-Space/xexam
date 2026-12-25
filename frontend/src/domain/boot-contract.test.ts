// v3.8: what is seen before the app's script is there: src/boot.js (the chosen theme and look from this browser's storage) and the static
// start screen of index.html, which the first drawing replaces in place.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { paths, settingsKey } from '../state/storage-keys.ts';
import { barColor, setPaper } from './theme-color.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
const src = read('../boot.js');
const html = read('../../index.html');

/** Runs boot.js with this storage; the attributes of <html> and the content of the three metas afterwards */
function boot(store: Record<string, string> | null, tab: Record<string, string> = {}): { root: Record<string, string>; bars: string[]; scheme: string } {
  const root: Record<string, string> = {};
  const meta = (content: string, media = ''): { content: string; setAttribute(k: string, v: string): void; getAttribute(k: string): string } =>
    ({ content, setAttribute(_k, v) { this.content = v; }, getAttribute: () => media });
  const bars = [...html.matchAll(/<meta name="theme-color" content="([^"]+)" media="([^"]+)">/g)].map((m) => meta(m[1]!, m[2]!));
  const scheme = meta('light dark');
  vm.runInNewContext(src, {
    localStorage: { getItem: (k: string) => { if (!store) throw new Error('blocked'); return store[k] ?? null; } },
    sessionStorage: { getItem: (k: string) => tab[k] ?? null },
    document: { documentElement: { setAttribute: (k: string, v: string) => { root[k] = v; } }, querySelectorAll: () => bars, querySelector: () => scheme },
  });
  return { root, bars: bars.map((b) => b.content), scheme: scheme.content };
}

test('boot.js applies the theme of the last user, with the colours of the app in either look', () => {
  for (const handMode of [true, false]) for (const theme of ['dark', 'light', 'system'] as const) {
    setPaper(handMode);
    const r = boot({ [paths.lastUser]: '7', [settingsKey(7)]: JSON.stringify({ theme, handMode }) });
    assert.equal(r.root['data-theme'], theme === 'system' ? undefined : theme);
    assert.deepEqual(r.bars, ['(prefers-color-scheme: light)', '(prefers-color-scheme: dark)'].map((media) => barColor(theme, media, false)), `${theme} ${handMode}`);
    assert.equal(r.scheme, theme === 'system' ? 'light dark' : theme);
  }
  // before there were users
  assert.equal(boot({ [paths.legacySettings]: '{"theme":"dark"}' }).root['data-theme'], 'dark');
});

test('v3.9: what was chosen on the sign-in page of this tab comes first', () => {
  const store = { [paths.lastUser]: '7', [settingsKey(7)]: '{"theme":"dark","handMode":true}' };
  const pick = (look: unknown): Record<string, string> => boot(store, { [paths.pendingLook]: JSON.stringify(look) }).root;
  const hand = { 'data-hand': '1', 'data-ink': '' };
  assert.deepEqual(pick({ theme: 'light' }), { ...hand, 'data-theme': 'light' });
  assert.deepEqual(pick({ handMode: false }), { 'data-theme': 'dark' });
  assert.deepEqual(pick(null), { ...hand, 'data-theme': 'dark' });
  assert.equal(boot({}, { [paths.pendingLook]: '{"theme":"dark"}' }).root['data-theme'], 'dark');
});

test('boot.js leaves the system theme alone, and never fails', () => {
  for (const store of [{}, { [paths.lastUser]: '7', [settingsKey(7)]: '{"theme":"system"}' }, { [paths.lastUser]: '7', [settingsKey(7)]: '{broken' }, { [paths.lastUser]: 'x', [settingsKey(7)]: '{"theme":"dark"}' }, { [paths.legacySettings]: 'null' }, null]) {
    const r = boot(store as Record<string, string> | null);
    assert.equal(r.root['data-theme'], undefined, JSON.stringify(store));
    // (the hand-written look is the default: its light page is white)
    assert.deepEqual(r.bars, ['#FFFFFF', '#000000']);
  }
});

test('boot.js shows the look the last user has', () => {
  const hand = (store: Record<string, string>): string | undefined => boot(store).root['data-hand'];
  assert.equal(hand({}), '1');
  assert.equal(hand({ [paths.lastUser]: '7', [settingsKey(7)]: '{"theme":"system","handMode":false}' }), undefined);
  // before v3.9 it was a choice of the browser: it counts as long as the settings do not know it
  assert.equal(hand({ [paths.legacyHand]: '0' }), undefined);
  assert.equal(hand({ [paths.lastUser]: '7', [settingsKey(7)]: '{"theme":"dark"}', [paths.legacyHand]: '0' }), undefined);
  assert.equal(hand({ [paths.lastUser]: '7', [settingsKey(7)]: '{"handMode":true}', [paths.legacyHand]: '0' }), '1');
});

test('index.html: the start screen is allowed by the Content-Security-Policy and has the frame of the loading page', () => {
  assert.ok(html.indexOf('<script vite-ignore src="/src/boot.js">') > 0 && html.indexOf('src="/src/boot.js"') < html.indexOf('<body>'), 'before anything is painted');
  assert.ok(!/<style|\sstyle=|\son\w+=/.test(html), 'no inline style or handler');
  assert.ok([...html.matchAll(/<script\b[^>]*>([^<]*)/g)].every((m) => /\ssrc="/.test(m[0]) && m[1] === ''), 'no inline script');
  assert.match(html, /<div id="app"><div class="solo" aria-hidden="true"><div class="solo-brand"><div class="brand"><img class="logo"[^>]*><span class="brand-name">Xexam<\/span>/);
  const main = read('../main.ts');
  assert.match(main, /h\('div', \{ class: 'solo' \}, h\('div', \{ class: 'solo-brand' \}, brand\(\)\)/);
});
