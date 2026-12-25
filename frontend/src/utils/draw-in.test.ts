// Pictures that draw themselves once: never seen finished before they begin, never begun twice. Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { FakeEl, installFakeDom } from './fake-dom.ts';

registerHooks({ load: (url, ctx, next) => (url.endsWith('.css') ? { format: 'module', source: '', shortCircuit: true } : next(url, ctx)) });
installFakeDom();
let calm = false, clock = 0;
let frames: (() => void)[] = [];
/** The last observer: `tell` = the picture is on the screen or not */
let tell: ((isIntersecting: boolean) => void) | null = null;
class Observer {
  readonly say: (seen: { isIntersecting: boolean }[]) => void;
  constructor(say: Observer['say']) { this.say = say; }
  observe(): void { tell = (isIntersecting) => this.say([{ isIntersecting }]); }
  disconnect(): void { tell = null; }
}
Object.assign(globalThis, {
  matchMedia: () => ({ matches: calm }), IntersectionObserver: Observer,
  requestAnimationFrame: (fn: () => void) => { frames.push(fn); return frames.length; },
});
const { drawIn } = await import('./draw-in.ts');

/** A new build of a picture, and what its style was told */
function picture(): { el: FakeEl; at: () => unknown } {
  const el = new FakeEl('svg');
  let t: unknown = null;
  el.style.setProperty = (k: string, v: string) => { if (k === '--ink-t') t = v; };
  return { el, at: () => t };
}
const begin = (p: { el: FakeEl }, key: string, len: number, now = false): void => drawIn(p.el as unknown as SVGSVGElement, key, len, now);
const frame = (): void => { const f = frames; frames = []; for (const fn of f) fn(); };

beforeEach(() => {
  calm = false;
  clock = 1000;
  frames = [];
  tell = null;
  mock.method(performance, 'now', () => clock);
  mock.timers.enable({ apis: ['setTimeout'] });
});
afterEach(() => { mock.timers.reset(); mock.restoreAll(); });

test('on the first screen: it begins with the very first frame, and a page that is built again goes on where it was', () => {
  const a = picture(), b = picture(), c = picture();
  begin(a, 'one', 400, true);
  assert.deepEqual([a.el.className, a.at()], ['ink-in', '0ms'], 'before anything is painted');
  clock += 90;                       // a slow first frame: the picture begins with it, not with the build
  frame();
  clock += 150;
  begin(b, 'one', 400, true);
  assert.deepEqual([b.el.className, b.at()], ['ink-in', '-150ms']);
  mock.timers.tick(400);
  assert.equal(a.el.className, '');
  clock += 1000;
  begin(c, 'one', 400, true);
  assert.deepEqual([c.el.className, c.at()], ['', null], 'once is enough');
});

test('built twice before the first frame: the second one begins at the beginning', () => {
  const a = picture(), b = picture();
  begin(a, 'two', 400, true);
  clock += 60;
  begin(b, 'two', 400, true);
  assert.equal(b.at(), '0ms');
});

test('elsewhere: nothing of it shows until the observer has spoken; then it is drawn, or stands there finished until it is seen', () => {
  const a = picture();
  begin(a, 'three', 1200);
  assert.equal(a.el.className, 'ink-wait', 'not finished in the first frame');
  tell!(false);
  assert.equal(a.el.className, '', 'below the edge of the screen');
  tell!(true);
  assert.equal(a.el.className, 'ink-in');
  assert.equal(tell, null, 'seen once is enough');
  frame();
  clock += 500;
  const b = picture();
  begin(b, 'three', 1200);
  assert.deepEqual([b.el.className, b.at()], ['ink-in', '-500ms'], 'the next build does not wait');
});

test('with "reduce motion" the finished picture stands there', () => {
  calm = true;
  const a = picture();
  begin(a, 'four', 400, true);
  begin(a, 'five', 400);
  assert.deepEqual([a.el.className, tell], ['', null]);
});

test('every animation under .ink-in has --ink-t in its delay, so a picture that is built again does not begin anew', () => {
  const src = new URL('../', import.meta.url);
  const sheets = ['styles/', 'art/'].flatMap((dir) => readdirSync(new URL(dir, src)).filter((f) => f.endsWith('.css')).map((f) => dir + f));
  const found: string[] = [];
  for (const f of sheets) {
    const css = readFileSync(new URL(f, src), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, sel, body] of css.matchAll(/([^{}]*\.ink-in[^{}]*)\{([^}]*)\}/g)) {
      const animation = /animation(?:-delay)?:([^;]*)/.exec(body!)?.[1];
      if (!animation) continue;
      found.push(sel!.trim());
      assert.match(animation, /var\(--ink-t\b/, `${f}: ${sel!.trim()}`);
    }
  }
  assert.ok(found.length >= 3, String(found));
  assert.ok(found.some((s) => s.includes('.a-now')), 'the mark of today');
});
