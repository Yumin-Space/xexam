// The file with the drawings: the first page waits for it a moment only, and a failure is not for good.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock, test } from 'node:test';

registerHooks({
  load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)),
});
Object.assign(globalThis, { window: globalThis, scrollY: 0, scrollTo: () => {}, document: { querySelectorAll: () => [], documentElement: { dataset: {} } } });

const { art, awaitArt, installArt } = await import('./index.ts');
const soon = async (): Promise<void> => { for (let i = 0; i < 12; i++) await null; };

test('the first page waits a second at most; a failed file is asked for again by the next page, and a late one draws the page again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const tries: Array<{ ok: () => void; fail: () => void }> = [];
    const waiting = (): null => null;
    let drawn = 0;
    installArt(() => new Promise((ok, no) => tries.push({ ok: () => ok({ pack: { waiting } }), fail: () => no(new Error('502')) })), () => { drawn++; });
    let shown = false;
    void awaitArt().then(() => { shown = true; });
    mock.timers.tick(900);
    await soon();
    assert.equal(shown, false);
    mock.timers.tick(200);
    await soon();
    assert.equal(shown, true);
    assert.deepEqual([art(), tries.length], [{}, 1], 'plain icons; the one try goes on');
    tries[0]!.fail();
    await soon();
    assert.equal(drawn, 0);
    art();
    art();
    assert.equal(tries.length, 2, 'once a page');
    tries[1]!.ok();
    await soon();
    assert.deepEqual([drawn, art().waiting], [1, waiting]);
  } finally {
    mock.timers.reset();
  }
});

test('v3.9.1 (owner): only the drawings are black and white, the look takes no colour of the page away', () => {
  const css = ['ink.css', 'signin.css'].map((f) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')).join('\n');
  // what it may set: the tokens of the pen, a white page, no shadows, and the times and measures of its own pictures
  const set = new Set([...css.matchAll(/(?:^|[{;\s])(--[\w-]+):/g)].map((m) => m[1]!));
  assert.deepEqual([...set].filter((n) => !n.startsWith('--a-')).sort(), ['--d', '--free', '--page', '--shadow-xs', '--sheet', '--t', '--u']);
  // and no key, badge or answer is coloured in here
  for (const cls of ['btn', 'badge', 'opt', 'home-go-', 'qsubmit', 'mini-switch', 'set-switch', 'checkbox']) {
    for (const [, body] of css.matchAll(new RegExp(`[^{}]*${cls}[^{}]*\\{([^}]*)\\}`, 'g'))) assert.doesNotMatch(body!, /(?:^|[;\s])(?:color|background|border-color):/, cls);
  }
});
