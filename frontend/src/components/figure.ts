// v3.7: the pictures of a question or an explanation, and the full-screen viewer.
// The room is reserved from the size in the library, so the page never jumps. A picture is a button that opens the viewer.
import '../styles/figure.css';
import { containWidth, figuresOf, figureUrl, opened, openWidth, settle, zoomAt, type FigureSide, type Place } from '../domain/figures.ts';
import { htmlLang, type Lang } from '../domain/language.ts';
import { t } from '../i18n/index.ts';
import { checkSession, repeatExamNotice } from '../state/actions.ts';
import type { Figure, Question } from '../types/api.ts';
import { isAppMode } from '../utils/app-mode.ts';
import { h } from '../utils/dom.ts';
import { matches, TOUCH_MQ } from '../utils/media.ts';
import { miniIcon } from './mini-icons.ts';

export interface FigureOptions {
  /** The number of the question on the page (for the name of a picture without its own description) */
  no: number;
  /** Quiz page: loaded at once and drawn in the same frame when cached (the card is rebuilt on "Check answer") */
  eager?: boolean;
}

const altOf = (f: Figure, no: number): string => f.alt || t(f.at === 'stem' ? 'result.figure.altStem' : 'result.figure.altExplain', { n: no });

/** The pictures of one side in a language, or null. Explanation pictures are only ever asked for by explainBlocks(). */
export function figureBlock(q: Question, side: FigureSide, want: Lang, o: FigureOptions): HTMLElement | null {
  const list = figuresOf(q, side, want);
  if (!list.length) return null;
  return h('div', { class: 'figs' }, list.map((f, i) => [
    list.length > 1 ? h('p', { class: 'fig-no' }, t('result.figure.no', { n: i + 1 })) : null,
    figure(q, f, `fig-${q.id}-${side}-${i}`, o, list.length > 1 ? i + 1 : 0),
  ]));
}

function figure(q: Question, f: Figure, id: string, o: FigureOptions, no: number): HTMLElement {
  const url = figureUrl(q.bank, f.hash);
  const alt = altOf(f, o.no);
  const box = h('button', { class: 'fig', type: 'button', id, 'data-focus': id });
  box.style.setProperty('--fw', String(f.w));
  box.style.setProperty('--fh', String(f.h));
  let slow = 0;
  let tries = 0;
  const load = (): void => {
    const img = h('img', {
      alt, lang: f.alt ? htmlLang(f.lang) : null, width: f.w, height: f.h, draggable: 'false',
      loading: o.eager ? 'eager' : 'lazy', decoding: o.eager ? 'sync' : 'async',
    });
    const note = h('span', { class: 'fig-wait', 'aria-hidden': 'true', hidden: true }, t('result.figure.loading'));
    slow = window.setTimeout(() => { note.hidden = img.complete; }, 1000);
    img.addEventListener('load', () => {
      window.clearTimeout(slow);
      note.remove();
    });
    img.addEventListener('error', () => {
      window.clearTimeout(slow);
      tries += 1;
      if (tries === 1) window.setTimeout(load, 1500);
      else failed();
    });
    img.src = url;
    box.classList.remove('failed');
    box.replaceChildren(
      h('span', { class: 'sr-only' }, no ? `${t('result.figure.no', { n: no })} ` : '', t('result.figure.enlarge')),
      img, note, h('span', { class: 'fig-mag', 'aria-hidden': 'true' }, miniIcon('zoom', 'mi'), t(matches(TOUCH_MQ) ? 'result.figure.tap' : 'result.figure.click')));
  };
  const failed = (): void => {
    box.classList.add('failed');
    box.replaceChildren(h('span', { class: 'fig-err' },
      h('b', null, t('result.figure.failed')), f.alt ? h('span', { lang: htmlLang(f.lang) }, f.alt) : null,
      h('span', { class: 'btn fig-again' }, t('result.figure.again'))),
    // the line under the picture keeps its room, so the box has exactly the same height
    h('span', { class: 'fig-mag', 'aria-hidden': 'true' }, '\u00a0'));
  };
  const act = (): void => {
    if (box.classList.contains('failed')) {
      // An <img> cannot tell a lost session from a lost network: ask first (shows the sign-in page when it ended)
      checkSession();
      tries = 0;
      load();
    } else if (box.querySelector('img')?.naturalWidth) openViewer(url, f, alt, id); // not before the picture is there: the viewer would stay empty
  };
  box.addEventListener('click', act);
  // A pinch on the small picture means "larger": the second finger opens the viewer instead of zooming the page
  box.addEventListener('touchstart', (e) => { if (e.touches.length === 2 && !box.classList.contains('failed')) act(); }, { passive: true });
  load();
  return box;
}

// Pictures fetched ahead stay referenced, so the browser keeps them decoded
const ahead: HTMLImageElement[] = [];
/** Fetches the pictures of a side ahead (never an explanation picture in an exam: the caller decides) */
export function preloadFigures(wanted: Array<[Question | undefined, FigureSide]>, lang: Lang): void {
  ahead.splice(0, ahead.length, ...wanted.flatMap(([q, side]) => (q ? figuresOf(q, side, lang).map((f) => {
    const img = new Image();
    img.src = figureUrl(q.bank, f.hash);
    return img;
  }) : [])));
}

// ---- the viewer ----
let viewer: HTMLDialogElement | null = null;
const isFigEntry = (s: unknown): boolean => typeof s === 'object' && s !== null && (s as { figView?: unknown }).figView === true;
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  window.addEventListener('popstate', () => {
    if (isAppMode()) return;
    if (viewer && !isFigEntry(history.state)) viewer.close();
    // Forward reached the entry a closed viewer left behind: step back over it
    else if (!viewer && isFigEntry(history.state)) history.back();
  });
}

function openViewer(url: string, f: Figure, alt: string, returnTo: string): void {
  if (viewer) return;
  listen();
  const pic = { w: f.w, h: f.h };
  const img = h('img', { src: url, alt, lang: f.alt ? htmlLang(f.lang) : null, draggable: 'false' });
  const stage = h('div', { class: 'fig-stage' }, img);
  const d = h('dialog', { class: 'fig-view', 'aria-label': t('result.figure.view') },
    stage,
    h('button', { class: 'fig-ctl fig-x', type: 'button', 'aria-label': t('common.close'), onclick: () => d.close() }, miniIcon('x', 'mi')),
    h('div', { class: 'fig-zoom' },
      h('button', { class: 'fig-ctl', type: 'button', 'aria-label': t('result.figure.out'), onclick: () => step(1 / 1.5) }, miniIcon('minus', 'mi')),
      h('button', { class: 'fig-ctl', type: 'button', 'aria-label': t('result.figure.in'), onclick: () => step(1.5) }, miniIcon('plus', 'mi'))));

  let at: Place = { x: 0, y: 0, width: 1 };
  const room = (): { w: number; h: number } => ({ w: stage.clientWidth, h: stage.clientHeight });
  const paint = (p: Place, smooth = false): void => {
    at = p;
    img.classList.toggle('smooth', smooth);
    img.style.width = `${pic.w}px`;
    img.style.transform = `translate(${p.x}px, ${p.y}px) scale(${p.width / pic.w})`;
    stage.classList.toggle('large', p.width > containWidth(pic, room()) + 1);
  };
  const step = (k: number): void => {
    const s = room();
    paint(zoomAt(pic, s, at, at.width * k, s.w / 2, s.h / 2), true);
  };
  const pan = (dx: number, dy: number, smooth = false): void => paint(settle(pic, room(), { ...at, x: at.x + dx, y: at.y + dy }), smooth);

  // One finger / the mouse moves, two fingers zoom, a tap switches between the opening size and 2.5 times it; a tap beside
  // the picture closes
  const on = new Map<number, { x: number; y: number }>();
  let moved = 0;
  let downAt = 0;
  let pinched = false;
  let beside = false;
  stage.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    stage.setPointerCapture(e.pointerId);
    on.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (on.size === 1) {
      moved = 0;
      pinched = false;
      beside = false;
      downAt = e.timeStamp;
    } else pinched = true;
  });
  stage.addEventListener('pointermove', (e) => {
    const was = on.get(e.pointerId);
    if (!was) return;
    const now = { x: e.clientX, y: e.clientY };
    moved += Math.hypot(now.x - was.x, now.y - was.y);
    if (on.size === 1) pan(now.x - was.x, now.y - was.y);
    else {
      const other = [...on].find(([k]) => k !== e.pointerId)?.[1];
      if (other) {
        const before = Math.hypot(was.x - other.x, was.y - other.y) || 1;
        const k = Math.hypot(now.x - other.x, now.y - other.y) / before;
        const z = zoomAt(pic, room(), at, at.width * k, (now.x + other.x) / 2, (now.y + other.y) / 2);
        paint(settle(pic, room(), { ...z, x: z.x + (now.x - was.x) / 2, y: z.y + (now.y - was.y) / 2 }));
      }
    }
    on.set(e.pointerId, now);
  });
  const up = (e: PointerEvent): void => {
    if (!on.delete(e.pointerId) || e.type === 'pointercancel' || pinched || moved > 10 || e.timeStamp - downAt > 500) return;
    const s = room();
    const inside = e.clientX >= at.x && e.clientX <= at.x + at.width && e.clientY >= at.y && e.clientY <= at.y + (at.width * pic.h) / pic.w;
    if (!inside) {
      beside = true;
      return;
    }
    const base = openWidth(pic, s);
    paint(at.width > base * 1.05 ? opened(pic, s) : zoomAt(pic, s, at, base * 2.5, e.clientX, e.clientY), true);
  };
  stage.addEventListener('pointerup', up);
  stage.addEventListener('pointercancel', up);
  // Closed by the click that follows, not when the finger leaves: the click would reach the page underneath (an answer, a link)
  stage.addEventListener('click', () => {
    if (beside) d.close();
  });
  // The wheel moves an enlarged picture; a pinch on a trackpad arrives as wheel + ctrl and zooms
  d.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.ctrlKey) paint(zoomAt(pic, room(), at, at.width * Math.exp(-e.deltaY / 200), e.clientX, e.clientY));
    else pan(-e.deltaX, -e.deltaY);
  }, { passive: false });
  d.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] }[e.key];
    if (move) pan(move[0] ?? 0, move[1] ?? 0, true);
    else if (e.key === '+' || e.key === '=') step(1.5);
    else if (e.key === '-') step(1 / 1.5);
    else return;
    e.preventDefault();
  });
  const resized = (): void => paint(opened(pic, room()));
  window.addEventListener('resize', resized);
  d.addEventListener('close', () => {
    window.removeEventListener('resize', resized);
    viewer = null;
    d.remove();
    // Only while OUR entry is the current one: after a page change this handler runs late, and going back would undo the change
    if (!isAppMode() && isFigEntry(history.state)) history.back();
    // The page may have been redrawn underneath: the picture is found again by its id
    document.getElementById(returnTo)?.focus({ preventScroll: true });
    // A toast lies under an open dialog: the 30-minute notice of a timed exam is shown again if it came meanwhile
    repeatExamNotice();
  });

  if (!isAppMode()) {
    const base = typeof history.state === 'object' && history.state !== null ? history.state as object : {};
    history.pushState({ ...base, figView: true }, '', location.hash);
  }
  viewer = d;
  document.body.append(d);
  d.showModal();
  d.querySelector<HTMLElement>('.fig-x')?.focus({ preventScroll: true });
  paint(opened(pic, room()));
}
