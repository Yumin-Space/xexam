// v3.7: the picture component on a small stand-in for the DOM: size and names of the inline picture, the failed box, the full-screen
// viewer and its history entry. The source checks at the end pin where an explanation picture may come from.
// Run with `node --experimental-strip-types --test` (npm test).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { beforeEach, mock, test } from 'node:test';
import type { Figure, Question } from '../types/api.ts';

const asked = { session: 0, notice: 0 };
const G = globalThis as unknown as Record<string, unknown>;
G.__asked = asked;
registerHooks({
  load: (url, ctx, next) => {
    if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
    if (url.endsWith('/state/actions.ts')) {
      return { format: 'module', source: 'export const checkSession = () => { __asked.session++; }; export const repeatExamNotice = () => { __asked.notice++; };', shortCircuit: true };
    }
    return next(url, ctx);
  },
});

type Fn = (e: unknown) => void;
class El {
  tag: string;
  kids: Array<El | string> = [];
  attrs = new Map<string, string>();
  on = new Map<string, Fn[]>();
  css = new Map<string, string>();
  className = '';
  complete = false;
  naturalWidth = 0;
  open = false;
  clientWidth = 390;
  clientHeight = 844;
  parent: El | null = null;
  constructor(tag: string) { this.tag = tag; }
  style = { setProperty: (k: string, v: string): void => void this.css.set(k, v) } as Record<string, unknown>;
  get classList() {
    const set = (): Set<string> => new Set(this.className.split(' ').filter(Boolean));
    const put = (s: Set<string>): void => { this.className = [...s].join(' '); };
    return {
      contains: (c: string) => set().has(c),
      add: (c: string) => put(set().add(c)),
      remove: (c: string) => { const s = set(); s.delete(c); put(s); },
      toggle: (c: string, to?: boolean) => { const s = set(); if (to ?? !s.has(c)) s.add(c); else s.delete(c); put(s); },
    };
  }
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); if (k === 'class') this.className = v; }
  addEventListener(k: string, f: Fn): void { this.on.set(k, [...(this.on.get(k) ?? []), f]); }
  fire(k: string, e: Record<string, unknown> = {}): void { this.on.get(k)?.forEach((f) => f({ preventDefault: () => {}, ...e })); }
  append(...k: Array<El | string>): void { for (const x of k) { if (x instanceof El) x.parent = this; this.kids.push(x); } }
  replaceChildren(...k: Array<El | string>): void { this.kids = []; this.append(...k); }
  remove(): void { if (this.parent) this.parent.kids = this.parent.kids.filter((x) => x !== this); this.parent = null; }
  setPointerCapture(): void {}
  focus(): void { focused = this; }
  showModal(): void { this.open = true; }
  /** The close event comes later, like in a browser */
  close(): void { if (this.open) { this.open = false; queueMicrotask(() => this.fire('close')); } }
  all(): El[] { return this.kids.flatMap((k) => (k instanceof El ? [k, ...k.all()] : [])); }
  find(cls: string): El | undefined { return this.all().find((e) => e.className.split(' ').includes(cls)); }
  querySelector(s: string): El | null { return (s.startsWith('.') ? this.find(s.slice(1)) : this.all().find((e) => e.tag === s)) ?? null; }
  get text(): string { return this.kids.map((k) => (k instanceof El ? k.text : k)).join(''); }
}
let focused: El | null = null;
const body = new El('body');
const windowOn = new El('window');
const hist = {
  state: null as unknown,
  stack: [] as unknown[],
  pushState(s: unknown): void { this.stack.push(this.state); this.state = s; },
  back(): void { this.state = this.stack.pop() ?? null; queueMicrotask(() => windowOn.fire('popstate')); },
};
G.Node = El;
G.Image = class { src = ''; };
G.document = {
  documentElement: new El('html'),
  body,
  createElement: (tag: string) => new El(tag),
  createElementNS: (_: string, tag: string) => new El(tag),
  createTextNode: (s: string) => { const e = new El('#text'); e.kids = [s]; return e; },
  getElementById: (id: string) => body.all().find((e) => e.attrs.get('id') === id) ?? null,
  querySelector: () => null,
};
G.window = {
  setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (n: number) => clearTimeout(n),
  addEventListener: (k: string, f: Fn) => windowOn.addEventListener(k, f), removeEventListener: () => {},
};
G.location = { hash: '#/quiz' };
G.history = hist;
G.__XEXAM_NAV_FORCE__ = 'tab';

const { figureBlock } = await import('./figure.ts');
const { t } = await import('../i18n/index.ts');

const one: Figure = { at: 'stem', lang: 'zh', hash: 'a'.repeat(32), w: 1080, h: 1350, alt: '两台设备之间的连线' };
const q = (...figures: Figure[]): Question =>
  ({ id: 'q1', bank: 3, lang: 'en', explanation: '', mnemonic: '', note: '', figures }) as unknown as Question;
/** Puts the pictures into the page and returns the box of the first one, whose picture has arrived unless `there` is false */
function show(question: Question, there = true): El {
  const block = figureBlock(question, 'stem', 'zh', { no: 12 }) as unknown as El;
  body.replaceChildren(block);
  const box = block.find('fig')!;
  if (there) img(box).naturalWidth = 1080;
  return box;
}
const img = (box: El): El => box.all().find((e) => e.tag === 'img')!;
const viewer = (): El | undefined => body.kids.find((k): k is El => k instanceof El && k.className === 'fig-view');
const later = async (): Promise<void> => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

beforeEach(async () => {
  viewer()?.close();
  await later();
  body.replaceChildren();
  Object.assign(hist, { state: { page: 1 }, stack: [] });
  Object.assign(asked, { session: 0, notice: 0 });
});

test('no picture: no block', () => {
  assert.equal(figureBlock(q(), 'stem', 'zh', { no: 1 }), null);
  assert.equal(figureBlock(q(one), 'explain', 'zh', { no: 1 }), null);
});

test('the picture carries its size, so its room is there before the file; its text in its own language', () => {
  const box = show(q(one));
  const i = img(box);
  assert.equal(i.attrs.get('width'), '1080');
  assert.equal(i.attrs.get('height'), '1350');
  assert.equal(box.css.get('--fw'), '1080');
  assert.equal(box.css.get('--fh'), '1350');
  assert.equal(i.attrs.get('alt'), one.alt);
  assert.equal(i.attrs.get('lang'), 'zh-CN');
  assert.equal(i.attrs.get('loading'), 'lazy');
  assert.equal((i as unknown as { src: string }).src, `/api/figure?bank=3&hash=${one.hash}`);
  assert.equal(box.tag, 'button');
  assert.equal(box.attrs.get('aria-label'), undefined, 'the name comes from the content');
  assert.match(box.text, new RegExp(t('result.figure.enlarge')));
});

test('a picture without a description is named by its question; two pictures are numbered', () => {
  const { alt: _, ...bare } = one;
  assert.equal(img(show(q(bare))).attrs.get('alt'), t('result.figure.altStem', { n: 12 }));
  const block = figureBlock(q(one, { ...one, hash: 'b'.repeat(32) }), 'stem', 'zh', { no: 1 }) as unknown as El;
  assert.deepEqual(block.all().filter((e) => e.className === 'fig-no').map((e) => e.text), [t('result.figure.no', { n: 1 }), t('result.figure.no', { n: 2 })]);
});

test('a failed picture is tried once more by itself, then a box with its text and "Load again"; that asks for the session first', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const box = show(q(one));
    img(box).fire('error');
    assert.ok(!box.classList.contains('failed'));
    mock.timers.tick(1500);
    img(box).fire('error');
    assert.ok(box.classList.contains('failed'));
    assert.equal(img(box), undefined);
    assert.ok(box.text.includes(one.alt!) && box.text.includes(t('result.figure.failed')) && box.text.includes(t('result.figure.again')));
    box.fire('click');
    assert.equal(asked.session, 1);
    assert.equal(viewer(), undefined, 'no viewer for a failed picture');
    assert.ok(!box.classList.contains('failed'));
    assert.ok(img(box));
  } finally {
    mock.timers.reset();
  }
});

test('the viewer adds one history entry above the page; closing it takes the entry back, the focus returns, a covered notice is repeated', async () => {
  const box = show(q(one));
  box.fire('click');
  assert.ok(viewer()?.open);
  assert.deepEqual(hist.state, { page: 1, figView: true });
  box.fire('click');
  assert.equal(body.kids.filter((k) => k instanceof El && k.className === 'fig-view').length, 1, 'only one viewer');
  viewer()!.find('fig-x')!.fire('click');
  await later();
  assert.equal(viewer(), undefined);
  assert.deepEqual(hist.state, { page: 1 });
  assert.equal(focused, box);
  assert.equal(asked.notice, 1);
});

test('Back closes the viewer and goes no further', async () => {
  show(q(one)).fire('click');
  hist.back();
  await later();
  assert.equal(viewer(), undefined);
  assert.deepEqual(hist.state, { page: 1 });
});

test('Forward onto the entry of a closed viewer steps back over it', async () => {
  show(q(one));
  hist.pushState({ page: 1, figView: true });
  windowOn.fire('popstate');
  await later();
  assert.deepEqual(hist.state, { page: 1 });
});

test('a page change closes the viewer late: the new page stays', async () => {
  show(q(one)).fire('click');
  viewer()!.close();
  hist.pushState({ page: 2 }); // before the close event arrives
  await later();
  assert.deepEqual(hist.state, { page: 2 });
});

test('a second finger on the small picture opens the viewer, one finger does not', () => {
  const box = show(q(one));
  box.fire('touchstart', { touches: [1] });
  assert.equal(viewer(), undefined);
  box.fire('touchstart', { touches: [1, 2] });
  assert.ok(viewer()?.open);
});

test('a picture that is still loading does not open the viewer: it would stay empty', () => {
  const box = show(q(one), false);
  box.fire('click');
  box.fire('touchstart', { touches: [1, 2] });
  assert.equal(viewer(), undefined);
  img(box).naturalWidth = 1080;
  box.fire('click');
  assert.ok(viewer()?.open);
});

// ---------------------------------------------------------------- source checks

const code = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');

test('an explanation picture is only drawn by explainBlocks(), which the quiz page calls for a checked practice question only', () => {
  const quiz = code('../pages/quiz.ts');
  const review = code('./review.ts');
  assert.equal(review.match(/figureBlock\(q, 'explain'/g)?.length, 1);
  assert.match(review, /export function explainBlocks\([^{]*\{[^}]*\}[^{]*\{[\s\S]*?return \[\s*figureBlock\(q, 'explain', fig\.want, fig\),/);
  assert.doesNotMatch(quiz, /figureBlock\([^)]*'explain'/);
  assert.equal(quiz.match(/explainBlocks\(q/g)?.length, 1);
  assert.match(quiz, /const checked = practice && se\.checked\.has\(q\.id\);/);
  assert.match(quiz, /if \(checked\) \{[^{}]*?(?:\{[^{}]*\}[^{}]*?)*explainBlocks\(q[\s\S]*?\} else if \(q\.kind === 'hotspot'\)/);
  // The only other place that touches them: fetched ahead in a practice, never in an exam
  assert.equal(quiz.match(/'explain'/g)?.length, 1);
  assert.match(quiz, /preloadFigures\(\[\[se\.qs\[se\.idx \+ 1\], 'stem'\], \[practice \? q : undefined, 'explain'\]\], se\.lang\);/);
  for (const f of ['../pages/result.ts', '../pages/records.ts', '../pages/dashboard.ts', '../pages/ai.ts']) assert.ok(!/figureBlock|figuresOf|preloadFigures/.test(code(f)), f);
});

test('style: the room is reserved, white behind the picture in both themes, a long press still offers to save it', () => {
  const css = code('../styles/figure.css');
  assert.match(css, /\.fig img \{[^}]*height: auto; aspect-ratio: var\(--fw\) \/ var\(--fh\);[^}]*background: #fff;/);
  assert.match(css, /--room: 70vh;/);
  assert.match(css, /@supports \(height: 1svh\) \{ \.fig \{ --room: 70svh; \} \}/);
  assert.match(css, /width: min\(100%, 560px, calc\(var\(--fw\) \* 1px\), max\(320px, calc\(var\(--room\) \* var\(--fw\) \/ var\(--fh\)\)\)\)/);
  assert.match(css, /touch-action: pan-y/);
  assert.match(css, /\.fig-ctl \{\s*display: grid; place-items: center; width: 44px; height: 44px;/);
  assert.doesNotMatch(css, /invert\(/);
  // One class more than the rule of app.css that switches the callout off, whatever the order of the files is
  assert.match(css, /html\.installed \.figs \.fig, html\.installed \.figs \.fig img \{ -webkit-touch-callout: default; \}/);
  // The CSP forbids blob: pictures and style attributes
  assert.doesNotMatch(code('./figure.ts'), /createObjectURL|fetch\(|style:/);
});
