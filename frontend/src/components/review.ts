// Shared review rendering, used by the result page, the exam-record detail, the wrong-answer review and (its parts) the
// feedback of the practice page:
//   · reviewItem(): one question with your answer and the correct answer (or only the correct answer), hotspot per-item
//     verdicts, explanation, memory aid, note and the per-question stats line, plus (v0.6.5) its own English / 中文 / 日本語
//     switch. The switch starts at the question language from the settings and changes only that card: its question text,
//     options, explanation and memory aid. Languages the question lacks are greyed out. (It replaces the old separate
//     "Chinese translation" fold.)
//   · reviewParts(): the correct / wrong strip (collapsed to a summary row on phones), the "wrong only / all" switch and the list
//     of review items (review-list.ts draws a long one step by step), and `jump(i)` (scrolls card i below the pinned top bar).
//   · answerReview() / explainBlocks(): the answer part and the explanation part of a card, for the practice page.
// Question content is shown with the lang attribute of the language it is in; every label goes through the "result.*" catalog.
import { emptyArt } from '../art/index.ts';
import '../styles/review.css';
import '../styles/records.css';
import { aiControls } from '../domain/ai-plus.ts';
import { inNotebook, masterStreakOf, stateOf, type Answer } from '../domain/grading.ts';
import { explainOf, htmlLang, shown, type Lang, type LangText, type Shown } from '../domain/language.ts';
import { isFar } from '../domain/review-window.ts';
import { t, tn, type MsgKey } from '../i18n/index.ts';
import { onRouteChange } from '../state/actions.ts';
import { S } from '../state/store.ts';
import type { Question } from '../types/api.ts';
import { h, isAppScroll, paras, scrollToY, svgMark, type Child } from '../utils/dom.ts';
import { toast } from '../utils/toast.ts';
import { reanchorAiPanel } from './ai-panel.ts';
import { aiPlusNow, studyDock, studyState, type StudyTarget } from './ai-plus-controls.ts';
import { aiSetMark, bankName, kindLabel } from './common.ts';
import { figureBlock } from './figure.ts';
import { langSwitch } from './lang-switch.ts';
import { miniIcon } from './mini-icons.ts';
import { reviewList, type ListCard } from './review-list.ts';

export interface ReviewEntry {
  q: Question;
  /** What was picked (letters, or one choice index per hotspot item); null / undefined = unanswered. Ignored when showMine is false. */
  ans: Answer;
  correct: boolean;
  /** v1.1 (TL-7): an exam question that was not completed: not wrong, shown with its own neutral verdict */
  unanswered?: boolean;
  /** v3.9 (with `unanswered`): a practice question that was not checked: the same, in neutral grey and by its own name */
  unchecked?: boolean;
}

export interface ReviewOptions {
  /** Number shown in the heading ("Question 3") */
  no: number;
  /** false: only the correct answer is shown (wrong-answer review). Default true. */
  showMine?: boolean;
  /** The question was retired from its bank (shows a badge) */
  retired?: boolean;
  /** Replaces the default per-question stats line (null = no stats line). Without it, a card read for another user (`who`) has none: the stats are the reader's own. */
  stats?: HTMLElement | null;
  /** v2.7: the name of the user whose answers an administrator reads; the card then speaks about that user ("Lee's choice") */
  who?: string;
  /**
   * v0.9, AI+ only: where the AI analysis of each card belongs (result page or record detail). Without it, or when the
   * account has no AI+ feature, a card shows no AI control at all.
   */
  ai?: {
    page: 'result' | 'detail';
    mode: 'practice' | 'exam';
    key: string | null;
    startedAt: number | null;
    recordId: number | null;
  };
}

/** v1.1: `open` = the not-completed questions of an exam (TL-7); only offered when there are some */
export type ReviewFilter = 'wrong' | 'open' | 'all';

/** One row of reviewParts(): whether it was answered correctly, and how to draw it (drawn lazily, once). */
export interface ReviewRow {
  correct: boolean;
  /** v1.1: not completed (never true for a correct row) */
  unanswered?: boolean;
  /** v3.9 (with `unanswered`): a practice question that was not checked */
  unchecked?: boolean;
  render: () => HTMLElement;
}

/**
 * The language a card was switched to, by question id. Kept while the page stays (a redraw of the page, for example when the
 * record id of a fresh result arrives, keeps every card's choice) and forgotten when another page opens: cards then start
 * again at the question language from the settings.
 */
const cardLang = new Map<string, Lang>();
/** v3.8: the list whose question strip is unfolded on a phone: a redraw of the page leaves it open */
let stripOpen: string | null = null;
onRouteChange(() => {
  cardLang.clear();
  stripOpen = null;
});

const letters = (a: Answer): string[] => (Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : []);
const langAttr = (l: Lang | null): string | null => (l ? htmlLang(l) : null);

/** Puts an element where `{name}` stands in an already translated text (keeps word order right in every language). */
function withEl(text: string, name: string, el: HTMLElement): Child[] {
  const mark = `{${name}}`;
  const i = text.indexOf(mark);
  if (i < 0) return [text, ' ', el];
  return [text.slice(0, i), el, text.slice(i + mark.length)];
}

/**
 * "Answered 5 times so far (2 wrong); still in the wrong-answer notebook." as one chip row "↻ 5 · ✗ 2 · Notebook" (RS-5).
 * The full sentence is the accessible name and what a tap shows (phones have no hover tip).
 */
function statsLine(q: Question): HTMLElement | null {
  const st = S.progress?.questions?.[q.id];
  if (!st) return null;
  const inBook = inNotebook(st, masterStreakOf(S.progress));
  const key: MsgKey = inBook ? 'result.stats.inNotebook' : st.wrong ? 'result.stats.left' : 'result.stats';
  const sentence = tn(key, st.attempts, { wrong: st.wrong });
  const tail = inBook ? t('result.stats.chipNotebook') : st.wrong ? t('result.stats.chipLeft') : null;
  const chip = (cls: string, text: string | number): HTMLElement => h('span', { class: 'stat-chip ' + cls, 'aria-hidden': 'true' }, text);
  return h('p', { class: 'stats' },
    h('button', { class: 'stats-chips', type: 'button', 'aria-label': sentence, title: sentence, onclick: () => toast(sentence) },
      chip('att', '↻ ' + st.attempts),
      chip('wr', '✗ ' + st.wrong),
      tail ? chip('nb', tail) : null));
}

function choiceBody(q: Question, view: Shown, mine: string[] | null, who?: string): HTMLElement {
  const right = q.answer as string[];
  return h('div', { class: 'opts' + (q.kind === 'multi' ? ' multi' : '') }, q.options.map((o, oi) => {
    const isAns = right.includes(o.key);
    const picked = !!mine && mine.includes(o.key);
    const tags = [
      isAns ? h('span', { class: 'tag g' }, t('result.q.correctTag')) : null,
      picked ? h('span', { class: 'tag ' + (isAns ? 'k' : 'ng') }, who ? t('result.q.mineTagOf', { name: who }) : t('result.q.mineTag')) : null,
    ].filter((x): x is HTMLSpanElement => !!x);
    return h('div', { class: 'opt review' + (isAns ? ' is-ans' : '') + (picked && !isAns ? ' is-bad' : '') },
      h('span', { class: 'bubble' }, o.key),
      h('div', { class: 'body' },
        // the text first: it stays where it was before the check, the tags take the end of its last line (main.css .opt.review)
        h('span', { class: 't', lang: htmlLang(view.lang) }, view.optionText(oi)),
        tags.length ? h('div', { class: 'tags' }, tags) : null));
  }));
}

function choiceVerdict(q: Question, mine: string[] | null, correct: boolean, who?: string, notJudged = false): HTMLElement {
  const sep = t('common.listSep');
  const right = (q.answer as string[]).join(sep);
  const key = h('span', { class: 'vp' }, withEl(t('result.q.key'), 'a', h('b', { class: 'r' }, right)));
  if (!mine) return h('p', { class: 'verdict' }, key);
  // Each chosen letter follows its option (v0.7.5): green when it is one of the correct answers, orange when it is not, so a
  // partly right multiple choice shows both colours. "Not answered" is one word: orange, or (v3.9) plain where nothing is judged.
  const rightKeys = q.answer as string[];
  const mineEl = mine.length
    ? h('span', null, mine.flatMap((k, i) => [i ? sep : null, h('b', { class: rightKeys.includes(k) ? 'r' : 'w' }, k)]))
    : h('b', { class: notJudged ? 'none' : correct ? 'r' : 'w' }, t('result.q.unanswered'));
  return h('p', { class: 'verdict' },
    h('span', { class: 'vp' }, withEl(who ? t('result.q.mineOf', { name: who }) : t('result.q.mine'), 'a', mineEl)),
    key);
}

function hotspotBody(q: Question, view: Shown, ans: Answer, showMine: boolean, who?: string): { body: HTMLElement; okN: number } {
  const right = q.answer as number[];
  const mineAt = (k: number): number | null => {
    const v = Array.isArray(ans) ? ans[k] : null;
    return typeof v === 'number' ? v : null;
  };
  const itemLang = htmlLang(view.lang);
  let okN = 0;
  const body = h('div', { class: 'hs' }, q.items.map((_, k) => {
    const want = right[k] ?? -1;
    const keyText = h('b', { class: 'g', lang: htmlLang(view.choiceLang(k, want)) }, view.choiceText(k, want));
    if (!showMine) {
      return h('div', { class: 'hs-item' },
        h('span', { class: 'hs-no' }, k + 1),
        h('p', { lang: itemLang, class: 'pre' }, view.itemText(k)),
        h('div', { class: 'hsa' }, h('span', null, withEl(t('result.q.key'), 'a', keyText))));
    }
    const mine = mineAt(k);
    const ok = mine === want;
    if (ok) okN++;
    const mineText = mine == null ? t('result.q.unanswered') : view.choiceText(k, mine) || t('result.q.unanswered');
    return h('div', { class: 'hs-item ' + (ok ? 'rv-ok' : 'rv-ng') },
      h('span', { class: 'hs-no' }, k + 1),
      h('p', { lang: itemLang, class: 'pre' }, view.itemText(k)),
      h('div', { class: 'hsa' },
        h('span', { class: 'tag ' + (ok ? 'g' : 'ng') }, ok ? t('result.q.correct') : t('result.q.wrong')),
        h('span', null, withEl(who ? t('result.q.youChoseOf', { name: who }) : t('result.q.youChose'), 'a',
          // the chosen choice as a solid green (right) or orange (wrong) key; "not answered" is plain text (nothing was chosen)
          h('b', { class: mine == null ? 'none' : ok ? 'g' : 'r', lang: mine == null ? null : htmlLang(view.choiceLang(k, mine)) }, mineText))),
        ok ? null : h('span', null, withEl(t('result.q.key'), 'a', keyText))));
  }));
  return { body, okN };
}

/**
 * The answer part of a card in the language of `view`: the options (or hotspot items) marked right / wrong / chosen, and
 * the verdict line. showMine false: only the correct answer (wrong-answer review).
 */
export function answerReview(q: Question, view: Shown, ans: Answer, correct: boolean, showMine = true, notJudged = false, who?: string): { body: HTMLElement; verdict: HTMLElement } {
  if (q.kind === 'hotspot') {
    // a not-completed question is not judged (v1.1): its items get no right / wrong verdict, only the right answers show
    const judged = showMine && !notJudged;
    const hs = hotspotBody(q, view, ans, judged, who);
    const n = q.items.length;
    const verdict = judged
      ? h('p', { class: 'verdict' }, withEl(tn('result.q.hsVerdict', n), 'ok', h('b', { class: correct ? 'r' : 'w' }, hs.okN)))
      : h('p', { class: 'verdict' }, tn('result.q.hsRule', n));
    return { body: hs.body, verdict };
  }
  const mine = showMine ? letters(ans) : null;
  return { body: choiceBody(q, view, mine, who), verdict: choiceVerdict(q, mine, correct, who, notJudged) };
}

/**
 * The explanation, memory aid and answer note of a question in a language (six-column questions have their own per
 * language; older ones show their single explanation in every language). Empty parts are left out.
 * v3.7: the explanation's pictures come first, above the text: they are meant to be understood before reading. This is the only
 * place that asks for them, so an open question can never show one.
 */
export function explainBlocks(q: Question, lang: Lang, fig: { want: Lang; no: number; eager?: boolean }): Array<HTMLElement | null> {
  const ex = explainOf(q, lang);
  const text = (x: LangText, tag: 'p' | 'span', cls?: string): HTMLElement => h(tag, { class: cls, lang: langAttr(x.lang) }, x.text);
  return [
    figureBlock(q, 'explain', fig.want, fig),
    ex.explanation.text ? h('div', { class: 'explain' }, h('h4', null, t('result.q.explain')), text(ex.explanation, 'p', 'pre')) : null,
    ex.mnemonic.text ? h('div', { class: 'mnemo' }, h('h4', null, t('result.q.mnemonic')), text(ex.mnemonic, 'p')) : null,
    ex.note.text ? h('p', { class: 'note' }, withEl(t('result.q.note'), 'note', text(ex.note, 'span'))) : null,
  ];
}

/** One question in review form, with its own language switch. */
export function reviewItem(e: ReviewEntry, opts: ReviewOptions): HTMLElement {
  const { q } = e;
  const showMine = opts.showMine !== false;
  const unanswered = stateOf(q, e.ans) === 0;
  // v1.1 (TL-7): a not-completed exam question has its own neutral verdict (not red); records from before v1.1 and practice
  // keep v1.0's "Not answered" in the wrong colour
  const status = !showMine ? null : e.correct
    ? h('span', { class: 'badge ok' }, t('result.q.correct'))
    : e.unanswered
      ? h('span', { class: 'badge ' + (e.unchecked ? 'unchecked' : 'open') }, t(e.unchecked ? 'result.q.unchecked' : 'result.q.notCompleted'))
      : h('span', { class: 'badge ng' }, unanswered ? t('result.q.unanswered') : t('result.q.wrong'));
  const source = S.banks.length > 1 ? t('result.q.source', { bank: bankName(q.bank), sheet: q.sheet }) : q.sheet;
  const stats = opts.stats !== undefined ? opts.stats : opts.who ? null : statsLine(q);
  const paper = h('div', { class: 'paper' });

  // Draws the card's content in a language (the effective one: a language the question lacks falls back to its base)
  const draw = (want: Lang, focusSwitch: boolean): void => {
    const view = shown(q, want);
    const { body, verdict } = answerReview(q, view, e.ans, e.correct, showMine, !e.correct && !!e.unanswered, opts.who);
    const sw = langSwitch(q, view.lang, (l) => {
      cardLang.set(q.id, l);
      draw(l, true);
    });
    // v1.0, AI+ accounts only: ONE AI+ dock per card, right under the answer line (spec 2.4). The panel fills it with its
    // collapsed bar (or the live panel); the dock holds nothing but that bar, so the head carries only the language switch.
    let dock: HTMLElement | null = null;
    if (opts.ai && aiPlusNow().show) {
      const target: StudyTarget = {
        page: opts.ai.page, mode: opts.ai.mode, key: opts.ai.key, startedAt: opts.ai.startedAt, recordId: opts.ai.recordId,
        questionId: q.id, no: opts.no, qlang: () => shown(q, cardLang.get(q.id) ?? S.settings.questionLang).lang,
      };
      const spec = aiControls(opts.ai.page)[0];
      if (spec) dock = studyDock(target, spec, studyState(target));
    }
    paper.replaceChildren(
      h('div', { class: 'phead' },
        h('b', { class: 'num', role: 'heading', 'aria-level': '3' },
          h('span', { class: 'rv-no-full' }, t('result.q.no', { n: opts.no })),
          h('span', { class: 'rv-no-short', 'aria-hidden': 'true' }, t('result.q.noShort', { n: opts.no }))),
        status,
        h('span', { class: 'badge rv-kind', title: kindLabel(q) },
          h('span', { class: 'rv-kind-full' }, kindLabel(q)),
          h('span', { class: 'rv-kind-short', 'aria-hidden': 'true' }, t(q.kind === 'hotspot' ? 'result.kind.hotspot.short' : q.kind === 'multi' ? 'result.kind.multi.short' : 'result.kind.single.short'))),
        aiSetMark(q.bank),
        opts.retired ? h('span', { class: 'badge retired' }, t('result.q.retired')) : null,
        sw),
      h('p', { class: 'rv-src', title: source }, source),
      ...[
        opts.retired ? h('p', { class: 'rv-retired' }, t('result.q.retiredHint')) : null,
        h('div', { class: 'stem' }, paras(view.stem, undefined, htmlLang(view.lang))),
        figureBlock(q, 'stem', want, { no: opts.no }),
        body,
        verdict,
        dock,
        ...explainBlocks(q, view.lang, { want, no: opts.no }),
        stats,
      ].filter((x): x is HTMLElement => !!x));
    // Switching redraws the card: the focus goes back to the pressed button instead of being lost
    if (focusSwitch) sw.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
    // The redraw replaced the dock of an open panel: the panel follows the new one (a card that is only being built has none yet)
    if (opts.ai && paper.isConnected) reanchorAiPanel();
  };
  draw(cardLang.get(q.id) ?? S.settings.questionLang, false);

  return h('article', { class: 'rv' + (showMine && e.correct ? ' good' : showMine && e.unchecked ? ' unchecked' : ''), tabindex: '-1', 'aria-label': t('result.q.no', { n: opts.no }) }, paper);
}

/** What reviewParts() returns: the three elements in display order, the strip alone, and the jump to one card. */
export interface ReviewParts {
  els: HTMLElement[];
  strip: HTMLElement;
  /** Scrolls card `i` into view below the pinned top bar (`--top-h`), shows it first when the filter hides it, and moves focus to it. */
  jump: (i: number) => void;
}

/** How many frames a jump may still correct its place, when the bar at the top slid away or a card changed its height; and for how long */
const SETTLE_FRAMES = 6;
const SETTLE_MS = 3000;
/** The jump under way: a newer one ends the corrections of the one before */
let jumpNo = 0;

/** Scrolls to a card of a list: glides when it is near, else goes there at once */
function goToCard(el: HTMLElement): void {
  const aim = (): number => Math.max(0, el.getBoundingClientRect().top + window.scrollY - topInset() - JUMP_GAP);
  const far = isFar(aim() - window.scrollY, window.innerHeight);
  scrollToY(aim(), !far);
  el.focus({ preventScroll: true });
  const no = ++jumpNo;
  const end = performance.now() + SETTLE_MS;
  let left = SETTLE_FRAMES;
  let y = window.scrollY;
  let asked = NaN;
  const stop = (): void => {
    left = 0;
  };
  const own = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
  for (const ev of own) window.addEventListener(ev, stop, { once: true, passive: true });
  const settle = (): void => {
    if (left <= 0 || no !== jumpNo || !el.isConnected || performance.now() > end) {
      for (const ev of own) window.removeEventListener(ev, stop);
      return;
    }
    // (a glide ends first: cards drawn above it meanwhile have moved its target)
    const gliding = !far && (isAppScroll() || window.scrollY !== y);
    y = window.scrollY;
    if (!gliding) {
      left -= 1;
      const to = aim();
      // The same place is asked for once: the last card of the page may not reach the top
      if (Math.abs(to - y) > 1 && to !== asked) {
        asked = to;
        scrollToY(to, false);
      }
    }
    window.requestAnimationFrame(settle);
  };
  window.requestAnimationFrame(settle);
}

/** The pinned top height of the page (px), written to :root as `--top-h` by the page that owns the pinned row (spec 2.12 e) */
function topInset(): number {
  try {
    const v = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h'));
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

/** The name of a filter; phones show a shorter one where the three do not fit in one row (screen readers read the long one) */
const segLabel = (full: MsgKey, short: MsgKey, n: number): HTMLElement[] => [
  h('span', { class: 'l-full' }, t(full, { n })), h('span', { class: 'l-short', 'aria-hidden': 'true' }, t(short, { n })),
];

/** Gap kept between the pinned top bar and a card after a jump (px) */
const JUMP_GAP = 12;

/**
 * One key of the strip (also used by the records page's jump sheet): right, wrong or (v1.1) not completed - a dash in the
 * neutral orange, never a red cross; (v3.9) in grey for a practice question that was not checked. The verdict is in the accessible name.
 */
export function stripKey(r: { correct: boolean; unanswered?: boolean; unchecked?: boolean }, i: number, onClick: () => void): HTMLElement {
  const open = !r.correct && !!r.unanswered;
  const verdict = r.correct ? t('result.q.correct') : open ? t(r.unchecked ? 'result.q.unchecked' : 'result.q.notCompleted') : t('result.q.wrong');
  return h('button', { class: r.correct ? 'ok' : open ? (r.unchecked ? 'open unchecked' : 'open') : 'ng', type: 'button', 'aria-label': t('result.strip.item', { n: i + 1, verdict }), onclick: onClick },
    h('span', { class: 'n' }, i + 1), open ? h('span', { class: 'dash', 'aria-hidden': 'true' }, '–') : svgMark(r.correct));
}

/**
 * The review part of a result: a strip with one button per question (jumps to it), a heading with the
 * "wrong only / all" switch, and the list. Rendered items are kept, so switching does not rebuild them. `scope` names the
 * result, so a redraw of the same page keeps the place in the list.
 * The strip is wrapped with a toggle that only phones show (RS-2): collapsed to "wrong 3 · correct 11" there, every key
 * on wider screens. The same DOM at every width; CSS decides.
 */
export function reviewParts(scope: string, rows: readonly ReviewRow[], filter: { get: () => ReviewFilter; set: (f: ReviewFilter) => void }): ReviewParts {
  const total = rows.length;
  const open = rows.filter((r) => !r.correct && r.unanswered).length;
  const wrong = rows.filter((r) => !r.correct && !r.unanswered).length;
  // v3.9: in a practice the open questions are the ones that were not checked
  const unchecked = rows.some((r) => r.unchecked);
  const matchesFilter = (r: ReviewRow, f: ReviewFilter): boolean =>
    f === 'all' || (f === 'open' ? !r.correct && !!r.unanswered : !r.correct && !r.unanswered);
  const cards = rows.map((r, i): ListCard => ({ key: String(i), id: 'rv-' + i, render: r.render }));
  const list = reviewList(scope, reanchorAiPanel);
  const segW = h('button', { type: 'button' }, segLabel('result.review.onlyWrong', 'result.review.onlyWrongShort', wrong));
  const segO = open > 0 ? h('button', { type: 'button' }, segLabel(unchecked ? 'result.review.onlyUnchecked' : 'result.review.onlyOpen', unchecked ? 'result.review.onlyUncheckedShort' : 'result.review.onlyOpenShort', open)) : null;
  const segA = h('button', { type: 'button' }, segLabel('result.review.all', 'result.review.allShort', total));
  const fill = (): void => {
    // A filter that is not offered (no not-completed questions) falls back to the one that is
    const f: ReviewFilter = filter.get() === 'open' && !segO ? 'all' : filter.get();
    segW.setAttribute('aria-pressed', String(f === 'wrong'));
    segO?.setAttribute('aria-pressed', String(f === 'open'));
    segA.setAttribute('aria-pressed', String(f === 'all'));
    list.show(cards.filter((_, i) => matchesFilter(rows[i]!, f)), () => h('div', { class: 'allgood' }, open > 0 ? null : emptyArt('allright'), t(open > 0 ? 'result.review.noWrong' : 'result.review.allGood')));
  };
  const setFilter = (f: ReviewFilter): void => {
    if (filter.get() === f) return;
    filter.set(f);
    fill();
  };
  segW.addEventListener('click', () => setFilter('wrong'));
  segO?.addEventListener('click', () => setFilter('open'));
  segA.addEventListener('click', () => setFilter('all'));
  fill();

  const jump = (i: number): void => {
    const row = rows[i];
    if (filter.get() !== 'all' && row && !matchesFilter(row, filter.get())) setFilter('all');
    const el = list.reveal(String(i));
    if (el) goToCard(el);
  };
  const keys = h('div', { class: 'strip', id: 'rv-strip', role: 'group', 'aria-label': t('result.strip.label') }, rows.map((r, i) => stripKey(r, i, () => jump(i))));

  // Phones: the keys start folded behind one summary row (RS-2); a tap on the row toggles them
  const unfolded = stripOpen === scope;
  const toggle = h('button', { class: 'strip-toggle', type: 'button', 'aria-expanded': String(unfolded), 'aria-controls': 'rv-strip' },
    h('span', { class: 'strip-sum' }, open > 0
      ? t(unchecked ? 'result.strip.summaryUnchecked' : 'result.strip.summaryOpen', { wrong, open, good: total - wrong - open })
      : t('result.strip.summary', { wrong, good: total - wrong })),
    miniIcon('chevDown', 'strip-chev'));
  const strip = h('div', { class: 'strip-wrap' + (unfolded ? ' open' : '') }, toggle, keys);
  toggle.addEventListener('click', () => {
    const open = strip.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
    stripOpen = open ? scope : null;
  });

  const head = h('div', { class: 'rvhead' },
    h('h2', null, t('result.review.heading')),
    h('div', { class: 'seg', role: 'group', 'aria-label': t('result.review.filter') }, segW, segO, segA));

  return { els: [strip, head, list.el], strip, jump };
}
