// v3.8: what is seen before the app's script is there: src/boot.js (the chosen theme from this browser's storage) and the static
// start screen of index.html, which the first drawing replaces in place.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { paths, settingsKey } from '../state/storage-keys.ts';
import { barColor } from './theme-color.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
const src = read('../boot.js');
const html = read('../../index.html');

/** Runs boot.js with this storage; the attributes of <html> and the content of the three metas afterwards */
function boot(store: Record<string, string> | null): { root: Record<string, string>; bars: string[]; scheme: string } {
  const root: Record<string, string> = {};
  const meta = (content: string): { content: string; setAttribute(k: string, v: string): void } => ({ content, setAttribute(_k, v) { this.content = v; } });
  const bars = [meta('#F6F8FA'), meta('#000000')];
  const scheme = meta('light dark');
  vm.runInNewContext(src, {
    localStorage: { getItem: (k: string) => { if (!store) throw new Error('blocked'); return store[k] ?? null; } },
    document: { documentElement: { setAttribute: (k: string, v: string) => { root[k] = v; } }, querySelectorAll: () => bars, querySelector: () => scheme },
  });
  return { root, bars: bars.map((b) => b.content), scheme: scheme.content };
}

test('boot.js applies the theme of the last user, with the colours of the app', () => {
  for (const theme of ['dark', 'light'] as const) {
    const r = boot({ [paths.lastUser]: '7', [settingsKey(7)]: JSON.stringify({ theme }) });
    assert.equal(r.root['data-theme'], theme);
    assert.deepEqual(r.bars, [barColor(theme, null, false), barColor(theme, null, true)]);
    assert.equal(r.scheme, theme);
  }
  // before there were users
  assert.equal(boot({ [paths.legacySettings]: '{"theme":"dark"}' }).root['data-theme'], 'dark');
});

test('boot.js leaves the system theme alone, and never fails', () => {
  for (const store of [{}, { [paths.lastUser]: '7', [settingsKey(7)]: '{"theme":"system"}' }, { [paths.lastUser]: '7', [settingsKey(7)]: '{broken' }, { [paths.lastUser]: 'x', [settingsKey(7)]: '{"theme":"dark"}' }, { [paths.legacySettings]: 'null' }, null]) {
    const r = boot(store as Record<string, string> | null);
    assert.equal(r.root['data-theme'], undefined, JSON.stringify(store));
    assert.deepEqual(r.bars, ['#F6F8FA', '#000000']);
  }
});

test('boot.js shows the name hand-written like the app does (components/hand-mode.ts)', () => {
  const key = /const KEY = '([^']+)'/.exec(read('../components/hand-mode.ts'))?.[1] ?? '';
  assert.equal(boot({}).root['data-hand'], '1');
  assert.equal(boot({ [key]: '0' }).root['data-hand'], undefined);
});

test('index.html: the start screen is allowed by the Content-Security-Policy and looks like the loading page', () => {
  assert.ok(html.indexOf('<script vite-ignore src="/src/boot.js">') > 0 && html.indexOf('src="/src/boot.js"') < html.indexOf('<body>'), 'before anything is painted');
  assert.ok(!/<style|\sstyle=|\son\w+=/.test(html), 'no inline style or handler');
  assert.ok([...html.matchAll(/<script\b[^>]*>([^<]*)/g)].every((m) => /\ssrc="/.test(m[0]) && m[1] === ''), 'no inline script');
  assert.match(html, /<div id="app"><div class="solo" aria-hidden="true"><div class="solo-brand"><div class="brand"><img class="logo"[^>]*><span class="brand-name">Xexam<\/span>/);
  const main = read('../main.ts');
  assert.match(main, /h\('div', \{ class: 'solo' \}, h\('div', \{ class: 'solo-brand' \}, brand\(\)\)/);
});
