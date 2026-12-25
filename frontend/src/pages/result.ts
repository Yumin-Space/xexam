// Result page (#/result) of an exam or (v0.6.5) a practice: the score first (v3.9: a card with one warm sentence, the facts and the
// way on: the wrong answers again, another set of questions), then per-question correctness. The review
// cards (your answer, the correct answer, explanation, memory aid, each with its own English / 中文 / 日本語 switch) come
// from components/review.ts. Rendered inside the shell.
import '../styles/review.css';
import '../styles/records.css';
import { art, once } from '../art/index.ts';
import { answerFx, stopAnswerFx } from '../components/answer-fx.ts';
import type { ScoreInfo } from '../art/types.ts';
import { modeName, pageHead } from '../components/common.ts';
import { iconButton } from '../components/icon-button.ts';
import { jumpButton } from '../components/review-jump.ts';
import { reviewItem, reviewParts } from '../components/review.ts';
import { defaultFilter, markUnchecked, resultCounts } from '../domain/exam-timer.ts';
import { percentOf, shuffle } from '../domain/grading.ts';
import { nextSet, scoreSay, type NextSet, type ScoreSay } from '../domain/next-set.ts';
import { outNow } from '../domain/weak-pick.ts';
import { t, tn, type MsgKey } from '../i18n/index.ts';
import { navigate, onRouteChange, retryUnsavedResult, startExam } from '../state/actions.ts';
import { S, type ResultState } from '../state/store.ts';
import { h } from '../utils/dom.ts';
import { fmtTime } from '../utils/format.ts';

const SAY: Record<ScoreSay, MsgKey> = {
  perfect: 'result.say.perfect', rest: 'result.say.rest', none: 'result.say.none', strong: 'result.say.strong', half: 'result.say.half', start: 'result.say.start',
};

/** The confetti of a practice answer once more for a set without a mistake: not for one or two questions, which had it just now */
const PARTY_FROM = 3;
onRouteChange((from) => {
  if (from.name === 'result') stopAnswerFx();
});

/** v3.9: the result whose first filter was chosen here: state/actions.ts does not know the questions that were not checked */
let filtered = '';

/** v3.9: how many questions this result has taken out of the wrong-answer notebook, counted once, right after it was saved */
let out = { of: '', n: 0 };
function leftBook(R: ResultState): number {
  if (R.recordId == null || (R.unsaved && R.unsaved.state !== 'saved')) return 0;
  const of = `${R.key}:${R.recordId}`;
  if (out.of !== of) out = { of, n: outNow(R.results, S.progress) };
  return out.n;
}

/** v3.9: another set of the same size and choice, while there is something else to ask; not before this result is saved (its questions still count as new) */
function another(R: ResultState): NextSet | null {
  if (!S.bank || (R.unsaved && R.unsaved.state !== 'saved')) return null;
  return nextSet({ qs: R.results.map((r) => r.q), mode: R.mode, exam: R.kind === 'exam', choice: R.choice },
    { questions: S.bank.questions, banks: S.banks, records: S.records, progress: S.progress });
}

export function renderResult(): HTMLElement {
  const R = S.result;
  if (!R) {
    // Normally unreachable (the router sends #/result without a result to the records page)
    return h('div', { class: 'page page-result' },
      pageHead(t('result.title')),
      h('div', { class: 'panel rec-empty' },
        h('p', { class: 'empty' }, t('result.none')),
        h('div', { class: 'acts' }, h('button', { class: 'btn primary', type: 'button', onclick: () => navigate({ name: 'records' }) }, t('result.toRecords')))));
  }

  const n = R.results.length;
  // v1.1 (TL-7): right, wrong and not completed (v3.9: in a practice, not checked); the score counts every question
  const results = markUnchecked(R.results, R.kind);
  const { good, wrong, open } = resultCounts(results);
  const seen = `${R.key}:${R.recordId}`;
  if (R.kind === 'practice' && filtered !== seen) {
    filtered = seen;
    S.rvFilter = defaultFilter({ wrong, open });
  }
  const pct = percentOf(good, n);

  // startExam asks first when an unsubmitted exam is saved (for example when saving this result failed and the answers were kept)
  // Again / retry start the same kind as this result: a practice continues as a practice
  // (v3.8: again with the same time limit; the few wrong ones have none). v3.9: each hands on what this set was drawn from
  const { choice } = R;
  const again = (): void => void startExam(shuffle(R.results.map((r) => r.q)), R.mode, R.kind, { limit: R.limit, choice });
  const retryWrong = (): void => void startExam(shuffle(results.filter((r) => !r.correct && !r.unanswered).map((r) => r.q)), 'retry', R.kind, { choice });
  const doOpen = (): void => void startExam(results.filter((r) => !r.correct && r.unanswered).map((r) => r.q), 'retry', R.kind, { choice });
  const practice = R.kind === 'practice';
  const home = (): void => navigate({ name: 'study' });
  const recordId = R.recordId;

  const baseMeta = tn('result.meta', n, { mode: modeName(R.mode), time: fmtTime(R.seconds) });
  const metaText = R.limit != null ? `${baseMeta} · ${t('result.limitMeta', { min: Math.round(R.limit / 60) })}` : baseMeta;

  // TL-5 step 5 / 6: the banner of an exam that ended by the clock (and, when saving failed, what to do)
  const timeUpBanner = R.ended === 'timeUp'
    ? h('div', { class: 'callout warn res-timeup', role: 'note' },
      h('p', null, h('b', null, t('result.timeUp.title'))),
      h('p', null, recordId == null ? t('result.timeUp.notSaved') : open > 0 ? tn('result.timeUp.body', open) : t('result.timeUp.bodyNone')))
    : null;

  // v1.3 (A1): a result that is not saved yet: a fixed banner with a retry button (the answers are still on this device)
  const unsaved = R.unsaved;
  const unsavedBanner = unsaved
    ? unsaved.state === 'saved'
      ? h('div', { class: 'callout res-unsaved', role: 'status' }, h('p', null, t('result.unsaved.done')))
      : h('div', { class: 'callout warn res-unsaved', role: 'status' },
        h('p', null, t(unsaved.auto ? 'result.unsaved.auto' : 'result.unsaved')),
        h('div', { class: 'acts' },
          h('button', {
            class: 'btn primary', type: 'button', disabled: unsaved.state === 'saving', 'aria-busy': unsaved.state === 'saving' ? 'true' : null,
            onclick: () => void retryUnsavedResult(),
          }, t(unsaved.state === 'saving' ? 'result.unsaved.saving' : 'result.unsaved.retry'))))
    : null;

  const rows = results.map((r, i) => ({
    correct: r.correct,
    unanswered: r.unanswered,
    unchecked: r.unchecked,
    render: () => reviewItem({ q: r.q, ans: r.ans, correct: r.correct, unanswered: r.unanswered, unchecked: r.unchecked }, {
      no: i + 1,
      ai: { page: 'result', mode: R.kind, key: R.key, startedAt: R.startedAt, recordId: R.recordId },
    }),
  }));

  // v3.9: the main step in navy and, while there are more questions, another set beside it. The set is drawn when it is started, so a
  // redraw of this page never changes it under the finger
  const more = another(R);
  const step = (label: string, onclick: () => void, primary: boolean): HTMLElement => h('button', { class: primary ? 'btn primary' : 'btn', type: 'button', onclick }, label);
  const main = wrong > 0 ? step(tn('result.retryWrong', wrong), retryWrong, true) : open > 0 ? step(tn('result.doOpen', open), doOpen, true) : null;
  const nextBtn = more ? step(t(more.mode === 'weak' ? 'result.nextWeak' : more.fresh === more.qs.length ? 'result.next' : 'result.nextSame'), () => {
    const set = another(R);
    if (set) void startExam(set.qs, set.mode, R.kind, { limit: R.limit, choice: set.choice });
  }, !main) : null;
  if (nextBtn) nextBtn.id = 'res-next';
  const homeFirst = !main && !nextBtn;

  // The other next steps (RS-1): the same DOM at every width: the label beside the icon, on phones under it (v3.8), only a phone
  // turned sideways shows the icons alone (CSS, `.lbl`)
  const action = (icon: 'retake' | 'list' | 'study', label: string, onClick: () => void): HTMLElement => {
    const b = iconButton({ icon, label, onClick });
    b.classList.add('res-act');
    b.append(h('span', { class: 'lbl', 'aria-hidden': 'true' }, label));
    return b;
  };

  const info: ScoreInfo = { key: `result:${R.key}`, pct, good, wrong, label: t('result.scoreLabel', { pct }) };
  const d = R.prev ? pct - R.prev.percent : null;
  const say = scoreSay({ pct, good, wrong, open });
  const gone = leftBook(R);
  const facts = open > 0 ? t(practice ? 'result.summaryUnchecked' : 'result.summaryOpen', { good, wrong, open })
    : wrong === 0 ? tn('result.allCorrect', n) : t('result.summary', { good, wrong });
  if (good === n && n >= PARTY_FROM && S.settings.answerFx && once(`party:${R.key}`)) window.requestAnimationFrame(() => answerFx(true, { key: R.key }));
  const parts = reviewParts(`result:${R.key}`, rows, { get: () => S.rvFilter, set: (f) => { S.rvFilter = f; } });

  return h('div', { class: 'page page-result' },
    pageHead(t(practice ? 'result.titlePractice' : 'result.title')),
    unsavedBanner,
    h('section', { class: 'score' },
      art().score?.(info) ?? h('div', { class: 'big num', role: 'img', 'aria-label': info.label }, String(pct), h('small', null, '%')),
      h('div', { class: 'says' },
        h('p', { class: 'res-say' }, tn(SAY[say], say === 'rest' || say === 'none' ? open : wrong)),
        h('p', { class: 'res-facts' }, facts),
        gone > 0 ? h('p', { class: 'res-prev up' }, tn('result.out', gone)) : null,
        d == null ? null : h('p', { class: 'res-prev' + (d > 0 ? ' up' : '') }, d === 0 ? t('result.prev.same') : t(d > 0 ? 'result.prev.up' : 'result.prev.down', { n: Math.abs(d) }))),
      h('div', { class: 'res-more' },
        h('p', { class: 'dim' }, metaText),
        // TL-5a: a hand-submitted exam with not-completed questions says what that means (the time-up banner says it otherwise)
        open > 0 && R.ended !== 'timeUp' ? h('p', { class: 'dim res-opennote' }, t(practice ? 'result.uncheckedNote' : 'result.openNote')) : null,
        timeUpBanner,
        // Questions deleted during the exam (v0.6.5): left out of the score, the record and the review below
        R.notCounted ? h('div', { class: 'callout warn res-gone', role: 'note' }, h('p', null, tn('result.notCounted', R.notCounted))) : null),
      h('div', { class: 'acts' },
        h('div', { class: 'res-main' }, main, nextBtn, homeFirst ? step(t('result.home'), home, true) : null),
        action('retake', t(practice ? 'result.againPractice' : 'result.again'), again),
        recordId != null ? action('list', t('result.viewRecord'), () => navigate({ name: 'record', id: recordId })) : null,
        homeFirst ? null : action('study', t('result.home'), home))),
    parts.els,
    jumpButton(rows, parts));
}
