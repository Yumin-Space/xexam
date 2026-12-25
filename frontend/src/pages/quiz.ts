// Quiz page: question stem + options / hotspot sub-items, the English / 中文 / 日本語 switch, answer sheet, timer, keyboard.
// Two kinds (v0.6.5):
//   · exam: correctness is not shown while answering; Submit grades everything at the end;
//   · practice: immediate feedback. Every question (single, multiple choice, hotspot) has a "Check answer" button (v1.1: a
//     pick alone never checks). A checked question is locked and shows right / wrong, the correct
//     answer, the explanation and the memory aid (in the language of the page's switch); the answer sheet marks it right or
//     wrong. "Finish practice" saves it like an exam (kind "practice"). Auto-advance does not apply.
import '../styles/quiz.css';
import { art, once } from '../art/index.ts';
import { installQuizSwipe } from '../components/quiz-swipe.ts';
import { githubLine } from '../components/github-line.ts';
import {
  barSlots, enterAct, openCount, practiceCounts, practiceMark, sheetFilterOf, sheetMatches, type BarAct, type EnterTarget, type PracticeMark, type SheetFilter,
} from '../domain/practice.ts';
import { verdictScroll } from '../domain/quiz-scroll.ts';
import { revealDelta } from '../domain/viewport.ts';
import { aiControls } from '../domain/ai-plus.ts';
import { countdownText, remaining, timerTone } from '../domain/exam-timer.ts';
import { grade, stateOf, type Answer } from '../domain/grading.ts';
import { htmlLang, shown } from '../domain/language.ts';
import { studyButton, studyDock, studyState, type StudyTarget } from '../components/ai-plus-controls.ts';
import { aiSetMark, kindLabel } from '../components/common.ts';
import { BACKDROP_ID, POS_BTN_ID, RAIL_ID, applySheet, closeSheet, installSheetListeners, onSheetTouchEnd, onSheetTouchStart, resetSheet, sheetOpen, toggleSheet } from '../components/quiz-drawer.ts';
import { figureBlock, preloadFigures } from '../components/figure.ts';
import { shortLabel } from '../components/icon-button.ts';
import { isStruck } from '../domain/strike.ts';
import { watchStrikeMarks } from '../components/strike-mark.ts';
import { langSwitch } from '../components/lang-switch.ts';
import { miniIcon, type MiniIcon } from '../components/mini-icons.ts';
import { answerReview, explainBlocks } from '../components/review.ts';
import { handButton, themeButton } from '../components/shell.ts';
import { holdTip } from '../components/tooltip.ts';
import { t, tn, type MsgKey } from '../i18n/index.ts';
import { S, type Session } from '../state/store.ts';
import {
  checkAnswer, continueHere, elapsed, examTick, go, isSaving, isTimeUpShown, justMoved, leaveQuiz, navigate, onRefresh, onRouteChange, pick, pickItem, resetRefreshers, runRefreshers, setSessionLang,
  submit, toggleFlag, toggleStrike, wasCheckedHere,
} from '../state/actions.ts';
import type { Away } from '../state/saved-sync.ts';
import type { Question } from '../types/api.ts';
import { h, paras, scrollToY, svgMark } from '../utils/dom.ts';
import { fmtTime } from '../utils/format.ts';
import { BAR_MQ, PHONE_MQ, TOUCH_MQ, matches } from '../utils/media.ts';
import { liftToastAbove } from '../utils/toast.ts';
import { answerFx, prewarmAnswerFx, stopAnswerFx } from '../components/answer-fx.ts';

/** Answer state of a question in an exam (stateOf: 0 = open, 1 = hotspot partly answered, 2 = answered) */
const TILE_STATE: readonly MsgKey[] = ['quiz.tile.open', 'quiz.tile.part', 'quiz.tile.done'];
/** State of a question in a practice */
const PRACTICE_TILE: Record<PracticeMark, MsgKey> = { open: 'quiz.tile.unchecked', right: 'quiz.tile.right', wrong: 'quiz.tile.wrong' };

/** The data-focus key of the focused control: after a redraw (next question, language switch) the same control gets the focus back */
function focusedKey(): string | null {
  const a = document.activeElement;
  return a instanceof HTMLElement ? a.dataset.focus ?? null : null;
}

function restoreFocus(root: HTMLElement, key: string | null): void {
  if (!key) return;
  queueMicrotask(() => {
    if (!root.isConnected) return;
    const el = root.querySelector<HTMLElement>(`[data-focus="${key}"]`);
    if (el && !(el instanceof HTMLButtonElement && el.disabled)) el.focus({ preventScroll: true });
  });
}

/**
 * v3.8: another question is drawn while the focus was in the old one (an option, a hotspot choice, the verdict): with the keyboard it
 * goes to the new question's text, so the next Tab is its first option. After a tap or a click nothing keeps the focus.
 */
function focusStem(root: HTMLElement, byKeyboard: boolean): void {
  queueMicrotask(() => {
    if (!root.isConnected) return;
    if (byKeyboard) root.querySelector<HTMLElement>('.stem')?.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement && root.contains(document.activeElement)) document.activeElement.blur();
  });
}

/** Up to this many questions the progress line has one piece per question */
const SEG_MAX = 120;
/** The question on the page: tells a redraw of the same question from another one */
let drawn = { key: '', id: '', idx: 0 };
/** v3.9: the next question is drawn because the finger pushed this card away */
let swiped = false;
/** v3.9: the session that was seen with open questions: its finish buttons jump once when the last one is done */
let openSeen = '';

/** v3.9: a key of the keyboard on the button it presses; only where there is a mouse and room (CSS). Screen readers do not hear it */
const keyCap = (key: string): HTMLElement => h('kbd', { class: 'kcap', 'aria-hidden': 'true' }, key);

/** v3.8: the filter chip of the answer sheet, kept while the quiz is on screen (the sheet is built anew for every question) */
let sheetFilter: SheetFilter = 'all';

/**
 * v3.8 (wide screens): the answer sheet scrolls inside itself. After a redraw it stands where it was, moved just enough to show the
 * current tile. Only the sheet moves, never the page.
 */
function keepSheetScroll(body: HTMLElement, top: number): void {
  if (!body.isConnected || matches(BAR_MQ)) return;
  body.scrollTop = top;
  const tile = body.querySelector<HTMLElement>('.tile.cur');
  if (!tile || tile.hidden) return;
  const box = body.getBoundingClientRect();
  const r = tile.getBoundingClientRect();
  body.scrollTop += revealDelta(r.top, r.bottom, box.top, box.bottom);
}

/** v3.8: screen readers hear which question is shown now: a region outside #app, because the page is built anew each time */
function sayQuestion(text: string, lang: string | null): void {
  const live = document.getElementById('sr-live');
  if (!live) return;
  if (lang) live.lang = lang;
  live.textContent = text;
}

/** v3.8: the verdict of a checked question stands above the bar (pinned at every width), else the page moves up just enough to show it */
function showVerdict(card: HTMLElement, verdict: HTMLElement, bar: HTMLElement): void {
  const marked = card.querySelector('.is-bad, .is-ans, .rv-ng, .rv-ok');
  const v = verdict.getBoundingClientRect();
  const topH = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0;
  const by = verdictScroll({ top: v.top, bottom: v.bottom, marked: marked?.getBoundingClientRect().top ?? null, bar: bar.getBoundingClientRect().top, topH });
  if (by > 0) scrollToY(window.scrollY + by, true);
}

/**
 * Practice: the checked questions whose feedback was already shown. A question checked since the last drawing gets the focus
 * on its verdict, so a screen reader reads "Correct" / "Wrong" at once (the redraw would otherwise drop the focus). A
 * continued practice starts with every checked question as already shown, and (v3.8) one checked on another device meanwhile
 * just shows its feedback.
 */
let announcedFor: Session | null = null;
const announced = new Set<string>();

function freshlyChecked(se: Session, id: string): boolean {
  if (announcedFor !== se) {
    announcedFor = se;
    announced.clear();
    for (const x of se.checked) announced.add(x);
  }
  if (!se.checked.has(id) || announced.has(id)) return false;
  announced.add(id);
  return wasCheckedHere(id);
}

/** v3.0: the question the answer effects belong to; another question (Next, the arrow keys, the answer sheet) ends an effect */
let fxQuestion: unknown = null;

/** Where the AI hint / explanation of a practice question belongs: this session's chat (v0.9) */
function practiceTarget(se: Session, q: Question): StudyTarget {
  const target: StudyTarget = {
    page: 'practice', mode: 'practice', key: se.key, startedAt: se.startedAt, recordId: null, questionId: q.id, no: se.idx + 1,
    // read when the ask starts: the card's language switch may have changed it since the popover opened
    qlang: () => shown(q, S.session?.lang ?? S.settings.questionLang).lang,
    // [查看] on a busy note: only the answer of the question on the page can be shown here
    resolve: (r) => (r.questionId === q.id && r.chatKind === 'practice' ? target : null),
  };
  return target;
}

export function renderQuiz(): HTMLElement {
  const se = S.session;
  if (!se) return h('div', { class: 'wrap' });
  const q = se.qs[se.idx];
  if (!q) return h('div', { class: 'wrap' });
  const n = se.qs.length;
  // v3.9: the place of the question that is drawn here. The keys and the swipe go on from it: auto-advance may have moved the session on
  // already while the drawing waits for the finger to leave
  const at = se.idx;
  const practice = se.kind === 'practice';
  const checked = practice && se.checked.has(q.id);
  const fresh = practice && freshlyChecked(se, q.id);
  if (q.id !== fxQuestion) {
    fxQuestion = q.id;
    stopAnswerFx();
  }
  const keep = focusedKey();
  // v3.8: what this drawing changes: the quiz screen is entered, or another question is shown
  const entered = !document.querySelector('#app .qz');
  const moved = drawn.key !== se.key || drawn.id !== q.id;
  // v3.9: the next question comes in from the right, the one before from the left; one picked on the answer sheet only fades in. After
  // a swipe the whole card moves (the finger moved it), else only what is on it
  const step = se.idx - drawn.idx;
  const slide = !moved || entered || drawn.key !== se.key ? '' : (step === 1 ? ' q-next' : step === -1 ? ' q-prev' : ' q-jump') + (swiped ? ' q-swiped' : '');
  swiped = false;
  drawn = { key: se.key, id: q.id, idx: se.idx };
  // (the verdict is found by the key both looks give it)
  const inQuestion = document.activeElement?.closest('.opts, .hs, [data-focus="q-verdict"], .stem, .qz h1') ? document.activeElement : null;
  const railTop = entered ? 0 : document.getElementById('rail-body')?.scrollTop ?? 0;
  // v3.0: the effects' pictures are made in idle time (a no-op once they are ready for this screen size)
  if (practice && S.settings.answerFx) prewarmAnswerFx();
  resetRefreshers();

  const answerOf = (id: string): Answer => se.answers[id];
  const meterFill = h('i');
  // v3.9: one piece of the line per question, in the colour of its place on the answer sheet (a very long session keeps the plain bar)
  const pieces = n <= SEG_MAX ? se.qs.map(() => h('i')) : null;
  if (pieces) onRefresh(() => pieces.forEach((el, i) => {
    const x = se.qs[i]!;
    const mark = practice ? practiceMark(x, answerOf(x.id), se.checked.has(x.id)) : null;
    const st = practice ? 0 : stateOf(x, answerOf(x.id));
    el.className = (mark === 'right' ? 'ok' : mark === 'wrong' ? 'ng' : st === 2 ? 'done' : st === 1 ? 'part' : '') + (se.flags.has(x.id) ? ' flag' : '') + (i === se.idx ? ' cur' : '');
  }));
  const railCount = h('span', { class: 'num' });
  // A-OWNER-24b / 25: up to the rail line (BAR_MQ) the top row shows the answered count ("已完成 1/50"; up to 360 px only "1/50")
  const topCountFull = h('span', { class: 'qcount-l' });
  // v2.7 (owner): on phones the count is two lines like the answer-sheet button, the word ("已核对") over the numbers. Both lines
  // keep one width in both modes and for the whole session (sameWidth: the exam word and "n / n" sit hidden under the shown text),
  // so the top row steps down the same way in an exam and in a practice and nothing moves while answering
  const topCountNums = h('span');
  const topCountShort = h('span', { class: 'qcount-s num', 'aria-hidden': 'true' }, sameWidth(topCountNums, `${n} / ${n}`));
  const topCountWord = h('span', { class: 'qcount-w', 'aria-hidden': 'true' },
    sameWidth(t(practice ? 'quiz.top.checkedW' : 'quiz.top.answeredW'), t(practice ? 'quiz.top.answeredW' : 'quiz.top.checkedW')));
  const topCount = h('span', { class: 'qcount num', 'data-focus': 'q-count' }, topCountFull, topCountWord, topCountShort);
  const flagsPart = (): string => (se.flags.size > 0 ? t('quiz.sum.flags', { f: se.flags.size }) : '');
  onRefresh(() => {
    const answered = se.qs.filter((x) => stateOf(x, answerOf(x.id)) === 2).length;
    // The top count shows the same number as the answer sheet: checked questions in a practice, answered ones in an exam
    const topN = practice ? practiceCounts(se.qs, se.answers, se.checked).checked : answered;
    topCountFull.textContent = t(practice ? 'quiz.top.checked' : 'quiz.top.answered', { a: topN, n });
    topCountNums.textContent = `${topN} / ${n}`;
    if (practice) {
      const c = practiceCounts(se.qs, se.answers, se.checked);
      meterFill.style.width = (100 * c.checked) / n + '%';
      railCount.textContent = t('quiz.sum.practice', { c: c.checked, n, r: c.right }) + flagsPart();
    } else {
      const a = answered;
      meterFill.style.width = (100 * a) / n + '%';
      railCount.textContent = t('quiz.sum.exam', { a, n }) + flagsPart();
    }
  });

  // If the requested language is unavailable for this question (it does not line up with the base text), fall back to the
  // question's base language instead of showing misaligned content
  const view = shown(q, se.lang);
  const lang = htmlLang(view.lang);

  let body: HTMLElement;
  let feedback: HTMLElement | null = null;
  let verdictEl: HTMLElement | null = null;
  let verdictOk = false;
  if (checked) {
    // Practice, checked: the options marked right / wrong (like the review cards), then the verdict and the explanation
    const ans = answerOf(q.id);
    const ok = grade(q, ans);
    verdictOk = ok;
    const parts = answerReview(q, view, ans, ok);
    body = parts.body;
    const word = ok ? t('quiz.practice.right') : t('quiz.practice.wrong');
    verdictEl = art().verdict?.(ok, word, once(`verdict:${se.key}:${q.id}`))
      ?? h('p', { class: 'pverdict ' + (ok ? 'ok' : 'ng') + (fresh ? ' pv-new' : '') }, svgMark(ok), word);
    verdictEl.tabIndex = -1;
    // v3.9: a redraw in the background (a sync, the AI status) leaves the reader on the verdict
    verdictEl.dataset.focus = 'q-verdict';
    // v3.9: `fresh` lets the verdict, the explanation and the memory aid come in one after the other, once
    feedback = h('div', { class: 'pfeed' + (fresh ? ' fresh' : '') }, verdictEl, parts.verdict, explainBlocks(q, view.lang, { want: se.lang, no: se.idx + 1, eager: true }));
  } else if (q.kind === 'hotspot') {
    body = h('div', { class: 'hs' }, q.items.map((it, i) => h('div', { class: 'hs-item' },
      h('span', { class: 'hs-no' }, i + 1),
      h('p', { lang, class: 'pre' }, view.itemText(i)),
      h('div', { class: 'chips', role: 'group', 'aria-label': t('quiz.item', { i: i + 1 }) }, it.choices.map((_, j) => {
        const btn = h('button', { class: 'chip', type: 'button', 'aria-pressed': 'false', 'data-focus': `hs-${i}-${j}`, onclick: () => pickItem(q, i, j) },
          // choices use what the current-language column wrote (是 / 否, Yes / No); if nothing is written, the base language's
          h('span', { class: 'dot' }), h('span', { lang: htmlLang(view.choiceLang(i, j)) }, view.choiceText(i, j)));
        onRefresh(() => {
          const a = answerOf(q.id);
          btn.setAttribute('aria-pressed', String(Array.isArray(a) && a[i] === j));
        });
        return btn;
      })))));
  } else {
    body = h('div', { class: 'opts' + (q.kind === 'multi' ? ' multi' : ''), role: 'group', 'aria-label': t('quiz.options') }, q.options.map((o, i) => {
      const sr = h('span', { class: 'sr-only', hidden: true }, t('quiz.struck'));
      // v3.4 revision (owner, 2026-12-03): the user's own cross-out mark (never an answer) is a small "ab" link at the end of
      // the option text. span.strike-mark is only its look; the control is button.strike-btn, a transparent sibling of the
      // option (never inside it) that components/strike-mark.ts lays over the mark (>= 40 x 40, off the bubble)
      const mark = h('span', { class: 'strike-mark', 'aria-hidden': 'true' }, 'ab');
      const btn = h('button', { class: 'opt', type: 'button', 'aria-pressed': 'false', 'data-focus': `opt-${o.key}`, onclick: () => pick(q, o.key) },
        h('span', { class: 'bubble', title: t('quiz.key.pick', { k: o.key }) }, o.key), h('span', { class: 't', lang }, view.optionText(i), mark), ' ', sr);
      btn.setAttribute('aria-keyshortcuts', o.key);
      const label = t('quiz.strike', { k: o.key });
      const strike = h('button', {
        class: 'strike-btn', type: 'button', 'aria-label': label, 'aria-pressed': 'false', 'data-focus': `strike-${o.key}`,
        onclick: () => toggleStrike(q, o.key),
      });
      // (the key is named only where there is a keyboard)
      holdTip(strike, matches(TOUCH_MQ) ? label : t('quiz.key.strike', { k: o.key }));
      const row = h('div', { class: 'opt-row' }, btn, strike);
      onRefresh(() => {
        const a = answerOf(q.id);
        const on = isStruck(se.strikes, q.id, o.key);
        btn.setAttribute('aria-pressed', String(Array.isArray(a) && a.includes(o.key)));
        row.classList.toggle('is-struck', on);
        strike.setAttribute('aria-pressed', String(on)); // label and tip stay fixed
        sr.hidden = !on;
      });
      return row;
    }));
    onRefresh(watchStrikeMarks(body));
  }

  // ---- the action bar (QZ-3): one DOM at every width, the slot logic is domain/practice.ts barSlots ----
  const [hintSpec, explainSpec] = aiControls('practice');
  const target = practice ? practiceTarget(se, q) : null;
  const aiState = target && hintSpec && explainSpec ? studyState(target) : null;
  const aiOn = !!aiState && aiState.show;
  const slotsOf = (): ReturnType<typeof barSlots> => barSlots({
    kind: se.kind, qType: q.kind, answered: stateOf(q, answerOf(q.id)) > 0, checked, first: se.idx === 0, last: se.idx === n - 1,
    ai: !aiOn ? 'none' : aiState.usable ? 'usable' : 'greyed',
  });
  const plan = slotsOf();
  const finishLabel = practice ? t('quiz.practice.finish') : t('quiz.top.finishExam');
  // v3.9: a finish button is an outline while questions are open and turns solid (exam green, practice orange) with the last one done
  const openNow = (): number => openCount(se.kind, se.qs, se.answers, se.checked);
  const pops = openSeen === se.key;
  const finishLook = (btn: HTMLElement, show?: (open: number) => void): HTMLElement => {
    btn.classList.add('fin', practice ? 'fin-practice' : 'fin-exam');
    onRefresh(() => {
      const open = openNow();
      btn.classList.toggle('fin-done', open === 0);
      if (open === 0 && pops) {
        btn.classList.add('fin-pop');
        openSeen = '';
      }
      show?.(open);
    });
    return btn;
  };
  if (openNow() > 0) openSeen = se.key;
  // v3.5: while the result is being saved every finish button is grey and says so (it keeps its width and the focus)
  const savingLook = (btn: HTMLElement): HTMLElement => {
    const name = btn.getAttribute('aria-label');
    const note = h('span', { class: 'saving-l' }, shortLabel('quiz.saving', 'quiz.savingShort'));
    onRefresh(() => {
      const on = isSaving(se);
      if (on === btn.classList.contains('is-saving')) return;
      btn.classList.toggle('is-saving', on);
      for (const a of ['aria-busy', 'aria-disabled']) {
        if (on) btn.setAttribute(a, 'true');
        else btn.removeAttribute(a);
      }
      if (name) btn.setAttribute('aria-label', on ? t('quiz.saving') : name);
      if (on) btn.append(note);
      else note.remove();
    });
    return btn;
  };

  // The main colour follows the next step (v3.8: Next once a practice question is checked; v3.9: in an exam once it is answered)
  const mainLook = (btn: HTMLElement): HTMLElement => {
    onRefresh(() => btn.classList.toggle('primary', practice ? checked : stateOf(q, answerOf(q.id)) === 2));
    return btn;
  };

  // the main area's controls: Check answer and Next (Finish practice / Submit on the last question) are two separate buttons,
  // each with its own fixed place; Check answer is greyed (never hidden) when there is nothing to check
  const mainItem = (act: BarAct, enabled: boolean): HTMLElement => {
    if (act === 'check') {
      const btn = h('button', { class: 'btn primary', type: 'button', 'data-act': 'check', 'data-slot': 'check', 'data-focus': 'q-check', onclick: () => checkAnswer(q) },
        shortLabel('quiz.practice.check', 'quiz.practice.checkShort'), keyCap('⏎'));
      btn.disabled = !enabled;
      onRefresh(() => {
        btn.disabled = !(slotsOf().main.find((x) => x.act === 'check')?.enabled ?? false);
      });
      return btn;
    }
    if (act === 'next') {
      const btn = h('button', {
        class: 'btn', type: 'button', 'data-act': 'next', 'data-slot': 'next', 'data-focus': 'q-next', disabled: !enabled, onclick: () => go(at + 1),
      }, nextOrFinish(false, !practice));
      mainLook(btn);
      return btn;
    }
    return savingLook(mainLook(finishLook(h('button', {
      class: 'btn', type: 'button', 'data-act': act, 'data-slot': 'next', 'data-focus': 'q-next',
      onclick: () => {
        if (!justMoved()) void submit();
      },
    }, nextOrFinish(true, act !== 'finish')))));
  };

  const pfoot = h('div', { class: 'pfoot' });
  for (const sl of plan.slots) {
    if (sl.slot === 'prev') {
      pfoot.append(barButton({
        slot: 'prev', icon: 'back', label: t('quiz.prev'), focus: 'q-prev', disabled: !sl.enabled, cap: '←', onClick: () => go(at - 1),
      }));
    } else if (sl.slot === 'main') {
      pfoot.append(h('div', { class: 'bar-main', 'data-slot': 'main' }, plan.main.map((it) => mainItem(it.act, it.enabled))));
    } else if (sl.slot === 'flag') {
      const flagBtn = barButton({
        slot: 'flag', icon: 'flag', label: t('quiz.flag'), tip: t('quiz.flag.tip', { hint: t('quiz.flag.hint') }), focus: 'q-flag', cls: 'flagbtn', pressed: false, cap: 'M',
        onClick: () => toggleFlag(q),
      });
      onRefresh(() => flagBtn.setAttribute('aria-pressed', String(se.flags.has(q.id))));
      pfoot.append(flagBtn);
    } else if (target && aiState && hintSpec && explainSpec) {
      // practice, AI+: the two study buttons (components/ai-plus-controls.ts builds them: icon + AI mark + label, CSS decides what shows)
      const btn = studyButton(target, sl.slot === 'hint' ? hintSpec : explainSpec, aiState, { bar: true });
      if (btn) {
        if (!btn.dataset.slot) btn.dataset.slot = sl.slot;
        pfoot.append(btn);
      }
    }
  }

  const paper = h('article', { class: 'paper' + slide },
    h('div', { class: 'phead' },
      h('span', { class: 'badge' }, kindLabel(q)),
      h('span', { class: 'phead-sheet', title: q.sheet }, q.sheet),
      aiSetMark(q.bank),
      langSwitch(q, view.lang, (l) => setSessionLang(l), { focusKey: 'lang' })),
    h('div', { class: 'stem', tabindex: '-1' }, paras(view.stem, undefined, lang)),
    figureBlock(q, 'stem', se.lang, { no: se.idx + 1, eager: true }),
    body,
    feedback);
  if (matches(BAR_MQ)) installQuizSwipe(paper, { prev: se.idx > 0, next: se.idx < n - 1 }, (by) => {
    swiped = true;
    go(at + by);
    swiped = false;
  });
  // v3.7: fetched ahead: the next question's picture, and in a practice (never in an exam) the explanation's
  preloadFigures([[se.qs[se.idx + 1], 'stem'], [practice ? q : undefined, 'explain']], se.lang);
  // The AI+ dock of a practice sits right under the card (the panel itself is built by components/ai-panel.ts)
  const dock = target && hintSpec && aiState ? studyDock(target, hintSpec, aiState) : null;
  // Up to 880 px (or a phone turned sideways) the bar sits under the panel and stays pinned while the card or the panel is
  // on screen; wider, it is the foot of the card (v3.8: at the bottom of the window while that foot is below it)
  const barPinned = matches(BAR_MQ);
  if (!barPinned) {
    paper.append(pfoot);
    fitWideBar(pfoot);
  }

  // QZ-5 filter chips: all / open / (practice) wrong / marked, over the tiles
  if (entered) sheetFilter = 'all';
  const mark0 = (x: Question, a: Answer): boolean => (practice ? !se.checked.has(x.id) : stateOf(x, a) < 2);
  const chipKinds: SheetFilter[] = practice ? ['all', 'wrong', 'open', 'flag'] : ['all', 'open', 'flag'];
  const chipBtns = chipKinds.map((f) => {
    const b = h('button', { class: 'sheet-chip', type: 'button', 'aria-pressed': 'false', 'data-focus': `chip-${f}` });
    b.addEventListener('click', () => {
      sheetFilter = f;
      runRefreshers();
      keepSheetScroll(sheetBody, sheetBody.scrollTop);
    });
    return b;
  });
  // Registered before the tiles' refreshers: a filter whose last question has left it falls back to "all" (sheetFilterOf)
  // before the tiles are hidden and the chips drawn
  onRefresh(() => {
    const counts = chipKinds.map((f) => se.qs.filter((x) => {
      const a = answerOf(x.id);
      return sheetMatches(f, {
        open: mark0(x, a), wrong: practice && se.checked.has(x.id) && practiceMark(x, a, true) === 'wrong', flagged: se.flags.has(x.id),
      });
    }).length);
    sheetFilter = sheetFilterOf(sheetFilter, counts[chipKinds.indexOf(sheetFilter)] ?? 0);
    chipKinds.forEach((f, i) => {
      const n = counts[i]!;
      const b = chipBtns[i]!;
      b.textContent = t(practice && f === 'open' ? 'quiz.chip.unchecked' : `quiz.chip.${f}`, { n });
      b.setAttribute('aria-pressed', String(f === sheetFilter));
      b.disabled = n === 0 && f !== 'all';
    });
  });
  const tiles = h('div', { class: 'tiles' }, se.qs.map((x, i) => {
    const tile = h('button', { class: 'tile num', type: 'button', 'data-focus': `tile-${i}`, onclick: () => { if (sheetOpen()) closeSheet(() => go(i)); else go(i); } }, String(i + 1));
    onRefresh(() => {
      const a = answerOf(x.id);
      const fl = se.flags.has(x.id);
      const cur = i === se.idx;
      let cls: string;
      let state: MsgKey;
      if (practice) {
        const mark = practiceMark(x, a, se.checked.has(x.id));
        cls = mark === 'right' ? ' ok' : mark === 'wrong' ? ' ng' : '';
        state = PRACTICE_TILE[mark];
      } else {
        const st = stateOf(x, a);
        cls = st === 2 ? ' done' : st === 1 ? ' part' : '';
        state = TILE_STATE[st] ?? 'quiz.tile.open';
      }
      tile.hidden = !sheetMatches(sheetFilter, { open: mark0(x, a), wrong: cls === ' ng', flagged: fl });
      tile.className = 'tile num' + cls + (cur ? ' cur' : '') + (fl ? ' flag' : '');
      const parts = [t('quiz.tile.q', { i: i + 1 }), t(state)];
      if (fl) parts.push(t('quiz.tile.flagged'));
      if (cur) parts.push(t('quiz.tile.current'));
      tile.setAttribute('aria-label', parts.join(t('quiz.tile.sep')));
      if (cur) tile.setAttribute('aria-current', 'true');
      else tile.removeAttribute('aria-current');
    });
    return tile;
  }));

  const legend = practice
    ? h('div', { class: 'legend' },
      h('span', null, h('i', { class: 'ok' }), t('quiz.legend.right')),
      h('span', null, h('i', { class: 'ng' }), t('quiz.legend.wrong')),
      h('span', null, h('i'), t('quiz.legend.unchecked')),
      h('span', null, h('i', { class: 'flag' }), t('quiz.legend.flag')))
    : h('div', { class: 'legend' },
      h('span', null, h('i', { class: 'done' }), t('quiz.legend.done')),
      // (only where there is something to answer in parts)
      se.qs.some((x) => x.kind === 'hotspot') ? h('span', null, h('i', { class: 'part' }), t('quiz.legend.part')) : null,
      h('span', null, h('i'), t('quiz.legend.open')),
      h('span', null, h('i', { class: 'flag' }), t('quiz.legend.flag')));

  const chips = h('div', { class: 'sheet-chips', role: 'group', 'aria-label': t('quiz.chip.group') }, chipBtns);

  // The answer sheet (QZ-5): a summary row that is always there (title, counts, Submit / Finish, and on phones the chevron)
  // above the body (tiles, legend; v3.9: the keys are named on the buttons they press). Phones fold the body (remembered per user and browser); 601–880 px and
  // desktop always show it (CSS only: the same DOM at every width).
  const sheetBody = h('div', { class: 'rail-body', id: 'rail-body' }, chips, tiles, legend);
  // A-OWNER-25: the summary row's finish button belongs to the side rail (> 880 px); under BAR_MQ the CSS hides it and the
  // top row's 交卷 / 完成 button takes its place
  const finishText = h('span', null, finishLabel);
  const finishBtn = h('button', { class: 'btn', type: 'button', 'data-focus': 'rail-submit', onclick: () => void submit() }, finishText);
  finishLook(finishBtn, (open) => { finishText.textContent = open > 0 ? tn(practice ? 'quiz.finishLeft.practice' : 'quiz.finishLeft.exam', open) : finishLabel; });
  savingLook(finishBtn);
  // v2.7 PHONE: the sheet is a left drawer (components/quiz-drawer.ts); this close button exists only there (CSS)
  const closeBtn = h('button', {
    class: 'rail-close', type: 'button', 'aria-label': t('quiz.sheet.close'), 'data-focus': 'rail-close', onclick: () => closeSheet(),
  }, miniIcon('x', 'mi'));
  const rail = h('aside', {
    id: RAIL_ID, class: 'rail', 'aria-labelledby': 'rail-h',
  },
    h('div', { class: 'rail-sum' },
      h('div', { class: 'rail-t' }, h('h2', { id: 'rail-h' }, t('quiz.sheet')), h('p', { class: 'rail-count' }, railCount)),
      finishBtn,
      closeBtn),
    sheetBody);
  rail.addEventListener('touchstart', onSheetTouchStart, { passive: true });
  rail.addEventListener('touchend', onSheetTouchEnd, { passive: true });
  const backdrop = h('div', { id: BACKDROP_ID, class: 'qz-backdrop', 'aria-hidden': 'true', hidden: true, onclick: () => closeSheet() });
  // v2.2 (owner): the sheet starts closed every time the quiz screen is entered (a new start or a resume); redraws after an
  // answer keep the drawer as it is (components/quiz-drawer.ts owns the state)
  if (entered) resetSheet();

  // TL-3: a timed exam shows the time left (countdown); an untimed exam and a practice keep the count-up
  const limit = !practice ? se.limit : null;
  const timerEl = h('span', { class: 'timer num', id: 'timer' });
  const paintTimer = (): void => {
    if (limit == null) {
      timerEl.textContent = fmtTime(elapsed());
      return;
    }
    const left = remaining(limit, elapsed());
    timerEl.textContent = countdownText(left);
    timerEl.className = 'timer num' + (timerTone(limit, left) === 'normal' ? '' : ' ' + timerTone(limit, left));
  };
  paintTimer();
  if (!S.away) S.timer = window.setInterval(() => {
    paintTimer();
    if (limit != null) examTick();
  }, 1000);

  // Auto-advance (a setting, exams only): a reminder in the top row (a text tag; on phones a small dot, the text stays for
  // screen readers), so a jump to the next question does not come as a surprise
  const autoTag = !practice && S.settings.autoAdvance
    ? h('span', { class: 'qauto', title: t('quiz.auto.hint') }, h('span', { class: 'qauto-dot', 'aria-hidden': 'true' }), h('span', { class: 'qauto-l' }, t('quiz.auto.on')))
    : null;
  // Practice: a tag next to the position, so it is clear that answers are checked one by one; v2.7 (owner): an exam shows its own
  // tag in the same place, both as wide as the wider word, so the two modes lay out the top row the same way
  const kindTag = h('span', { class: 'tag b qkind', title: practice ? t('quiz.practice.hint') : undefined },
    sameWidth(t(practice ? 'quiz.practice.tag' : 'quiz.exam.tag'), t(practice ? 'quiz.exam.tag' : 'quiz.practice.tag')));

  // Save and exit: the text button on wide screens, an icon on phones (QZ-1); the hint is its tip
  const exit = h('button', { class: 'btn quiet qexit', type: 'button', 'aria-label': t('quiz.saveExit'), 'data-focus': 'q-exit', onclick: leaveQuiz },
    miniIcon('exit', 'mi'), h('span', { class: 'lbl' }, t('quiz.saveExit')));
  holdTip(exit, t('quiz.saveExit.tip', { hint: t(practice ? 'quiz.saveExit.hintPractice' : 'quiz.saveExit.hint') }));

  // A-OWNER-22 / 25 / 81: under BAR_MQ one small finish button left of the clock (icon + label, never hidden; when the row does
  // not fit, .tight swaps the full label for the short one: en "Finish", ja 「終了」, zh stays 4 characters); it opens the same confirm dialog as the rail button and the last question's bar button
  const topSubmit = h('button', {
    class: `btn qsubmit ${practice ? 'qsubmit-practice' : 'qsubmit-exam'}`, type: 'button', 'aria-label': finishLabel, 'data-focus': 'q-submit', onclick: () => void submit(),
  }, miniIcon('submit', 'mi'),
    h('span', { class: 'lbl', 'aria-hidden': 'true' }, sameWidth(t(practice ? 'quiz.top.finish' : 'quiz.top.submit'), t(practice ? 'quiz.top.submit' : 'quiz.top.finish'))),
    h('span', { class: 'lbl-s', 'aria-hidden': 'true' }, sameWidth(t(practice ? 'quiz.top.finishS' : 'quiz.top.submitS'), t(practice ? 'quiz.top.submitS' : 'quiz.top.finishS'))));
  holdTip(topSubmit, finishLabel);
  savingLook(finishLook(topSubmit));

  runRefreshers();

  const qbar = h('div', { class: 'qbar' },
    h('div', { class: 'ql' },
      h('h1', { class: 'l', 'aria-label': `${t('quiz.position', { i: se.idx + 1 })} ${t('quiz.of', { n })}` },
        h('span', { class: 'pos-full' }, h('b', { class: 'num' }, t('quiz.position', { i: se.idx + 1 })), h('span', { class: 'dim num' }, t('quiz.of', { n }))),
        h('button', {
          id: POS_BTN_ID, class: 'pos-short qpos-btn', type: 'button', 'data-focus': 'q-pos', 'aria-expanded': 'false', 'aria-controls': RAIL_ID,
          'aria-label': t('quiz.sheet.open', { n: se.idx + 1, total: n }), onclick: toggleSheet,
        }, miniIcon('grid', 'qpos-ic'),
          // v2.7 owner choice "B": grid icon + a small 答题卡 label over the position, so the pill reads as the sheet's button
          h('span', { class: 'qpos-tx' },
            h('span', { class: 'qpos-lab', 'aria-hidden': 'true' }, t('quiz.sheet.short')),
            h('span', { class: 'qpos-n' }, h('b', { class: 'num' }, se.idx + 1), h('span', { class: 'dim num' }, `/ ${n}`))))),
      kindTag),
    h('div', { class: 'r' },
      autoTag,
      topCount,
      topSubmit,
      h('span', { class: 'qtime' + (limit != null ? ' timed' : ''), title: limit != null ? t('quiz.timeLeftTip', { min: Math.round(limit / 60) }) : t('quiz.time') },
        miniIcon(limit != null ? 'hourglass' : 'clock', 'mi'), h('span', { class: 'sr-only' }, t(limit != null ? 'quiz.timeLeft' : 'quiz.time')), timerEl),
      handButton(),
      themeButton('qtheme'),
      exit),
    h('div', { class: pieces ? 'meter seg-meter' + (n > 40 ? ' many' : '') : 'meter', 'aria-hidden': 'true' }, pieces ?? meterFill));

  // The page is covered: the session goes on elsewhere or is over there (v3.8), or the time is up (TL-5)
  const cover = S.away ? awayOverlay(S.away) : isTimeUpShown(se) ? timeUpOverlay() : null;
  const root = h('div', { class: 'wrap qz' + (practice ? ' practice' : '') },
    qbar,
    h('div', { class: 'quiz-grid' }, h('main', { class: 'quiz-main' }, paper, dock, barPinned ? pfoot : null), rail),
    backdrop,
    githubLine(),
    // v3.9: a small still life of the hand-written look, where a short question leaves the page empty
    art().still?.(se.idx) ?? null,
    // TL-4: the 30-minute notice (assertive) and the 5 / 1 minute lines (polite) for screen readers; examTick() writes them
    limit != null ? h('div', { id: 'quiz-sr-alert', class: 'sr-only', role: 'alert', 'aria-live': 'assertive' }) : null,
    limit != null ? h('div', { id: 'quiz-sr', class: 'sr-only', 'aria-live': 'polite' }) : null,
    cover);
  // the drawer's state survives this rebuild (applySheet paints it); a covered page closes it (no history entry is left behind)
  if (cover && sheetOpen()) closeSheet(undefined, false);
  applySheet(root);
  // v3.8: nothing under a cover with buttons can be reached (Tab, a screen reader, a tap beside it)
  if (S.away) for (const el of root.children) if (el !== cover) el.toggleAttribute('inert', true);
  if (cover) {
    // the cover's title has the focus
  } else if (fresh && verdictEl) {
    const v = verdictEl;
    const ok = verdictOk;
    const fx = S.settings.answerFx;
    window.requestAnimationFrame(() => {
      if (!v.isConnected) return;
      showVerdict(paper, v, pfoot);
      // v3.0: the effect once, when a practice verdict first appears (never in an exam: `fresh` is practice only)
      if (fx) answerFx(ok, { card: paper, key: se.key });
    });
    queueMicrotask(() => {
      if (v.isConnected) v.focus({ preventScroll: true });
    });
  } else if (moved && inQuestion) {
    focusStem(root, inQuestion.matches(':focus-visible'));
  } else {
    restoreFocus(root, keep);
  }
  if (moved && !cover) {
    const place = `${t('quiz.position', { i: se.idx + 1 })} ${t('quiz.of', { n })}`;
    // (a focused question text is read by itself)
    const focused = !fresh && inQuestion?.matches(':focus-visible');
    sayQuestion(focused ? place : `${place}. ${view.stem}`, focused ? document.documentElement.lang : lang);
  }
  queueMicrotask(() => keepSheetScroll(sheetBody, railTop));
  // the toasts sit above the bar (QZ-6); --top-h tells the AI+ panel's scroll how much is pinned at the top (2.12 e)
  liftToastAbove(pfoot);
  topRow = qbar;
  syncTopH();
  window.requestAnimationFrame(syncTopH);
  return root;
}

/** A full-page cover of the quiz: its title has the focus, `kids` follow in the card */
function coverBox(titleText: string, bodyText: string, ...kids: HTMLElement[]): HTMLElement {
  const title = h('h2', { id: 'timeup-title', tabindex: '-1' }, titleText);
  const box = h('div', { class: 'timeup', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'timeup-title', 'aria-describedby': 'timeup-body' },
    h('div', { class: 'timeup-card' }, title, h('p', { id: 'timeup-body' }, bodyText), kids));
  queueMicrotask(() => {
    if (title.isConnected) title.focus({ preventScroll: true });
  });
  return box;
}

/** TL-5 step 3: the locked page - no buttons while the answers are saved */
const timeUpOverlay = (): HTMLElement => coverBox(t('quiz.timeUp.title'), t('quiz.timeUp.saving'));

/** v3.8: the session goes on on another device or in another window, or was finished or given up there */
function awayOverlay(a: Away): HTMLElement {
  const btn = (label: string, primary: boolean, onclick: () => void): HTMLElement => h('button', { class: 'btn' + (primary ? ' primary' : ''), type: 'button', onclick }, label);
  const back = (primary: boolean): HTMLElement => btn(t('quiz.away.back'), primary, () => leaveQuiz());
  const acts = (...kids: HTMLElement[]): HTMLElement => h('div', { class: 'timeup-acts' }, kids);
  const { recordId } = a;
  if (a.kind === 'finished') {
    return coverBox(t(a.here ? 'quiz.away.finishedWindow.title' : 'quiz.away.finished.title'), t('quiz.away.finished.body'),
      acts(btn(t('quiz.away.result'), true, () => navigate(recordId != null ? { name: 'record', id: recordId } : { name: 'records' }, { replace: true })), back(false)));
  }
  if (a.kind === 'discarded') {
    return coverBox(t(a.here ? 'quiz.away.discardedWindow.title' : 'quiz.away.discarded.title'), t('quiz.away.discarded.body'), acts(back(true)));
  }
  return coverBox(t(a.kind === 'window' ? 'quiz.away.window.title' : 'quiz.away.moved.title'), t(a.kind === 'window' ? 'quiz.away.window.body' : 'quiz.away.moved.body'),
    acts(btn(t('quiz.away.here'), true, continueHere), back(false)));
}

/**
 * The wide bar (QZ-3, > 880 px) is one row: when its labels do not fit (a long language, a narrow window), the key caps go
 * first (v3.9, pf-c0), then Previous and Mark to revisit become icons (pf-c1), then the two AI buttons too (pf-c2). Each keeps its name (aria-label) and
 * its tip. Measured, not guessed per language: the bar is re-fitted whenever its width changes. The result does not depend
 * on the question (the Next place has a fixed width), so the places stay the same on every question.
 */
function fitWideBar(bar: HTMLElement): void {
  const oneRow = (): boolean => {
    const mids = [...bar.children].filter((e) => e.getClientRects().length > 0).map((e) => {
      const r = e.getBoundingClientRect();
      return r.top + r.height / 2;
    });
    return mids.length === 0 || Math.max(...mids) - Math.min(...mids) < 4;
  };
  const fit = (): void => {
    if (!bar.isConnected) return;
    bar.classList.remove('pf-c0', 'pf-c1', 'pf-c2');
    if (oneRow()) return;
    bar.classList.add('pf-c0');
    if (oneRow()) return;
    bar.classList.add('pf-c1');
    if (oneRow()) return;
    bar.classList.add('pf-c2');
  };
  window.requestAnimationFrame(fit);
  if (typeof ResizeObserver === 'undefined') return;
  let lastW = -1;
  const ro = new ResizeObserver(() => {
    if (!bar.isConnected) {
      ro.disconnect();
      return;
    }
    const w = Math.round(bar.getBoundingClientRect().width);
    if (w === lastW) return;
    lastW = w;
    fit();
  });
  ro.observe(bar);
  void document.fonts?.ready.then(fit);
}

/**
 * The label of the Next place (Finish practice in a practice, Submit in an exam, on the last question): the shown label
 * plus both labels again, hidden, aria-hidden and in the primary weight, all in one grid cell. The place is as wide as the
 * wider label in either weight, so it never changes width on the last question and nothing after it moves (QZ-3).
 */
function nextOrFinish(finish: boolean, exam: boolean): HTMLElement {
  const next = h('span', {}, shortLabel('quiz.next', 'quiz.nextShort'), miniIcon('fwd', 'mi'), keyCap('→'));
  const fin = exam ? h('span', {}, t('quiz.submit')) : h('span', {}, shortLabel('quiz.practice.finish', 'quiz.practice.finishShort'));
  const ghosts = [next, fin].map((el) => {
    const g = el.cloneNode(true) as HTMLElement;
    g.className = 'off';
    g.setAttribute('aria-hidden', 'true');
    return g;
  });
  const cur = finish ? fin : next;
  cur.className = 'on';
  return h('span', { class: 'nx-two' }, cur, ...ghosts);
}

/** One button of the action bar: icon + span.lbl; CSS shows the label from the width the spec names; the label is always the name */
function barButton(o: {
  slot: 'prev' | 'flag'; icon: MiniIcon; label: string; tip?: string; focus: string; cls?: string; disabled?: boolean; pressed?: boolean;
  /** Its key on the keyboard */
  cap?: string; onClick: () => void;
}): HTMLButtonElement {
  const btn = h('button', {
    class: 'btn bbtn' + (o.cls ? ' ' + o.cls : ''), type: 'button', 'aria-label': o.label, 'data-slot': o.slot, 'data-focus': o.focus,
    disabled: o.disabled, 'aria-pressed': o.pressed === undefined ? null : String(o.pressed), onclick: o.onClick,
  }, miniIcon(o.icon, 'mi'), h('span', { class: 'lbl', 'aria-hidden': 'true' }, o.label), o.cap ? keyCap(o.cap) : null);
  holdTip(btn, o.tip ?? o.label);
  return btn;
}

// ---- --top-h (2.12 e): the height of the pinned top row under PHONE, else 0; set on every render and when PHONE flips ----
let topRow: HTMLElement | null = null;

function syncTopH(): void {
  const row = topRow;
  // A-OWNER-81: when the row's right group does not fit on one line, the top-row finish pill switches to its short label (never drops it)
  const right = row && row.isConnected ? row.querySelector<HTMLElement>('.r') : null;
  const left = row && row.isConnected ? row.querySelector<HTMLElement>('.ql') : null;
  if (row && right && left) {
    // Steps (styles/quiz.css): short labels and count, then smaller gaps and no clock icon, then no tag / finish icon; each
    // only while something is still clipped or pushed onto a second line
    row.classList.remove('tight', 'tighter', 'tightest', 'tightest1', 'tightest1b', 'tightest2', 'tightest3');
    const lastEnd = (): number => (left.lastElementChild?.getBoundingClientRect().right ?? 0) - left.getBoundingClientRect().right;
    const over = (): boolean => left.scrollWidth > left.clientWidth + 1 || lastEnd() > 0.5 || right.offsetTop > left.offsetTop + 4 || row.scrollWidth > row.clientWidth + 1;
    for (const step of ['tight', 'tighter', 'tightest', 'tightest1', 'tightest1b', 'tightest2', 'tightest3']) {
      if (!over()) break;
      row.classList.add(step);
    }
  }
  const px = row && row.isConnected && matches(PHONE_MQ) ? row.offsetHeight : 0;
  document.documentElement.style.setProperty('--top-h', `${px}px`);
}

/** What Enter was pressed on: no control (the page, its heading, the question text, the verdict), a chosen answer, another answer, any other control */
function enterTarget(target: EventTarget | null): EnterTarget {
  const on = target instanceof Element ? target.closest('button, a, summary, [role="button"]') : null;
  if (!on) return 'page';
  if (!on.matches('.opt, .hs .chip')) return 'other';
  return on.getAttribute('aria-pressed') === 'true' ? 'picked' : 'open';
}

/**
 * Keyboard (and the PHONE watcher of --top-h): ← → switch questions, A–H or 1–8 pick an answer, Shift+A–H cross an option out, M flags,
 * v3.8 Enter checks the answer and then goes on. Holding a key does not repeat; ignored while a dialog is open or an input is focused.
 */
export function installQuizKeys(): void {
  // A phone turned sideways (or a window resized across the PHONE line) changes the pinned row's height: --top-h follows
  installSheetListeners();
  if (typeof window.matchMedia === 'function') {
    window.matchMedia(PHONE_MQ).addEventListener('change', () => {
      if (S.route.name === 'quiz') syncTopH();
    });
    window.addEventListener('resize', () => {
      if (S.route.name === 'quiz') syncTopH();
    });
  }
  onRouteChange((from) => {
    if (from.name === 'quiz') sayQuestion('', null);
    drawn = { key: '', id: '', idx: 0 };
  });
  document.addEventListener('keydown', (e) => {
    const se = S.session;
    if (S.route.name !== 'quiz' || !se || S.away || S.authView || e.ctrlKey || e.metaKey || e.altKey || (e.repeat && e.key !== 'Enter')) return;
    if (document.querySelector('dialog[open]')) return;
    // the open answer sheet owns the keyboard (Esc / Tab are handled by it)
    if (sheetOpen()) return;
    const target = e.target;
    if (target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    // keys typed inside the AI+ panel (its buttons, the answer text) are not quiz shortcuts
    if (target instanceof Element && target.closest('.aip-panel')) return;
    const q = se.qs[se.idx];
    if (!q) return;
    if (e.key === 'ArrowRight' && se.idx < se.qs.length - 1) {
      e.preventDefault();
      go(se.idx + 1);
    } else if (e.key === 'ArrowLeft' && se.idx > 0) {
      e.preventDefault();
      go(se.idx - 1);
    } else if (e.key === 'm' || e.key === 'M') {
      toggleFlag(q);
    } else if (/^[a-hA-H1-8]$/.test(e.key) && q.kind !== 'hotspot') {
      // pick() ignores a checked (locked) practice question; in a practice a pick only chooses, 核对答案 checks
      const digit = /^[1-8]$/.test(e.key);
      const k = digit ? String.fromCharCode(64 + Number(e.key)) : e.key.toUpperCase();
      if ((digit && e.shiftKey) || !q.options.some((o) => o.key === k)) return;
      if (e.shiftKey) toggleStrike(q, k); // v3.4: Shift+A-H crosses out
      else {
        pick(q, k);
        // the focus follows from whatever control it stood on (another option, Next, a tile, an AI button) to the picked option, so
        // that Enter afterwards means the answer; un-picked: to one that is still picked
        if (target instanceof Element && target.closest('button, a, summary, [role="button"]')) {
          const opts = [...document.querySelectorAll<HTMLElement>('.qz .opt[data-focus]')];
          const own = opts.find((o) => o.dataset.focus === `opt-${k}`);
          const on = own && own.getAttribute('aria-pressed') !== 'true' ? opts.find((o) => o.getAttribute('aria-pressed') === 'true') : own;
          (on ?? own)?.focus({ preventScroll: true });
        }
      }
    } else if (e.key === 'Enter' && !e.shiftKey) {
      const act = enterAct({
        target: enterTarget(target), practice: se.kind === 'practice', state: stateOf(q, se.answers[q.id]), checked: se.checked.has(q.id), last: se.idx === se.qs.length - 1,
        repeat: e.repeat,
      });
      if (act == null) return;
      e.preventDefault();
      if (act === 'check') checkAnswer(q);
      else if (act === 'next') go(se.idx + 1);
    }
  });
}

/** v2.7: `shown` with `other` hidden under it in one grid cell, so the box is as wide as the wider of the two (styles/quiz.css .same-w);
 *  the hidden text is not read by screen readers (visibility: hidden) */
function sameWidth(shown: string | Node, other: string): HTMLElement {
  return h('span', { class: 'same-w' }, h('span', {}, shown), h('span', { class: 'same-w-ghost', 'aria-hidden': 'true' }, other));
}
