// v3.9: the waiting sign (components/writing-pencil.ts) in both looks, and its copy in the start screen of index.html.
// Run with `node --experimental-strip-types --test`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { FakeEl, installFakeDom } from '../utils/fake-dom.ts';

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });
installFakeDom();
const { applyHandMode } = await import('./hand-mode.ts');
const { PEN_LINES, PEN_SHADE, WAVE, pencilPage, pencilTail, setPencilText, writingPencil } = await import('./writing-pencil.ts');

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const css = read('../styles/writing-pencil.css').replace(/\/\*[\s\S]*?\*\//g, '');
const html = read('../../index.html');
const el = (x: HTMLElement): FakeEl => x as unknown as FakeEl;

test('the start screen draws the same line and the same pencil', () => {
  const pic = (viewBox: string, w: number, h: number, cls: string, inner: string): string =>
    `<svg class="${cls}" viewBox="${viewBox}" width="${w}" height="${h}" fill="none">${inner}</svg>`;
  assert.ok(html.includes(`<div class="boot-bar">${pic('0 0 96 8', 96, 8, 'wp-wave', `<path pathLength="100" d="${WAVE}"/>`)}`
    + `${pic('0 0 32 24', 28, 21, 'wp-pen', `<path class="wp-shade" d="${PEN_SHADE}"/><path d="${PEN_LINES}"/>`)}</div>`));
});

test('the start screen: the thin moving bar of the system look, the pencil only in the hand-written look', () => {
  assert.match(css, /\n\.boot-bar > svg \{ display: none; \}/);
  assert.match(css, /\nhtml\[data-hand\] \.boot-bar > svg \{ display: block; \}/);
  for (const m of css.matchAll(/([^{}]*\.boot-bar[^{}]*)\{/g)) assert.ok(m[1]!.trim() === '.boot-bar > svg' || m[1]!.trim().startsWith('html[data-hand] '), m[1]!.trim());
});

test('the hand-written look has a pencil, the system look has none, and a sign of the other look is not kept', () => {
  for (const hand of [true, false]) {
    applyHandMode(hand);
    const row = el(writingPencil('Thinking')), page = el(pencilPage('Thinking'));
    assert.deepEqual([row, page].map((x) => [x.textContent, x.querySelector('.wp-pen') !== null]), [['Thinking', hand], ['Thinking', hand]]);
    assert.equal(page.querySelector('.wp-turn') !== null, !hand);
    assert.ok(setPencilText(page as unknown as HTMLElement, 'Writing'));
    assert.equal(page.textContent, 'Writing');
    applyHandMode(!hand);
    assert.equal(setPencilText(page as unknown as HTMLElement, 'Thinking'), false, 'Aa was pressed: the caller draws the sign of the new look');
  }
});

test('the pencil after the last word fades once and leaves no class behind', (ctx) => {
  ctx.mock.timers.enable({ apis: ['setTimeout'] });
  const md = new FakeEl('div'), tail = (on: boolean): string => (pencilTail(md as unknown as HTMLElement, on), md.className);
  assert.equal(tail(false), '', 'a finished answer never had one');
  assert.equal(tail(true), 'wp-on');
  assert.equal(tail(false), 'wp-off');
  const fade = Number(/\.ai-md\.wp-off[^{}]*\{ animation: wp-out ([\d.]+)s/.exec(css)?.[1]) * 1000;
  ctx.mock.timers.tick(fade);
  assert.equal(md.className, 'wp-off', 'the fade is played to its end');
  ctx.mock.timers.tick(100);
  assert.equal(tail(false), '');
});

test('the clock of a new pencil turns as fast as the stylesheet', () => {
  const ms = Number(/ROUND_MS = (\d+)/.exec(read('./writing-pencil.ts'))?.[1]);
  const rounds = [...css.matchAll(/animation: wp-(?:line|write) ([\d.]+)s/g)].map((m) => Number(m[1]) * 1000);
  assert.deepEqual(rounds, [ms, ms]);
});

test('only transform, opacity and the dash offset move, and nothing with reduced motion', () => {
  const frames = [...css.matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)].map((m) => m[1]!);
  assert.equal(frames.length, 5);
  for (const f of frames) for (const [, prop] of f.matchAll(/([a-z-]+):/g)) assert.ok(['transform', 'opacity', 'stroke-dashoffset'].includes(prop!), prop);
  assert.match(css, /prefers-reduced-motion: reduce\) \{\s*\.wp-wave path, \.wp-pen, \.wp-turn \{ animation: none; \}/);
});

test('the sign has no colour: the ink and the grey of the drawings', () => {
  assert.doesNotMatch(css, /var\(--ai-/);
});
