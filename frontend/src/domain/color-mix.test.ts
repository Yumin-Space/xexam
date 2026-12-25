// v3.9: browsers before Safari 16.2 (the docs promise iOS 15.4) do not know color-mix(). A value with var() in it is dropped only when it
// is used, so an earlier declaration does not help and the ground behind a text would be missing: the mixed colours stand inside
// @supports, with plain ones outside. Run with `node --experimental-strip-types --test`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const SRC = new URL('../', import.meta.url);
/** The usage chart of the administrators: without the fills its lines are still there */
const ALLOWED = /^\.uc-/;

test('color-mix() stands only where the browser knows it', () => {
  const bare: string[] = [];
  let mixed = 0;
  for (const f of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (!f.endsWith('.css')) continue;
    const css = readFileSync(new URL(f.replaceAll('\\', '/'), SRC), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    mixed += css.split('color-mix(').length - 1;
    const rest = css.replace(/@supports \(color: color-mix\(in srgb, red, blue\)\) \{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '');
    for (const m of rest.matchAll(/([^{}]*)\{[^{}]*color-mix\(/g)) if (!ALLOWED.test(m[1]!.trim())) bare.push(`${f}: ${m[1]!.trim()}`);
  }
  assert.ok(mixed > 0);
  assert.deepEqual(bare, []);
});

test('no "not" inside a media query: Safari before 16.4 drops the whole rule, so the bar of AI Chat was lower than on the other pages', () => {
  const bad: string[] = [];
  for (const f of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    if (!f.endsWith('.css')) continue;
    const css = readFileSync(new URL(f.replaceAll('\\', '/'), SRC), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [query] of css.matchAll(/@media[^{]*/g)) if (/\(\s*not\b/.test(query)) bad.push(`${f}: ${query.trim()}`);
  }
  assert.deepEqual(bad, []);
  // the keys of the bar stand where the other pages have them (shell.css: 60 px, no padding above)
  const ai = readFileSync(new URL('styles/ai.css', SRC), 'utf8');
  assert.match(ai, /html\.no-doc-scroll \.topbar \{ min-height: 60px; padding: 0 calc\(20px - 6px\) 0 calc\(20px - 4px\); \}/);
});
