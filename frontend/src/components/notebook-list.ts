// v3.9: the wrong-answer notebook as a folding list. A closed row shows the question in two lines, how often it was missed and
// its way out of the notebook (one pencil circle per right answer in a row that is needed, shaded when it is there). A tap opens
// the whole question without its answer, so one can think first; "Show the answer" adds the marks, the explanation and the memory aid.
// Also here: the bar above the list (how many questions are how near to leaving) and the list's one language switch.
import '../styles/review.css';
import '../styles/notebook.css';
import type { Lang, Shown } from '../domain/language.ts';
import { baseLang, hasLang, htmlLang, LANG_LABEL, shown, SWITCH_ORDER } from '../domain/language.ts';
import { circlePoly, hachure, rng, sketchCircle, sketchLine } from '../domain/sketch.ts';
import { leftOf } from '../domain/weak-pick.ts';
import { t, tn } from '../i18n/index.ts';
import { onRouteChange } from '../state/actions.ts';
import { S } from '../state/store.ts';
import type { Question } from '../types/api.ts';
import { h, paras } from '../utils/dom.ts';
import { fitBoard } from './chalk-board.ts';
import { strokes, svg } from '../utils/svg.ts';
import { aiSetMark, bankName, kindLabel } from './common.ts';
import { figureBlock } from './figure.ts';
import { miniIcon } from './mini-icons.ts';
import { answerReview, explainBlocks } from './review.ts';

/** The open rows of this visit: the question alone, or with its answer. A row that is closed starts with the question again. */
const opened = new Map<string, 'question' | 'answer'>();
/** How high the rows of the last list are, by their question (without the borders). The browser says it by itself after its own layout, so a
 *  redraw has nothing to measure */
const heights = new Map<string, number>();
const watch = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((seen) => {
  // (a row that has left the page is 0 high)
  for (const x of seen) if (x.contentRect.height) heights.set((x.target as HTMLElement).dataset.q!, x.contentRect.height);
});
/** The language picked for the whole list; null: the question language of the settings */
let lang: Lang | null = null;
onRouteChange((from) => {
  if (from.name !== 'wrong') return;
  opened.clear();
  heights.clear();
  watch?.disconnect();
  lang = null;
});

export const notebookLang = (): Lang => lang ?? S.settings.questionLang;

// ---------------------------------------------------------------- the way out: circles and bar

const DOT = 16;
/** The two drawings, made once and copied: a notebook can have hundreds of rows */
const dots: { on?: SVGSVGElement; off?: SVGSVGElement } = {};
function dot(on: boolean): Node {
  const k = on ? 'on' : 'off';
  const box = { w: DOT, h: DOT };
  const c = { x: DOT / 2, y: DOT / 2 };
  const pic = dots[k] ??= svg('svg', { class: `nb-dot ${k}`, viewBox: `0 0 ${DOT} ${DOT}`, width: DOT, height: DOT, 'aria-hidden': 'true', focusable: 'false' },
    ...(on ? [svg('path', { d: hachure(circlePoly(c, 5.4, 16), 1.7, -48, rng(31), box), class: 'nb-dot-fill' })] : []),
    ...strokes(sketchCircle(c, 5.8, rng(on ? 32 : 33), box), 'nb-dot-line'));
  return pic.cloneNode(true);
}

/** The bar and its two numbers: one right answer away (green), further away (orange) */
export function notebookMeter(near: number, far: number, masterStreak: number): HTMLElement {
  const H = 14;
  const art = svg('svg', { 'aria-hidden': 'true', focusable: 'false' });
  const bar = h('div', { class: 'nb-bar' }, art);
  fitBoard(bar, 'meter', (w) => {
    const box = { w, h: H };
    const all = Math.max(1, near + far);
    // A part that exists is always wide enough to be seen
    const cut = !near ? 0 : !far ? w : Math.min(w - 14, Math.max(14, Math.round((w * near) / all)));
    const part = (x1: number, x2: number, cls: string, seed: number): SVGElement[] => {
      if (x2 - x1 < 4) return [];
      const [a, b, c, d] = [{ x: x1, y: 2 }, { x: x2, y: 2 }, { x: x2, y: H - 2 }, { x: x1, y: H - 2 }];
      return [
        svg('path', { d: hachure([a!, b!, c!, d!], 4, -52, rng(seed), box), class: `nb-ink ${cls}` }),
        ...[[a, b], [b, c], [c, d], [d, a]].flatMap(([p, q], i) => strokes(sketchLine(p!, q!, rng(seed + 1 + i), box), `nb-ink ${cls}`)),
      ];
    };
    art.setAttribute('viewBox', `0 0 ${w} ${H}`);
    art.setAttribute('width', String(w));
    art.setAttribute('height', String(H));
    art.replaceChildren(...part(1, far ? cut - 2 : w - 1, 'near', 60), ...part(near ? cut + 2 : 1, w - 1, 'far', 70));
  });
  const key = (cls: string, text: string, n: number): HTMLElement =>
    h('li', { class: cls }, h('span', { class: 'nb-key' }), h('b', { class: 'num' }, n), h('span', null, text));
  return h('section', { class: 'nb-meter', 'aria-label': t('records.wrong.meter') },
    bar,
    h('ul', { class: 'nb-legend' },
      near ? key('near', t('records.wrong.near'), near) : null,
      far ? key('far', t('records.wrong.far', { n: masterStreak }), far) : null),
    h('p', { class: 'nb-rule' }, tn('records.wrong.rule', near + far, { k: masterStreak })));
}

// ---------------------------------------------------------------- the language of the list

/** One switch for every row; null when the questions have one language only */
export function notebookSwitch(qs: readonly Question[], onPick: () => void): HTMLElement | null {
  const have = SWITCH_ORDER.filter((l) => qs.some((q) => hasLang(q, l)));
  if (have.length < 2) return null;
  const now = notebookLang();
  // A list in the language of the settings that no question has: shown is the base language of the first one
  const on = have.includes(now) ? now : baseLang(qs[0]!);
  const box = h('div', { class: 'seg nb-lang', role: 'group', 'aria-label': t('quiz.lang.label') });
  for (const l of have) {
    box.append(h('button', {
      type: 'button', lang: htmlLang(l), id: `nb-lang-${l}`, 'aria-pressed': String(l === on), 'aria-label': LANG_LABEL[l],
      onclick: (e: MouseEvent) => {
        lang = l;
        for (const b of box.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        onPick();
      },
    }, h('span', { class: 'l-full' }, LANG_LABEL[l]), h('span', { class: 'l-short', 'aria-hidden': 'true' }, { en: 'EN', zh: '中', ja: '日' }[l])));
  }
  return box;
}

// ---------------------------------------------------------------- the rows

/** The question as it is asked: options or statements with their choices, nothing marked */
function asked(q: Question, view: Shown): HTMLElement {
  if (q.kind === 'hotspot') {
    return h('div', { class: 'hs' }, q.items.map((it, i) => h('div', { class: 'hs-item' },
      h('span', { class: 'hs-no' }, i + 1),
      h('p', { lang: htmlLang(view.lang), class: 'pre' }, view.itemText(i)),
      h('ul', { class: 'nb-choices' }, it.choices.map((_, j) => h('li', { lang: htmlLang(view.choiceLang(i, j)) }, view.choiceText(i, j)))))));
  }
  return h('div', { class: 'opts' + (q.kind === 'multi' ? ' multi' : '') }, q.options.map((o, i) => h('div', { class: 'opt review' },
    h('span', { class: 'bubble' }, o.key), h('div', { class: 'body' }, h('span', { class: 't', lang: htmlLang(view.lang) }, view.optionText(i))))));
}

/** What an open row holds: the question is in here and not in the row's button, so it has the full width and its words can be selected */
function body(q: Question, view: Shown, want: Lang, no: number, onAnswer: () => void): HTMLElement[] {
  const source = S.banks.length > 1 ? t('result.q.source', { bank: bankName(q.bank), sheet: q.sheet }) : q.sheet;
  const top = [h('div', { class: 'stem' }, paras(view.stem.trim(), undefined, htmlLang(view.lang))), h('p', { class: 'nb-src' }, h('span', { class: 'badge' }, kindLabel(q)), aiSetMark(q.bank), h('span', { class: 'nb-src-t' }, source)),
    figureBlock(q, 'stem', want, { no })];
  const st = S.progress?.questions?.[q.id];
  const parts = opened.get(q.id) === 'answer'
    ? ((a) => [...top, a.body, a.verdict, ...explainBlocks(q, view.lang, { want, no }),
      st ? h('p', { class: 'stats' }, t('records.wrong.stats', { wrong: st.wrong, attempts: st.attempts, streak: st.streak })) : null])(answerReview(q, view, null, false, false))
    : [...top, asked(q, view), h('button', { class: 'btn nb-show', type: 'button', id: `nb-a-${q.id}`, onclick: onAnswer }, miniIcon('eye', 'nb-eye'), t('records.wrong.show'))];
  return parts.filter((x): x is HTMLElement => !!x);
}

/** `px`: the height the row had until now. The browser skips the rows outside the screen (notebook.css) and would only guess it */
function row(q: Question, no: number, masterStreak: number, px?: number): HTMLElement {
  const want = notebookLang();
  const view = shown(q, want);
  const st = S.progress?.questions?.[q.id];
  const id = `nb-b-${q.id}`;
  const left = leftOf(st, masterStreak);
  const box = h('div', { class: 'nb-body', id, tabindex: '-1', role: 'group', 'aria-label': t('records.wrong.body') });
  const btn = h('button', { class: 'nb-row', type: 'button', id: `nb-q-${q.id}`, 'aria-controls': id },
    h('span', { class: 'nb-stem', lang: htmlLang(view.lang) }, view.stem.trim()),
    h('span', { class: 'nb-side' },
      h('span', { class: 'nb-dots', title: t('records.wrong.leftChip', { n: left }) },
        Array.from({ length: masterStreak }, (_, i) => dot(i < masterStreak - left)),
        h('span', { class: 'sr-only' }, t('records.wrong.leftChip', { n: left }))),
      miniIcon('chevDown', 'nb-chev')),
    h('span', { class: 'nb-sub' },
      h('span', { class: 'nb-bank' }, S.banks.length > 1 ? bankName(q.bank) : q.sheet),
      h('span', { class: 'nb-miss' }, tn('records.wrong.missed', st?.wrong ?? 1))));
  const el = h('li', { class: 'nb-item', 'data-q': q.id }, h('h3', { class: 'nb-h' }, btn), box);
  if (px) el.style.containIntrinsicHeight = `auto ${px}px`;
  /** `by`: opened by a tap just now (it comes in softly; a page that is drawn again stands still) */
  const paint = (by = false): void => {
    const on = opened.has(q.id);
    el.classList.toggle('open', on);
    btn.setAttribute('aria-expanded', String(on));
    box.hidden = !on;
    box.classList.toggle('nb-in', by && on);
    box.replaceChildren(...(on ? body(q, view, want, no, () => {
      opened.set(q.id, 'answer');
      paint();
      // The pressed button is gone: the reader goes on in the answer
      box.focus({ preventScroll: true });
    }) : []));
  };
  btn.addEventListener('click', () => {
    if (!opened.delete(q.id)) opened.set(q.id, 'question');
    paint(true);
  });
  paint();
  return el;
}

export interface NotebookList {
  el: HTMLElement;
  show: (qs: readonly Question[]) => void;
}

export function notebookList(masterStreak: number): NotebookList {
  const el = h('ul', { class: 'nb-list' });
  return {
    el,
    show: (qs) => {
      watch?.disconnect();
      el.replaceChildren(...qs.map((q, i) => {
        const x = row(q, i + 1, masterStreak, heights.get(q.id));
        watch?.observe(x);
        return x;
      }));
    },
  };
}
