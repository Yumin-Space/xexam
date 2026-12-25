// Home page: continue an unfinished exam or practice, choose banks / sheets / range / count and start an exam or (v0.6.5)
// a practice, plus the latest result (exam or practice).
import { pencilDoodle, rulerDoodle } from '../components/doodle.ts';
import '../styles/home.css';
import { bankName, modeName, pageHead, recordBankNames } from '../components/common.ts';
import { aiSetBadge } from '../components/ai-badge.ts';
import { genCardHost, homeGenButton, placeholderRow } from '../components/ai-gen.ts';
import { aiPlusNow, naTag, summaryButton } from '../components/ai-plus-controls.ts';
import { kindTag } from '../components/kind-tag.ts';
import { holdTip } from '../components/tooltip.ts';
import { icon } from '../components/shell.ts';
import { controlState, recordSummaryExtra } from '../domain/ai-plus.ts';
import { kindOf } from '../domain/attempt.ts';
import { groupBanks, triState } from '../domain/categories.ts';
import { effectiveCount, wishOf } from '../domain/count.ts';
import { agoOf, placeName } from '../domain/devices.ts';
import { LIMIT_MAX_MINUTES, LIMIT_MIN_MINUTES, autoTick, countdownText, readLimitControls, resumeView } from '../domain/exam-timer.ts';
import { inNotebook, masterStreakOf, pickQuestions, poolOf } from '../domain/grading.ts';
import { LIMIT_STEP, minutesEach, stepMinutes, suggestMinutes } from '../domain/limit-suggest.ts';
import { serverText } from '../i18n/errors.ts';
import { t, tn } from '../i18n/index.ts';
import { routeHash, type Route } from '../router.ts';
import { isSendingUnsent, navigate, onRouteChange, render, resumeAndSubmit, resumeSession, sendUnsentNow, startExam } from '../state/actions.ts';
import { lastRoundScope } from '../state/last-choice.ts';
import { noteDiscarded } from '../state/saved-sync.ts';
import { drawUnfinished, type Unfinished } from '../state/unfinished.ts';
import { unsentResults } from '../state/unsent-results.ts';
import { S, bankIdsOf, canManageBanks, isAdmin, onClearUserData, pool, questionSheetKey, sheetKey } from '../state/store.ts';
import type { AttemptKind, BankCategory, BankSummary, Mode } from '../types/api.ts';
import { ask } from '../utils/dialog.ts';
import { h, scrollToY, type Child } from '../utils/dom.ts';
import { fmtTime } from '../utils/format.ts';
import { liftToastAbove } from '../utils/toast.ts';

/**
 * v1.1 (TL-1): the exam time-limit controls. Kept only here, so a re-render of Home (library refresh, AI status) keeps what was
 * typed; back to the defaults (unticked, empty) when an exam starts, when the route leaves Home, on sign-out and on reload.
 * Never written to localStorage, the settings or `S.cfg`.
 */
/**
 * `bad`: a start was refused because of it (the message stays until the field changes, also over a redraw).
 * v3.9 `auto`: `raw` is the proposal (domain/limit-suggest.ts), so it follows the number of questions until somebody changes it
 */
const limitDraft = { checked: false, raw: '', bad: false, auto: false };
const resetLimitDraft = (): void => {
  limitDraft.checked = false;
  limitDraft.raw = '';
  limitDraft.bad = false;
  limitDraft.auto = false;
};
onRouteChange((from) => {
  if (from.name !== 'study') return;
  resetLimitDraft();
  countDraft = null;
});
onClearUserData(resetLimitDraft);

/**
 * v3.9: the sheets that a tap on "Wrong-answer notebook" ticked because nothing was, the count that came with them and the one there was
 * `before`. Going back to "All" takes exactly this choice back; null once the person has changed it or a set was started from it.
 */
let viaNotebook: { keys: Set<string>; count: number | null; before: number | null } | null = null;
/** That choice is over: the count of before comes back, unless another one was typed meanwhile */
function endViaNotebook(): void {
  if (viaNotebook && S.cfg.count === viaNotebook.count) S.cfg.count = viaNotebook.before;
  viaNotebook = null;
}
onClearUserData(() => {
  viaNotebook = null;
});
/** A notebook round started that way asks this many questions, unless a count was chosen before */
const NOTEBOOK_ROUND = 20;
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((k) => b.has(k));

/** Full-width digits typed into the field are shown as ASCII digits */
const asciiDigits = (raw: string): string => raw.replace(/[\uFF10-\uFF19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));

/** Wrong-answer notebook over the active questions: total size and size per sheet key */
interface Notebook {
  total: number;
  byKey: Map<string, number>;
  /** Correct answers in a row needed to leave the notebook */
  streak: number;
}

function notebook(): Notebook {
  const streak = masterStreakOf(S.progress);
  const byKey = new Map<string, number>();
  let total = 0;
  for (const q of S.bank?.questions ?? []) {
    if (!inNotebook(S.progress?.questions?.[q.id], streak)) continue;
    total++;
    const k = questionSheetKey(q);
    byKey.set(k, (byKey.get(k) ?? 0) + 1);
  }
  return { total, byKey, streak };
}

/** An in-app link: a real href (open in a new tab works), plain clicks go through navigate() */
function link(route: Route, label: Child, cls = 'btn'): HTMLAnchorElement {
  return h('a', {
    class: cls,
    href: routeHash(route),
    onclick: (e: MouseEvent) => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      navigate(route);
    },
  }, label);
}

type Fact = [label: string, value: Child, cls?: string];

/** A small label / value list */
function facts(rows: Array<Fact | null>): HTMLDListElement {
  return h('dl', { class: 'home-facts props' }, rows.map((r) => (r ? [h('dt', null, r[0]), h('dd', { class: r[2] }, r[1])] : null)));
}

/** HM-4: the sub line of a bank / sheet row; the review count joins it (last part, in the wrong colour) instead of a chip */
function subLine(base: string, review: number): HTMLElement {
  return h('span', { class: 'sub' }, base, review ? [' · ', h('span', { class: 'nbwrong', title: t('home.pick.notebookTitle') }, t('home.pick.notebook', { n: review }))] : null);
}

// ---------------------------------------------------------------- unfinished exam

/** The small clock at the left of the unfinished-exam banner */
const ICON_RESUME = [{ cx: 12, cy: 12, r: 8.5 }, { d: 'M12 7.5V12l3 2' }];

async function discardSaved(key: string, practice: boolean): Promise<void> {
  const yes = await ask({
    title: t(practice ? 'home.resume.discardTitlePractice' : 'home.resume.discardTitle'),
    body: t('home.resume.discardBody'),
    ok: t('home.resume.discardOk'),
    cancel: t('home.resume.discardCancel'),
    danger: true,
  });
  if (!yes) return;
  // v3.8: gone here at once, and on every other device of the account (the server is told, no reminder comes for it either)
  noteDiscarded(key);
  render();
}

/** v3.8: the small line of a session that another device wrote last: "上次在 iPhone · Safari · 5 分钟前" */
function lastOn(last: Unfinished['last']): HTMLElement | null {
  if (!last) return null;
  const { unit, n } = agoOf(last.at, Date.now() / 1000);
  return h('p', { class: 'rs-meta rs-last' }, t('home.resume.last', {
    where: placeName(last, t('devices.app'), t('devices.unknown')), ago: unit === 'now' ? t('home.ago.now') : tn(`home.ago.${unit}`, n),
  }));
}

/** v3.8: one card per unfinished session of the account, newest first (normally exactly one); above them the results that wait */
export function resumeCards(): HTMLElement[] {
  return [unsentNote(), ...drawUnfinished().map(resumeCard)].filter((x): x is HTMLElement => x != null);
}

/** An arrow out of a tray */
const ICON_UNSENT = [{ d: 'M12 15V4.5' }, { d: 'M8 8.5l4-4 4 4' }, { d: 'M4.5 14.5v5h15v-5' }];

/** v3.8: finished without a connection: the result is on this device and goes out by itself (null: nothing waits) */
function unsentNote(): HTMLElement | null {
  const n = unsentResults().length;
  if (!n) return null;
  const busy = isSendingUnsent();
  return h('section', { class: 'resume home-resume home-unsent', 'aria-labelledby': 'home-unsent-h' },
    h('div', { class: 'rs-text' },
      icon(ICON_UNSENT, 'ico rs-ico'),
      h('h2', { id: 'home-unsent-h' }, tn('home.unsent.title', n)),
      h('p', { class: 'rs-meta' }, t('home.unsent.body'))),
    h('div', { class: 'rs-acts' },
      h('button', {
        id: 'home-unsent-go', class: 'btn', type: 'button', 'aria-disabled': busy ? 'true' : null, 'aria-busy': busy ? 'true' : null, onclick: () => void sendUnsentNow(),
      }, t(busy ? 'home.unsent.sending' : 'home.unsent.go'))));
}

function resumeCard({ sv, last }: Unfinished, i: number): HTMLElement {
  const practice = sv.kind === 'practice';
  // HM-6: "Unfinished practice · Question 12/51", the bank, then Continue and Discard (what was saved stays in the title)
  const names = bankIdsOf(sv.qs).map(bankName).join(t('common.listSep'));
  const detail = [names, sv.mode !== 'all' ? modeName(sv.mode) : '', t('home.resume.lead')].filter(Boolean).join(' · ');
  // TL-6: a timed exam shows the time left instead of the time used; a session whose time ran out can only be submitted
  const timed = practice ? { left: null, timeUp: false } : resumeView(sv.timed, sv.elapsed);
  const total = sv.qs.length;
  const done = practice ? t('home.resume.checked', { n: sv.checked.size, total }) : t('home.resume.answered', { n: sv.answered, total });
  const titleId = i ? `home-resume-h${i + 1}` : 'home-resume-h';
  return h('section', { class: 'resume home-resume', 'aria-labelledby': titleId },
    h('div', { class: 'rs-text', title: detail },
      icon(ICON_RESUME, 'ico rs-ico'),
      h('div', { class: 'rs-head' },
        h('h2', { id: titleId }, t(practice ? 'home.resume.titlePractice' : 'home.resume.title')),
        h('span', { class: 'rs-where num' }, t('home.resume.pos', { i: sv.idx + 1, n: total }))),
      // Which bank it is: said on the card, a touch screen never shows a title (a long name is cut, the count is not)
      h('p', { class: 'rs-meta rs-bank' }, h('span', { class: 'rs-bank-t' }, names), timed.timeUp || timed.left != null ? null : h('span', { class: 'rs-bank-n num' }, done)),
      timed.timeUp ? h('p', { class: 'rs-meta' }, t('home.resume.timeUp'))
        : timed.left != null ? h('p', { class: 'rs-meta' }, t('home.resume.progressTimed', { answered: sv.answered, total, left: countdownText(timed.left) })) : null,
      lastOn(last),
      sv.dropped ? h('p', { class: 'rs-meta' }, tn('home.resume.dropped', sv.dropped)) : null),
    h('div', { class: 'rs-acts' },
      timed.timeUp
        ? h('button', { class: 'btn primary', type: 'button', id: `resume-go-${sv.key}`, onclick: () => resumeAndSubmit(sv.key) }, t('home.resume.submitNow'))
        : h('button', { class: 'btn primary', type: 'button', id: `resume-go-${sv.key}`, onclick: () => resumeSession(sv.key) }, t('home.resume.continue')),
      h('button', { class: 'btn quiet', type: 'button', id: `resume-drop-${sv.key}`, onclick: () => void discardSaved(sv.key, practice) }, t('home.resume.discard'))));
}

// ---------------------------------------------------------------- start an exam
// v3.8: the page is drawn again when another device changes something, also while somebody is using it. The controls carry an id, so
// they keep the focus then (utils/dom.ts keepFocus).

/** The number being typed into the count field (null: nobody is typing); a redraw must not fill a field that was just emptied */
let countDraft: string | null = null;

/** "All questions": a stack of sheets. "Wrong-answer notebook": a notebook with a cross. */
const ICON_ALL = [{ d: 'M12 4 3.5 8.5 12 13l8.5-4.5L12 4Z' }, { d: 'M3.5 12.5 12 17l8.5-4.5' }, { d: 'M3.5 16.5 12 21l8.5-4.5' }];
const ICON_CHEVRON = [{ d: 'M6.5 9.5 12 15l5.5-5.5' }];
/** A chevron pointing right: the third action of the latest-result card ("Records ›") */
const ICON_FWD = [{ d: 'M9.5 6.5 15 12l-5.5 5.5' }];
/** Banks the user unfolded / folded during this visit (otherwise: unfolded when there are at most two banks) */
const openBanks = new Map<number, boolean>();
/** v3.1: category groups the user folded (0 = uncategorised); open by default, in memory only */
const foldedCats = new Set<number>();
const ICON_WEAK = [{ d: 'M6.5 3.5h9l3 3v14h-12Z' }, { d: 'M9.8 10.3l4.4 4.4' }, { d: 'M14.2 10.3l-4.4 4.4' }];

/** v3.9: "Same as last time" (the round arrow of the Home key that does the same), the arrow up to the list, − and + */
const ICON_AGAIN = [{ d: 'M19.5 12a7.5 7.5 0 1 1-2.4-5.5' }, { d: 'M19.8 3.6v4h-4' }];
const ICON_UP = [{ d: 'M12.8 20.5C11.3 15.7 11.4 10.6 12.3 4.4' }, { d: 'M6.8 9.6C9 8 10.9 6.3 12.3 4.2c1.2 2.2 2.8 4 4.9 5.4' }];
const ICON_LESS = [{ d: 'M6 12h12' }];
const ICON_MORE = [{ d: 'M6 12h12' }, { d: 'M12 6v12' }];

interface BankPick {
  id: number;
  /** Folds / unfolds the sheets */
  setOpen: (open: boolean) => void;
  /** Keys of the bank's usable sheets */
  keys: string[];
  box: HTMLInputElement;
  row: HTMLElement;
  /** "1 of 2 sheets selected" while only part of the bank is selected (visible also when the bank is folded) */
  info: HTMLElement;
  sheets: Array<{ key: string; box: HTMLInputElement }>;
}

/**
 * No questions to practise. An administrator imports a workbook. A bank manager (v0.6.5) can import one too (it becomes
 * theirs) or be given access to one. A plain user who sees no bank at all has not been given any yet (since v0.6.5 an
 * administrator chooses each user's banks; GET /api/banks lists only those), so they are asked to tell an administrator.
 */
function emptyState(): HTMLElement {
  const some = S.banks.length > 0;
  if (isAdmin()) {
    return h('div', { class: 'emptybank' },
      h('p', null, t(some ? 'home.empty.noQuestions' : 'home.empty.noBanks')),
      link({ name: 'banks' }, t('home.empty.go'), 'btn primary'));
  }
  // A bank manager can import banks and update their own, so they get the way to Question banks too (v0.7.5)
  if (canManageBanks()) {
    return h('div', { class: 'emptybank' },
      h('p', null, t(some ? 'home.empty.noQuestionsManager' : 'home.empty.noBanksManager')),
      link({ name: 'banks' }, t('home.empty.go'), 'btn primary'));
  }
  return h('div', { class: 'emptybank' }, h('p', null, t(some ? 'home.empty.noQuestionsUser' : 'home.empty.noAccess')));
}

/** What "Same as last time" would tick: the sheets, where the questions come from, how many there are */
interface Again {
  /** Per bank its sheets; `some`: not all of them, so the bank is unfolded to show which */
  banks: Array<{ id: number; keys: string[]; some: boolean }>;
  names: string;
  weak: boolean;
  /** The count of the round, null: all of them */
  wish: number | null;
  n: number;
}

/**
 * What the newest record was drawn from (state/last-choice.ts). Nothing is ever ticked by itself (owner, v2.4). Order and time limit
 * stay at their defaults. Null after a notebook round whose banks have nothing left in the notebook: it would start all of their
 * questions; null also when none of the questions is left. v3.9: a round of the notebook is a short one, so its count comes back too,
 * and a bank without a missed question is not ticked for it.
 */
function lastRound(nb: Notebook): Again | null {
  const last = lastRoundScope();
  if (!last) return null;
  const from = last.weak ? last.banks.filter((b) => b.sheets.some((s) => nb.byKey.has(sheetKey(b.id, s)))) : last.banks;
  const banks = from.map((b) => ({
    id: b.id, keys: b.sheets.map((s) => sheetKey(b.id, s)),
    some: b.sheets.length < (S.banks.find((x) => x.id === b.id)?.sheets.filter((s) => s.usable > 0).length ?? 0),
  }));
  const all = poolOf(S.bank?.questions ?? [], new Set(banks.flatMap((b) => b.keys)), last.weak ? 'weak' : 'all', S.progress, questionSheetKey).length;
  const wish = last.total < all ? last.total : null;
  const n = effectiveCount(wish, all);
  return n > 0 ? { banks, names: from.map((b) => b.name).join(t('common.listSep')), weak: last.weak, wish, n } : null;
}

/** v3.9: the main key of the start bar while nothing is ticked (before: a small link beside "select a sheet") */
function againButton(x: Again, onclick: () => void): HTMLElement {
  const n = x.weak && x.wish == null ? t('home.pick.notebook', { n: x.n }) : tn('common.questions', x.n);
  const label = t('home.again.of', { names: x.names });
  return h('button', { id: 'home-again', class: 'btn home-again', type: 'button', title: label, 'aria-label': `${label} · ${n}`, onclick },
    icon(ICON_AGAIN, 'ico home-again-ico'),
    h('span', { class: 'home-again-t' }, h('b', null, t('home.again')), h('span', { class: 'home-again-of' }, x.names)),
    h('span', { class: 'home-again-n num' }, n));
}

/** Every control has an id: a redraw in the background (a sync, the AI status) then gives the focus back (utils/dom.ts keepFocus) */
function startPanel(nb: Notebook): HTMLElement {
  const b = S.bank;
  const cfg = S.cfg;
  // The header row holds the title and, on its right, the "questions from" choice
  const head = h('div', { class: 'home-setup-head' }, h('h2', { id: 'home-setup-h' }, t('home.setup.title')));
  const panel = h('section', { class: 'panel home-setup', 'aria-labelledby': 'home-setup-h' },
    head,
    b?.error ? h('div', { class: 'err', role: 'alert' }, h('p', null, serverText(b.error))) : null);

  const listed = S.banks.filter((x) => x.total > 0);
  if (!b || !b.questions.length || !listed.length) {
    panel.append(emptyState());
    return panel;
  }

  const selected = cfg.selected ?? new Set<string>();
  cfg.selected = selected;
  const notebookInSelection = (): number => {
    let n = 0;
    for (const k of selected) n += nb.byKey.get(k) ?? 0;
    return n;
  };
  // Only "all questions" and the notebook can be chosen here ("retry" is started from a result or a record)
  if (cfg.mode !== 'weak' || !notebookInSelection()) cfg.mode = 'all';

  // Banks and sheets
  const picks: BankPick[] = [];
  /** `at`: the box that was pressed */
  const toggle = (keys: readonly string[], on: boolean, at?: HTMLElement): void => {
    for (const k of keys) {
      if (on) selected.add(k);
      else selected.delete(k);
    }
    endViaNotebook();
    scopeChanged();
    // v3.9: the bar grows with the first tick: the row that was ticked stays in sight above it
    const row = at?.closest('.home-bankhead, .home-sheetrow, .home-cathead')?.getBoundingClientRect();
    const over = row ? row.bottom - goBar.getBoundingClientRect().top : 0;
    if (over > 0) scrollToY(window.scrollY + over + 8, true);
  };

  /** A tap anywhere on a head except its checkbox (and its own buttons / tips) presses the head's fold button */
  const onHeadClick = (head: HTMLElement, foldBtn: HTMLElement): HTMLElement => {
    head.addEventListener('click', (e) => {
      if (!(e.target instanceof Element) || e.target.closest('input, label.tapbox, button, a, .has-tip')) return;
      foldBtn.click();
    });
    return head;
  };

  const bankGroup = (bank: BankSummary): HTMLElement => {
    const usable = bank.sheets.filter((s) => s.usable > 0);
    const keys = usable.map((s) => sheetKey(bank.id, s.name));
    const box = h('input', {
      id: `home-bank-${bank.id}`, type: 'checkbox', 'aria-controls': `home-sheets-${bank.id}`, 'aria-label': bank.name,
      onchange: () => toggle(keys, box.checked, box),
    });
    // Folded banks keep the list short without a scrolling box inside the page (nested scrolling fights the page on phones)
    const open = openBanks.get(bank.id) ?? listed.length <= 2;
    const info = h('span', { class: 'sub home-selinfo' });
    // (owner) only the checkbox ticks: the rest of the row (the name, the counts, the empty space) folds / unfolds the sheets
    const label = h('div', { class: 'home-bankrow' }, h('label', { class: 'tapbox' }, box),
      h('span', { class: 'grow' },
        h('span', { class: 'name', title: bank.name }, bank.name),
        subLine(t('home.pick.bankSub', { questions: tn('common.questions', bank.total), sheets: tn('common.sheets', usable.length) }),
          keys.reduce((n, k) => n + (nb.byKey.get(k) ?? 0), 0)),
        info));
    const tipOf = (isOpen: boolean): string => t(isOpen ? 'home.pick.hideSheets' : 'home.pick.showSheets', { name: bank.name });
    const setOpen = (now: boolean): void => {
      sheetBox.hidden = !now;
      openBanks.set(bank.id, now);
      expand.setAttribute('aria-expanded', String(now));
      expand.setAttribute('aria-label', tipOf(now));
      expand.title = tipOf(now);
    };
    const sheetBox = h('div', { class: 'home-sheets', id: `home-sheets-${bank.id}`, role: 'group', 'aria-label': bank.name, hidden: !open });
    const expand = h('button', {
      id: `home-expand-${bank.id}`, class: 'home-expand', type: 'button', 'aria-expanded': String(open), 'aria-controls': `home-sheets-${bank.id}`,
      'aria-label': tipOf(open), title: tipOf(open), onclick: () => setOpen(sheetBox.hidden),
    }, icon(ICON_CHEVRON));
    // GB-6: the AI+题集 marker sits at the right end of an AI bank's row, between the label and the chevron (a tap on it never
    // toggles the checkbox); sheet rows get nothing
    const row = h('div', { class: 'home-bankhead' }, label, bank.ai ? aiSetBadge(bank.ai) : null, expand);
    row.addEventListener('click', (e) => {
      if (!(e.target instanceof Element) || e.target.closest('input, label.tapbox, button, a, .home-expand, .has-tip')) return;
      expand.click();
    });
    const pick: BankPick = { id: bank.id, setOpen, keys, box, row, info, sheets: [] };
    picks.push(pick);

    // v3.1.1 (owner): a sheet whose questions are all retired is not listed, and no retired counts are shown
    const sheetRows = usable.map((s, i) => {
      const key = sheetKey(bank.id, s.name);
      const sbox = h('input', { id: `home-sheet-${bank.id}-${i}`, type: 'checkbox', onchange: () => toggle([key], sbox.checked, sbox) });
      pick.sheets.push({ key, box: sbox });
      return h('label', { class: 'home-sheetrow' }, sbox,
        h('span', { class: 'grow' },
          h('span', { class: 'name' }, s.name),
          subLine(tn('home.pick.sheetSub', s.usable), nb.byKey.get(key) ?? 0)));
    });

    // One card per bank: the bank row is the card's header, its sheets are compact rows inside the same card
    sheetBox.append(...sheetRows);
    return h('div', { class: 'home-bank' }, row, sheetBox);
  };

  /** v3.1: one box per category group; ticking it selects / clears every usable sheet of its banks */
  const catBoxes: Array<{ keys: string[]; box: HTMLInputElement; setOpen: (open: boolean) => void }> = [];
  const catGroup = (cat: BankCategory | null, banks: BankSummary[]): HTMLElement => {
    const id = cat?.id ?? 0;
    const name = cat?.name ?? t('banks.cat.none');
    const keys = banks.flatMap((b) => b.sheets.filter((s) => s.usable > 0).map((s) => sheetKey(b.id, s.name)));
    const bodyId = `home-catbody-${id}`;
    const open = !foldedCats.has(id);
    const box = h('input', {
      id: `home-cat-${id}`, type: 'checkbox', class: 'home-catbox', 'aria-label': t('banks.cat.selectAll', { name }), disabled: keys.length === 0,
      onchange: () => toggle(keys, box.checked, box),
    });
    const label = (isOpen: boolean): string => t(isOpen ? 'banks.cat.fold' : 'banks.cat.unfold', { name });
    const body = h('div', { class: 'home-catbody', id: bodyId, hidden: !open }, banks.map(bankGroup));
    const fold = h('button', {
      id: `home-catfold-${id}`, class: 'home-catfold', type: 'button', 'aria-expanded': String(open), 'aria-controls': bodyId, 'aria-label': label(open),
      onclick: () => setOpen(body.hidden),
    }, icon(ICON_CHEVRON));
    const setOpen = (now: boolean): void => {
      body.hidden = !now;
      if (now) foldedCats.delete(id);
      else foldedCats.add(id);
      fold.setAttribute('aria-expanded', String(now));
      fold.setAttribute('aria-label', label(now));
    };
    catBoxes.push({ keys, box, setOpen });
    // The box lines up with the bank boxes below it and the fold button with their expand buttons (parent before child)
    return h('div', { class: 'home-cat' },
      // (owner) only the checkbox ticks: the rest of the head folds / unfolds the category like the chevron
      onHeadClick(h('div', { class: 'home-cathead' },
        h('div', { class: 'home-catlabel' }, h('label', { class: 'tapbox' }, box), h('span', { class: 'home-catname cat-folder', title: name }, name),
          h('span', { class: 'home-catcount' }, tn('banks.cat.count', banks.length))),
        fold), fold),
      body);
  };
  const grouped = groupBanks(listed, S.categories);
  // Groups without a bank to pick from are left out (a category may hold only empty banks)
  const groups = grouped.hasCategories
    ? grouped.groups.filter((g) => g.banks.length > 0).map((g) => catGroup(g.category, g.banks))
    : listed.map(bankGroup);
  const allKeys = picks.flatMap((p) => p.keys);
  const hidden = S.banks.length - listed.length;
  // The visible heading and "select all / clear" share one row; the legend names the group for screen readers
  const pickSet = h('fieldset', { class: 'home-pick' },
    h('legend', { class: 'sr-only' }, t('home.pick.legend')),
    h('div', { class: 'home-pick-head' },
      h('span', { class: 'home-pick-title', 'aria-hidden': 'true' }, t('home.pick.legend')),
      allKeys.length > 1 ? h('div', { class: 'home-pickacts' },
        h('button', { id: 'home-pick-all', class: 'btn quiet', type: 'button', onclick: () => toggle(allKeys, true) }, t('home.pick.all')),
        h('button', { id: 'home-pick-none', class: 'btn quiet', type: 'button', onclick: () => toggle(allKeys, false) }, t('home.pick.none'))) : null),
    h('div', { class: 'home-picklist' }, placeholderRow('study'), groups),
    hidden ? h('p', { class: 'dim home-note' }, tn('home.pick.hiddenBanks', hidden)) : null);

  // Range (mode)
  const modeBox = (val: Mode): HTMLInputElement => h('input', {
    id: `home-mode-${val}`, type: 'radio', name: 'home-mode', value: val,
    onchange: () => {
      if (val === 'weak') tickNotebook();
      else untickNotebook();
      cfg.mode = val;
      scopeChanged();
    },
  });
  /** v3.9: "Notebook" while nothing is ticked: the person's own tap ticks every sheet that has a question in it */
  const tickNotebook = (): void => {
    if (selected.size) return;
    const keys = allKeys.filter((k) => nb.byKey.has(k)), before = cfg.count;
    for (const k of keys) selected.add(k);
    if (cfg.count == null && nb.total > NOTEBOOK_ROUND) cfg.count = NOTEBOOK_ROUND;
    viaNotebook = { keys: new Set(keys), count: cfg.count, before };
  };
  /** Back to "All": the choice that came with the notebook goes with it, one that was changed since then stays */
  const untickNotebook = (): void => {
    if (viaNotebook && sameSet(viaNotebook.keys, selected)) selected.clear();
    endViaNotebook();
  };
  const allBox = modeBox('all');
  const weakBox = modeBox('weak');
  // Two compact choices with an icon and a count; the explanation is one short line under them, only when it matters
  const allCount = h('span', { class: 'mseg-n num' });
  const weakCount = h('span', { class: 'mseg-n num' });
  const modeHint = h('p', { class: 'mseg-hint', id: 'home-mode-hint' });
  const weakRow = h('label', { class: 'mseg weak', title: t('mode.weak') }, weakBox, icon(ICON_WEAK, 'ico mseg-ico'), h('span', { class: 'mseg-label' }, h('span', { class: 'hm-full' }, t('home.mode.weakShort')), h('span', { class: 'hm-short' }, t('home.mode.weakPhone'))), weakCount);
  const modeSet = h('fieldset', { class: 'home-mode', 'aria-describedby': 'home-mode-hint' },
    h('legend', { class: 'sr-only' }, t('home.mode.legend')),
    h('div', { class: 'mseg-group' },
      h('label', { class: 'mseg', title: t('home.mode.allSub') }, allBox, icon(ICON_ALL, 'ico mseg-ico'), h('span', { class: 'mseg-label' }, t('home.mode.allShort')), allCount),
      weakRow));
  // GB-3: the AI generation button sits left of the 全部 / 错题本 switch; its label follows the switch and its state follows the
  // selection (refresh() below fills the slot; null = hidden, M-7)
  const genSlot = h('span', { class: 'home-gen-slot' });
  head.append(h('div', { class: 'home-setup-tools' }, genSlot, modeSet));
  head.after(modeHint);

  // Count, order, start
  const countInput = h('input', { id: 'home-count', type: 'number', min: '1', step: '1', inputmode: 'numeric', 'aria-label': t('home.count.label') });
  const shuffleBox = h('input', {
    id: 'home-shuffle', type: 'checkbox', checked: cfg.shuffle,
    onchange: () => {
      cfg.shuffle = shuffleBox.checked;
    },
  });
  // Start exam stays the main action; Start practice (v0.6.5) draws from the same scope, next to it. v0.7 (owner): Start exam
  // is solid green and Start practice solid orange (home.css)
  // v2.6 preview: in blackboard mode a hand-drawn ruler / pencil sits before the words (the stylesheet hides them otherwise)
  const startBtn = h('button', { id: 'home-start-exam', class: 'btn primary big home-go-exam', type: 'button', onclick: () => start('exam') }, rulerDoodle(), h('span', null, t('home.start')));
  const practiceBtn = h('button', {
    id: 'home-start-practice', class: 'btn big home-go-practice', type: 'button', title: t('home.startPractice.hint'), onclick: () => start('practice'),
  }, pencilDoodle(), h('span', null, t('home.startPractice')));
  const scopeText = h('p', { class: 'home-scope', role: 'status' });
  const scopeRow = h('div', { class: 'home-scoperow' });
  const last = lastRound(nb);
  const again = last ? againButton(last, () => {
    for (const b of last.banks) for (const k of b.keys) selected.add(k);
    cfg.mode = last.weak ? 'weak' : 'all';
    cfg.count = last.wish;
    // A bank with only some of its sheets ticked shows which ones
    for (const b of last.banks) if (b.some) picks.find((p) => p.id === b.id)?.setOpen(true);
    for (const c of catBoxes) if (c.keys.some((k) => selected.has(k))) c.setOpen(true);
    scopeChanged();
    (startBtn.disabled ? practiceBtn : startBtn).focus({ preventScroll: true });
    // The first bank that was ticked comes into view when it is behind the edge of the screen or the start bar
    const row = picks.find((p) => p.id === last.banks[0]?.id)?.row.closest('.home-bank');
    const box = row?.getBoundingClientRect();
    if (row && box && (box.top < 60 || box.bottom > goBar.getBoundingClientRect().top)) row.scrollIntoView({ block: 'center' });
  }) : null;
  scopeRow.append(...[scopeText, again].filter((x): x is HTMLElement => !!x));

  const readCount = (n: number): void => {
    cfg.count = wishOf(countInput.value, n);
  };

  /** The checked sheets in Home's order (AI banks included: the generation rules, M-9, are decided by the button's own state) */
  const scopeSheets = (): Array<{ bank: number; sheet: string }> =>
    S.banks.flatMap((b) => b.sheets.filter((sh) => sh.usable > 0 && selected.has(sheetKey(b.id, sh.name))).map((sh) => ({ bank: b.id, sheet: sh.name })));
  /** v3.1.1 (owner): an exam draws from ONE question bank; practice may mix banks. How many banks the selection spans */
  const banksInScope = (): number => new Set(scopeSheets().map((x) => x.bank)).size;

  const updateScope = (n: number): void => {
    const k = effectiveCount(cfg.count, n);
    const banks = banksInScope();
    scopeText.textContent = n === 0
      ? t(selected.size ? 'home.scopeEmpty' : 'home.scopeNoSheet')
      : banks > 1 ? (cfg.mode === 'weak' ? t('home.scopeWeakBanks', { n, banks }) : t('home.examOneBank', { n: banks }))
        : k < n ? t('home.scopePart', { n, count: k }) : tn('home.scope', n);
    scopeText.classList.toggle('home-scope-warn', n > 0 && banks > 1);
    // v3.5: the reason why nothing can start gets its own line on a phone held sideways (home.css), like the warning above
    scopeText.classList.toggle('home-scope-line', n === 0);
    // v3.9: with nothing ticked the bar holds "Same as last time" (or the way to the list, for somebody without a record) and the two
    // grey keys; what a start would ask appears with the first tick
    const idle = selected.size === 0;
    goBar.classList.toggle('home-go-idle', idle);
    scopeText.classList.toggle('sr-only', idle && !!again);
    if (idle && !again) scopeText.replaceChildren(icon(ICON_UP, 'ico home-up'), scopeText.textContent ?? '');
    opts.hidden = idle;
    if (again) again.hidden = !idle;
    showLimit(k);
  };

  /** False while the panel is drawn for the first time: only what a person does afterwards moves something */
  let drawn = false;
  let wasIdle = selected.size === 0;

  // Updates everything that depends on the selection in place (no re-render: keeps focus and scroll position)
  function refresh(): void {
    for (const c of catBoxes) {
      const st = triState(c.keys, selected);
      c.box.checked = st === 'all';
      c.box.indeterminate = st === 'some';
    }
    for (const p of picks) {
      const on = p.keys.filter((k) => selected.has(k)).length;
      p.box.checked = on > 0 && on === p.keys.length;
      p.box.indeterminate = on > 0 && on < p.keys.length;
      p.row.classList.toggle('part', p.box.indeterminate);
      p.info.textContent = p.box.indeterminate ? t('home.pick.partial', { on, n: p.keys.length }) : '';
      for (const s of p.sheets) s.box.checked = selected.has(s.key);
    }
    const inSel = notebookInSelection();
    // v3.9: nothing ticked: the notebook shows all it has and one tap takes it (tickNotebook)
    const free = selected.size === 0 && nb.total > 0;
    weakBox.disabled = inSel === 0 && !free;
    weakRow.classList.toggle('off', weakBox.disabled);
    if (cfg.mode === 'weak' && !inSel) cfg.mode = 'all';
    allBox.checked = cfg.mode === 'all';
    weakBox.checked = cfg.mode === 'weak';
    // (no "0" beside "All" while nothing is ticked: the stylesheet leaves an empty count out)
    allCount.textContent = selected.size ? String(poolOf(S.bank?.questions ?? [], selected, 'all', S.progress, questionSheetKey).length) : '';
    weakCount.textContent = String(free ? nb.total : inSel);
    // Say why the notebook cannot be chosen, or how a question leaves it while it is chosen; nothing otherwise
    modeHint.textContent = !nb.total ? t('home.mode.weakEmpty')
      : free ? ''
        : !inSel ? tn('home.mode.weakNone', nb.total)
          : cfg.mode === 'weak' ? tn('home.mode.weakSub', inSel, { k: nb.streak }) : '';
    modeHint.hidden = !modeHint.textContent;

    const n = pool().length;
    countInput.max = String(Math.max(1, n));
    countInput.disabled = n === 0;
    countInput.value = countDraft ?? (n ? String(effectiveCount(cfg.count, n)) : '');
    // An exam draws from one bank: with sheets of two or more banks ticked only practice can start (the scope line says why)
    startBtn.disabled = n === 0 || banksInScope() > 1;
    // v3.9: the pencil writes a stroke when its button comes alive (not on a redraw: there the button starts without the class)
    if (drawn && practiceBtn.disabled && n > 0) practiceBtn.classList.add('home-alive');
    if (n === 0) practiceBtn.classList.remove('home-alive');
    practiceBtn.disabled = n === 0;
    updateScope(n);
    // The bar grows with the first tick: the options come in softly, once
    if (drawn && wasIdle && selected.size) goBar.classList.add('home-go-woke');
    wasIdle = selected.size === 0;
    genSlot.replaceChildren(...[homeGenButton(cfg.mode === 'weak' ? 'wrong' : 'all', scopeSheets())].filter((x): x is HTMLElement => !!x));
  }

  /** Another control changed the scope: the field shows the count for it (a phone may leave the focus, and the typed text, in the field) */
  function scopeChanged(): void {
    countDraft = null;
    refresh();
  }

  // While typing only the scope text follows; the field itself is normalised when the edit is committed
  countInput.addEventListener('input', () => {
    const n = pool().length;
    countDraft = countInput.value;
    readCount(n);
    updateScope(n);
  });
  const typed = (): void => {
    // (a field that a redraw has just replaced: the typing goes on in the new one)
    if (!countInput.isConnected) return;
    countDraft = null;
    readCount(pool().length);
    refresh();
  };
  countInput.addEventListener('change', typed);
  countInput.addEventListener('blur', () => {
    if (countDraft != null || !countInput.value) typed();
  });

  function start(kind: AttemptKind): void {
    const p = pool();
    if (!p.length) return;
    if (kind === 'exam' && banksInScope() > 1) return;
    // TL-1: only the exam reads the time-limit controls; a practice ignores them, whatever they hold
    let limit: number | null = null;
    if (kind === 'exam') {
      const r = readLimitControls(limitBox.checked, limitInput.value);
      if (!r.ok) {
        showLimitError(true);
        limitInput.focus();
        return;
      }
      limit = r.limit;
    }
    countDraft = null;
    cfg.shuffle = shuffleBox.checked;
    const n = effectiveCount(cfg.count, p.length);
    const before = S.session;
    // (a count that is higher than what is there now stays the one that is wanted)
    const choice = { sheets: allKeys.filter((k) => selected.has(k)), n: cfg.count ?? n, weak: cfg.mode === 'weak' };
    void startExam(pickQuestions(p, n, cfg.shuffle), cfg.mode, kind, { limit, choice }).then(() => {
      if (S.session === before) return;
      // the controls go back to their defaults once an exam has started (an overwrite question answered "no" keeps them)
      if (kind === 'exam') resetLimitDraft();
      endViaNotebook();
    });
  }

  // TL-1: the exam time limit: a tick box, a number field of the count field's size, the unit; typing a digit ticks the box once
  const limitBox = h('input', {
    id: 'home-limit-on', type: 'checkbox', checked: limitDraft.checked,
    onchange: () => {
      limitDraft.checked = limitBox.checked;
      if (!limitBox.checked) showLimitError(false);
      // v3.9: each tick comes with a proposal, so a start works at once; no focus, no keyboard over the start buttons
      setLimit('', limitBox.checked);
      showLimit(asked());
    },
  });
  const limitInput = h('input', {
    id: 'home-limit-min', type: 'text', inputmode: 'numeric', autocomplete: 'off', maxlength: '4', class: 'home-limit-field', 'aria-label': t('home.limit.field'), value: limitDraft.raw,
  });
  const limitErr = h('p', { class: 'home-limit-err', role: 'alert' });
  const limitEach = h('span', { class: 'home-limit-each' });
  const step = (dir: -1 | 1): HTMLButtonElement => {
    const label = t(dir < 0 ? 'home.limit.less' : 'home.limit.more', { n: LIMIT_STEP });
    return h('button', {
      id: dir < 0 ? 'home-limit-less' : 'home-limit-more', class: 'home-limit-key', type: 'button', 'aria-label': label, title: label,
      onclick: () => {
        setLimit(String(stepMinutes(limitDraft.raw, dir, asked())), false);
        showLimitError(false);
        showLimit(asked());
      },
    }, icon(dir < 0 ? ICON_LESS : ICON_MORE));
  };
  const limitSet = h('span', { class: 'home-limit-set' }, h('span', { class: 'home-limit-step' }, step(-1), limitInput, step(1)),
    h('span', { class: 'home-limit-unit' }, t('home.limit.unit')));
  /** How many questions a start asks now */
  function asked(): number {
    return effectiveCount(cfg.count, pool().length);
  }
  function setLimit(raw: string, auto: boolean): void {
    limitDraft.raw = raw;
    limitDraft.auto = auto;
    limitInput.value = raw;
  }
  /** The minutes field while the limit is ticked; a proposal follows the `n` questions of the round */
  function showLimit(n: number): void {
    if (limitDraft.checked && limitDraft.auto && n > 0) setLimit(String(suggestMinutes(n)), true);
    limitSet.hidden = !limitDraft.checked;
    const each = limitDraft.checked ? minutesEach(limitDraft.raw, n) : null;
    limitEach.textContent = each ? t('home.limit.each', { n: each }) : '';
    limitEach.hidden = !each;
    goBar.classList.toggle('home-go-timed', limitDraft.checked);
  }
  const showLimitError = (on: boolean): void => {
    limitDraft.bad = on;
    if (on) limitInput.setAttribute('aria-invalid', 'true');
    else limitInput.removeAttribute('aria-invalid');
    limitErr.textContent = on ? t('home.limit.bad', { min: LIMIT_MIN_MINUTES, max: LIMIT_MAX_MINUTES }) : '';
    limitErr.hidden = !on;
  };
  showLimitError(limitDraft.bad);
  limitInput.addEventListener('input', () => {
    const next = asciiDigits(limitInput.value);
    if (next !== limitInput.value) limitInput.value = next;
    if (autoTick(limitDraft.raw, next, limitBox.checked)) {
      limitBox.checked = true;
      limitDraft.checked = true;
    }
    limitDraft.raw = next;
    limitDraft.auto = false;
    showLimitError(false);
    showLimit(asked());
  });
  holdTip(limitBox, t('home.limit.tip'));
  holdTip(limitInput, t('home.limit.tip'));
  // The tick and its words are the label; the field and its two keys stand beside it, so a press there never takes the tick away
  const limitRow = h('div', { class: 'home-limit' },
    h('label', { class: 'home-limit-on' }, limitBox, h('span', { class: 'home-limit-l' }, h('span', null, t('home.limit.check')), limitEach)), limitSet);

  // The bar pinned to the bottom, from top to bottom: what will be asked, the options, Start exam / Start practice (v3.9: in this order
  // at every size, before that a wide screen had the options under the buttons)
  const opts = h('div', { class: 'home-go-opts' },
    h('label', { class: 'home-count', title: t('home.count.label') }, h('span', null, t('home.count.short')), countInput),
    h('label', { class: 'home-shuffle', title: t('home.shuffle') }, shuffleBox, h('span', null, t('home.shuffle.short'))),
    limitRow);
  const goBar = h('div', { class: 'home-go' }, scopeRow, opts, limitErr, h('div', { class: 'home-go-btns' }, startBtn, practiceBtn));
  // The mode comes first: "practise my wrong answers" is a frequent start and should not sit below every sheet row
  panel.append(pickSet, goBar);
  // v1.0 (SH-4): toasts sit above the start bar while it is on screen (this moves the toasts, never the bar: HM-1)
  liftToastAbove(goBar);
  refresh();
  drawn = true;
  return panel;
}

// ---------------------------------------------------------------- side column

/**
 * A greyed AI summary: in the narrow cell the 无法使用 tag replaces the button's label (HM-2). The button keeps its label
 * (wrapped, hidden by CSS at 480 px and below) and gets its own copy of the tag; the tag after the button shows on wide
 * layouts only. The reason stays the accessible description.
 */
function tagInsideButton(root: HTMLElement, state: ReturnType<typeof controlState>): void {
  const btn = root instanceof HTMLButtonElement ? root : root.querySelector<HTMLButtonElement>('button.aip-sum-btn');
  const tag = naTag(state);
  if (!btn || !tag) return;
  for (const n of Array.from(btn.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) {
      const lbl = h('span', { class: 'hm-ai-lbl' }, n.textContent);
      btn.replaceChild(lbl, n);
    }
  }
  btn.append(h('span', { class: 'gen-na hm-ai-na', 'aria-hidden': 'true' }, tag.textContent));
}

function latestCard(): HTMLElement {
  const sec = h('section', { class: 'panel home-latest', 'aria-labelledby': 'home-latest-h' },
    h('h2', { id: 'home-latest-h' }, t('home.latest.title')));
  if (S.records == null) {
    sec.append(h('p', { class: 'dim' }, t('common.loading')));
    return sec;
  }
  const r = S.records[0];
  if (!r) {
    sec.append(h('p', { class: 'empty' }, t('home.latest.empty')));
    return sec;
  }
  // v1.1 (TL-7): a not-completed question is not wrong; v3.9: nor one of a practice that was not checked (of a record from before v0.5
  // that is not known)
  const practice = kindOf(r) === 'practice';
  const open = practice ? r.total - (r.answered ?? r.total) : r.unanswered ?? 0;
  const wrong = Math.max(0, r.total - r.correct - open);
  // v0.9: the AI summary of the latest record (only for users with the AI+ feature; greyed with its own tag when unusable)
  const view = aiPlusNow();
  const state = controlState(view, recordSummaryExtra(r), 'summary');
  const summary = view.show
    ? summaryButton({ id: r.id, at: r.at, kind: kindOf(r) }, state, { anchorKey: 'home-ai', quiet: false, tag: true })
    : null;
  if (summary && state.show && !state.usable) tagInsideButton(summary, state);
  // The latest record of either kind, with its Exam / Practice tag
  sec.append(
    h('div', { class: 'stat' },
      h('b', { class: 'num' }, t('home.latest.percent', { percent: r.percent })),
      h('span', { class: 'dim' }, t('home.latest.correct', { correct: r.correct, total: r.total })),
      kindTag(kindOf(r))),
    facts([
      [t('home.fact.at'), h('span', { class: 'num' }, r.at)],
      [t('home.fact.banks'), recordBankNames(r.banks)],
      modeName(r.mode) ? [t('home.fact.mode'), modeName(r.mode)] : null,
      [t('home.fact.wrong'), tn('common.questions', wrong), wrong ? 'ng' : undefined],
      open > 0 ? [t(practice ? 'result.q.unchecked' : 'home.fact.unanswered'), tn('common.questions', open)] : null,
      [t('home.fact.time'), h('span', { class: 'num' }, fmtTime(r.seconds))],
    ]),
    // One row of equal cells (two without AI+): details, AI summary, all records (text + chevron, a short name on phones)
    h('div', { class: 'acts home-latest-acts' },
      link({ name: 'record', id: r.id }, t('home.latest.view')),
      summary ? h('div', { class: 'home-cell' }, summary) : null,
      link({ name: 'records' }, [
        h('span', { class: 'hm-full' }, t('home.latest.all')),
        h('span', { class: 'hm-short' }, t('home.latest.allShort')),
        icon(ICON_FWD, 'ico hm-fwd'),
      ], 'btn quiet')));
  return sec;
}

export function renderStudy(): HTMLElement {
  // the start panel sets it again when it has its bar (no questions: no bar, toasts at the default height)
  liftToastAbove(null);
  const nb = notebook();
  return h('div', { class: 'page page-home' },
    pageHead(t('nav.study')),
    h('div', { class: 'home-grid' },
      // the generation progress card (GB-7) sits at the top of the main column, above the resume card
      h('div', { class: 'home-main' }, genCardHost('study'), resumeCards(), startPanel(nb)),
      // v2.6 (owner): the overview card is gone (Home and the menu already lead to the banks and the wrong-answer review)
      h('div', { class: 'home-side' }, latestCard())));
}
