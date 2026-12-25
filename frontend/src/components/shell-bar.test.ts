// v3.9: the top bar with its page links, the hand-written titles and the dark category bars: what the style sheets and the shell must
// keep. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { FakeEl, fire, installFakeDom, page } from '../utils/fake-dom.ts';

const src = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const css = (f: string): string => src(`styles/${f}.css`).replace(/\/\*[\s\S]*?\*\//g, '');
const lum = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string): number => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });
installFakeDom();
const G = globalThis as unknown as Record<string, unknown>;
G.matchMedia = () => ({ matches: false, addEventListener: () => {} });
G.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { shell } = await import('../components/shell.ts');
const { S } = await import('../state/store.ts');
const { setRenderer } = await import('../state/actions.ts');
const { handMode } = await import('./hand-mode.ts');
const { h } = await import('../utils/dom.ts');

/** The page links of the bar and the entries of the open menu: [address, is it the current page] */
function links(open: boolean): { bar: Array<[string, boolean]>; menu: Array<[string, boolean]> } {
  S.navOpen = open;
  const el = shell(h('div')) as unknown as FakeEl;
  const read = (sel: string): Array<[string, boolean]> =>
    el.querySelectorAll(sel).map((a) => [a.getAttribute('href') ?? '', a.getAttribute('aria-current') === 'page']);
  return { bar: read('.top-link'), menu: read('.nav-list .nav-link') };
}

test('the notebook is in the bar and in the menu, under the records, and is the current page on its own address', () => {
  S.user = { id: 1, username: 'sam', role: 'user' } as NonNullable<typeof S.user>;
  S.route = { name: 'wrong' };
  const { bar, menu } = links(true);
  // AI Chat only for a user who can use AI (here its state is not known yet)
  assert.deepEqual(bar, [['#/', false], ['#/study', false], ['#/records', false], ['#/records/wrong', true]]);
  assert.deepEqual(menu, [['#/', false], ['#/study', false], ['#/records', false], ['#/records/wrong', true], ['#/settings', false]]);
  S.route = { name: 'record', id: 4 };
  assert.deepEqual(links(false).bar.filter((x) => x[1]), [['#/records', true]], 'a record belongs to the records');
});

test('the shell and its style sheet show the page links at the same width', () => {
  const q = /const TOP_NAV_MQ = '([^']+)'/.exec(src('components/shell.ts'))?.[1] ?? '-';
  assert.ok(css('shell').includes(`@media ${q} {\n  .top-nav { display: block;`), q);
});

test('dark theme: the category bars are the same navy in both blocks; text, tick box and outline can be seen on it', () => {
  const heads = [...css('main').matchAll(/--cat-head: (#[0-9A-F]{6}); --cat-ink: (#[0-9A-F]{6});/g)].map((m) => [m[1]!, m[2]!]);
  assert.equal(heads.length, 2);
  assert.deepEqual(heads[0], heads[1]);
  assert.ok(contrast(heads[0]![0]!, heads[0]![1]!) >= 4.5);
});

test('titles take the hand-written face from one place, by the language of the page', () => {
  const c = css('main');
  assert.match(c, /html\[data-hand\] \{ --hand: 'Xexam Hand Latin', var\(--en\); \}/);
  assert.match(c, /html\[data-hand\]:lang\(zh-CN\) \{ --hand: 'Xexam Hand', var\(--zh\); \}/);
  assert.match(c, /html\[data-hand\]:lang\(ja\) \{ --hand: 'Xexam Hand', var\(--jp\); \}/);
  assert.match(c, /html\[data-hand\] :is\(\.main h1,[^{]*dialog\.dlg > h3[^{]*\{ font-family: var\(--hand\); \}/);
});

test('v3.9: the keys Aa and light / dark draw the page once and where it stands; again only when the server says something else', async () => {
  let draws = 0, status = 200;
  setRenderer(() => {
    draws += 1;
    // (new elements: the browser moves the page while they find their heights)
    G.scrollY = 425;
  });
  G.scrollTo = (_x: number, y: number) => { G.scrollY = y; };
  G.fetch = async (_url: string, init?: { body?: string }) =>
    new Response(status === 200 ? JSON.stringify({ ...S.settings, ...JSON.parse(init?.body ?? '{}') }) : '{"error":"test"}', { status, headers: { 'Content-Type': 'application/json' } });
  const press = async (id: string): Promise<[number, unknown]> => {
    page.body.replaceChildren(shell(h('div')) as unknown as FakeEl);
    draws = 0;
    G.scrollY = 400;
    fire(page.getElementById(id)!, 'click');
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    return [draws, G.scrollY];
  };
  const hand = handMode();
  assert.deepEqual(await press('hand-btn'), [1, 400]);
  assert.equal(handMode(), !hand);
  assert.deepEqual(await press('theme-btn'), [1, 400]);
  assert.equal(S.settings.theme, 'dark');
  // not saved: the look goes back, the page still stands there
  status = 500;
  assert.deepEqual(await press('hand-btn'), [2, 400]);
  assert.equal(handMode(), !hand);
});
