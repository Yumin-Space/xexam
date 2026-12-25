// v3.9 Home: start at once, without the way over Exam & practice: another round like the last one, and the wrong-answer notebook.
// Shown only while nothing is unfinished (then the Continue card is the thing to do) and only for what still exists.
import '../styles/quick-start.css';
import { ICONS, icon } from './shell.ts';
import { inNotebook, masterStreakOf, pickQuestions, poolOf } from '../domain/grading.ts';
import { wholeNotebook } from '../domain/choice.ts';
import { choiceOf } from '../domain/last-scope.ts';
import { pickWeak, WEAK_ROUND } from '../domain/weak-pick.ts';
import { t, tn } from '../i18n/index.ts';
import { startExam } from '../state/actions.ts';
import { lastRoundScope } from '../state/last-choice.ts';
import { questionSheetKey, S } from '../state/store.ts';
import { drawUnfinished } from '../state/unfinished.ts';
import { h } from '../utils/dom.ts';

const ICON_AGAIN = [{ d: 'M19.5 12a7.5 7.5 0 1 1-2.4-5.5' }, { d: 'M19.8 3.6v4h-4' }, { d: 'M10.4 9.2v5.6l4.4-2.8z' }];

function key(id: string, cls: string, ico: Parameters<typeof icon>[0], title: string, sub: string, onclick: () => void): HTMLElement {
  return h('button', { id, class: `quick ${cls}`, type: 'button', onclick }, icon(ico, 'ico quick-ico'),
    h('span', { class: 'quick-t' }, h('b', null, title), h('span', { class: 'quick-sub' }, sub)));
}

export function quickStart(): HTMLElement | null {
  const bank = S.bank;
  if (!bank || drawUnfinished().length > 0) return null;
  const keys: HTMLElement[] = [];
  const last = lastRoundScope();
  if (last && !last.weak) {
    const choice = choiceOf(last);
    const pool = poolOf(bank.questions, new Set(choice.sheets), 'all', S.progress, questionSheetKey);
    const n = Math.min(last.total, pool.length);
    if (n > 0) {
      const names = last.banks.map((b) => b.name).join(t('common.listSep'));
      keys.push(key('quick-again', 'quick-again', ICON_AGAIN, t('dash.quick.again'), t('dash.quick.againSub', { n, names }),
        () => void startExam(pickQuestions(pool, n, true), 'all', 'practice', { choice })));
    }
  }
  const streak = masterStreakOf(S.progress);
  const missed = bank.questions.filter((q) => inNotebook(S.progress?.questions?.[q.id], streak));
  if (missed.length > 0) {
    const n = Math.min(WEAK_ROUND, missed.length);
    keys.push(key('quick-wrong', 'quick-wrong', ICONS.notebook, t('dash.quick.wrong'),
      n < missed.length ? t('dash.quick.wrongSome', { n, total: missed.length }) : tn('dash.quick.wrongAll', n),
      () => void startExam(pickWeak(missed, S.progress, n), 'weak', 'practice', { choice: wholeNotebook(S.banks, WEAK_ROUND) })));
  }
  return keys.length ? h('div', { class: 'quick-row', 'data-n': String(keys.length), role: 'group', 'aria-label': t('dash.quick.group') }, ...keys) : null;
}
