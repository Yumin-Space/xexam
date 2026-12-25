// Fetching the texts of a language (index.ts), with a small stand-in for the module vite.config.ts puts in the place of texts.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test, { mock } from 'node:test';
import type { UiLang } from '../types/api.ts';
import { isStartKey, texts as all } from './texts.ts';

type Rest = { default: Record<string, string> };
interface Ask { lang: UiLang; ok: () => Promise<void>; fail: () => Promise<void> }
let asks: Ask[] = [];
const soon = async (): Promise<void> => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };
(globalThis as unknown as { askTexts: (lang: UiLang) => Promise<Rest> }).askTexts = (lang) => new Promise((ok, fail) => {
  asks.push({
    lang,
    ok: () => { ok({ default: { 'nav.home': `home ${lang}`, ...(lang === 'en' ? { 'a.b_one': 'one' } : {}) } }); return soon(); },
    fail: () => { fail(new Error('gone')); return soon(); },
  });
});
const STAND_IN = `export const texts = {en: {'app.name': 'X en'}, zh: {'app.name': 'X zh'}, ja: {'app.name': 'X ja'}};
export const loaders = {en: () => askTexts('en'), zh: () => askTexts('zh'), ja: () => askTexts('ja')};`;
registerHooks({
  resolve: (spec, ctx, next) => (spec === './texts.ts' && ctx.parentURL?.includes('/i18n/index.ts?') ? { url: 'stand-in:texts', shortCircuit: true } : next(spec, ctx)),
  load: (url, ctx, next) => (url === 'stand-in:texts' ? { format: 'module', source: STAND_IN, shortCircuit: true } : next(url, ctx)),
});

let copies = 0;
/** A page that starts: index.ts with nothing loaded, and what it said */
async function start(): Promise<{ m: typeof import('./index.ts'); said: string[] }> {
  asks = [];
  // (the stand-in is one module, so its texts are put back)
  const stand = (await import('stand-in:texts' as string)) as { texts: Record<UiLang, Record<string, string>> };
  for (const l of ['en', 'zh', 'ja'] as const) for (const k of Object.keys(stand.texts[l])) if (k !== 'app.name') delete stand.texts[l][k];
  const m = (await import(`./index.ts?copy=${++copies}` as string)) as typeof import('./index.ts');
  const said: string[] = [];
  m.onUiTexts({ changed: (other) => said.push(other ? `changed to ${m.uiLang()}` : 'complete'), failed: () => said.push('failed') });
  return { m, said };
}
const last = (): Ask => asks[asks.length - 1] as Ask;
/** The pause before the second try passes */
const again = async (): Promise<void> => { mock.timers.tick(1000); await soon(); };

test('at the start the start texts are there at once in the chosen language, the rest follows', async () => {
  const { m, said } = await start();
  m.setUiLang('zh');
  assert.equal(m.uiLang(), 'zh');
  assert.equal(m.t('app.name'), 'X zh');
  assert.equal(m.uiTextsShown(), false);
  assert.deepEqual(asks.map((a) => a.lang), ['zh'], 'only the language that is needed');
  let ready = false;
  void m.uiTextsReady().then(() => { ready = true; });
  await soon();
  assert.equal(ready, false);
  await last().ok();
  assert.equal(ready, true);
  assert.equal(m.t('nav.home'), 'home zh');
  assert.equal(m.uiTextsShown(), true);
  assert.deepEqual(said, ['complete']);
  assert.equal(m.hasKey('en', 'nav.home'), true, 'a language that is not loaded answers with the one shown');
  assert.equal(m.hasKey('en', 'nav.nothing'), false);
});

test('another language: the page stays in the old one until the texts are there', async () => {
  const { m, said } = await start();
  m.setUiLang('zh');
  await last().ok();
  m.setUiLang('ja');
  assert.equal(m.uiLang(), 'zh');
  assert.equal(m.t('nav.home'), 'home zh');
  await last().ok();
  assert.equal(m.t('nav.home'), 'home ja');
  m.setUiLang('zh');
  assert.equal(m.t('nav.home'), 'home zh', 'a language that is there comes at once');
  assert.equal(asks.length, 2);
  assert.deepEqual(said, ['complete', 'changed to ja']);
});

test('changed twice quickly: the last one counts, whatever arrives first', async () => {
  const { m } = await start();
  m.setUiLang('en');
  await last().ok();
  m.setUiLang('zh');
  m.setUiLang('ja');
  await (asks[1] as Ask).ok();
  assert.equal(m.uiLang(), 'en');
  await last().ok();
  assert.equal(last().lang, 'ja');
  assert.equal(m.uiLang(), 'ja');
});

test('a language that cannot be loaded: one more try, then English; later it can still arrive', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { m, said } = await start();
    m.setUiLang('zh');
    let ready = false;
    void m.uiTextsReady().then(() => { ready = true; });
    await last().fail();
    await again();
    await last().fail();
    assert.deepEqual(asks.map((a) => a.lang), ['zh', 'zh', 'en']);
    await last().ok();
    assert.equal(ready, true);
    assert.equal(m.t('nav.home'), 'home en');
    assert.deepEqual(said, ['changed to en', 'failed']);
    m.setUiLang('zh');
    assert.equal(m.t('nav.home'), 'home en');
    await last().ok();
    assert.equal(m.t('nav.home'), 'home zh');
  } finally {
    mock.timers.reset();
  }
});

test('nothing can be loaded: it says so and never hangs, and a later try works', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { m } = await start();
    m.setUiLang('zh');
    await last().fail();
    await again();
    await last().fail();
    await last().fail();
    assert.equal(m.uiTextsShown(), false);
    assert.equal(m.t('app.name'), 'X zh', 'the start texts stay in the chosen language');
    const tried = asks.length;
    const p = m.uiTextsReady();
    await soon();
    assert.ok(asks.length > tried);
    await last().ok();
    await p;
    assert.equal(m.t('nav.home'), 'home zh');
  } finally {
    mock.timers.reset();
  }
});

test('a file that never answers counts as failed after a while', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { m } = await start();
    m.setUiLang('zh');
    mock.timers.tick(30_000);
    await soon();
    await again();
    mock.timers.tick(30_000);
    await soon();
    assert.equal(last().lang, 'en');
    await last().ok();
    assert.equal(m.t('nav.home'), 'home en');
  } finally {
    mock.timers.reset();
  }
});

test('the pages that can be drawn before the texts are there use start texts only', () => {
  const read = (f: string): string => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  const main = read('main.ts');
  const early = main.slice(main.indexOf('function draw(): void {'), main.indexOf('// v3.1: the notification gate replaces everything'));
  assert.ok(early.length > 1000, 'the part of draw() before the gate');
  const buttons = main.slice(main.indexOf('function againButtons'), main.indexOf('// v3.8: the pages only administrators open'));
  // the two keys of the top bar are on the sign-in page too
  const shell = read('components/shell.ts');
  const keys = shell.slice(shell.indexOf('function themeLabelOf'), shell.indexOf('/** Redraws the top bar'));
  assert.ok(keys.includes('export function themeButton') && keys.includes('export function handButton'), 'the Aa and the light / dark key');
  const missing: string[] = [];
  for (const [name, src] of [['main.ts', early + buttons], ['components/shell.ts', keys], ['pages/auth.ts', read('pages/auth.ts')], ['components/github-line.ts', read('components/github-line.ts')], ['components/fields.ts', read('components/fields.ts')]] as const) {
    for (const [, key] of src.matchAll(/'([a-z]\w*(?:\.\w+)+)'/g)) if (key && key in all.en && !isStartKey(key)) missing.push(`${name}: ${key}`);
  }
  assert.deepEqual(missing, []);
});
