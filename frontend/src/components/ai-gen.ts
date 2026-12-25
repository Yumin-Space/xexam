// AI-generated banks, the UI (v1.1, GB-1 .. GB-8): the Home button, the Bank management row action, the name / confirm
// dialogs and the progress cards (also of file imports, IM-6, drawn by components/ai-import.ts). The decisions are the pure
// functions of domain/ai-gen.ts; the state (status, upload, polling) is state/ai-gen.ts. Nothing here is drawn on #/quiz.
import '../styles/ai-gen.css';
import { aiControlView, type ControlContext, type ControlView } from '../domain/ai-features.ts';
import {
  cardJobs, cardShape, checkName, doneKey, genCount, genView, NAME_MAX_HOME, placeholderOf, runningLine, stampText, waitingNow, type GenMode,
  type GenViewState,
} from '../domain/ai-gen.ts';
import { commonCategory } from '../domain/categories.ts';
import { masterStreakOf, inNotebook } from '../domain/grading.ts';
import { errorText, jobReasonText } from '../i18n/errors.ts';
import { localeTag, t, tn, uiLang, type MsgKey } from '../i18n/index.ts';
import { navigate, refreshLibrary, render } from '../state/actions.ts';
import { aiGenStatus, aiStatus } from '../state/ai.ts';
import { cancelJob, currentUpload, dismissJob, jobItems, scrollToCard, startGeneration, subscribeGen, type UploadView } from '../state/ai-gen.ts';
import { canManageBanks, S, selectBank, sheetKey } from '../state/store.ts';
import type { GenItem, GenJob, GenStatus } from '../types/api.ts';
import { ask, formDialog } from '../utils/dialog.ts';
import { h, keepFocus } from '../utils/dom.ts';
import { PHONE_MQ, matches } from '../utils/media.ts';
import { toast } from '../utils/toast.ts';
import { fileCard } from './ai-import.ts';
import { categoryPicker, pickerAllowed, type CategoryPicker } from './category-picker.ts';
import { tokenFigures } from '../domain/usage-bars.ts';
import { iconButton, shortLabel, withReason } from './icon-button.ts';
import { tipEl } from './tooltip.ts';
import { miniIcon } from './mini-icons.ts';

const msg = (k: string): MsgKey => k as MsgKey;

// ---------------------------------------------------------------- the decision of every AI bank control

/** The context every control decision (M-7) is made in */
export function controlContext(): ControlContext {
  const u = S.user;
  return { role: u?.role ?? 'user', service: u != null && u.aiAllowed, canManageBanks: canManageBanks(), status: aiStatus() };
}

/** The M-7 view of one feature for the signed-in user; the bank controls need the bank-management permission */
export const viewOf = (feature: 'generate' | 'import'): ControlView => aiControlView(feature, true, controlContext());

/** The reason text of a greyed state: the catalog text with its parameters, then the "AI banks are skipped" sentence */
export function reasonText(v: Extract<GenViewState, { usable: false }>): string {
  const base = t(msg(v.key), v.params);
  return v.skippedNote ? base + (uiLang() === 'en' ? ' ' : '') + t('aigen.why.aiSkipped') : base;
}

// ---------------------------------------------------------------- counts

/** Questions of the checked sheets of NON-AI banks (Home) */
function scopeQuestions(scope: ReadonlyArray<{ bank: number; sheet: string }>): { have: number; haveWrong: number; checked: number; onlyAi: boolean; skippedAi: boolean; hasAi: boolean } {
  const aiBanks = new Set(S.banks.filter((b) => b.ai).map((b) => b.id));
  const keys = new Set<string>();
  let aiSheets = 0;
  for (const s of scope) {
    if (aiBanks.has(s.bank)) aiSheets += 1;
    else keys.add(sheetKey(s.bank, s.sheet));
  }
  const ms = masterStreakOf(S.progress);
  let have = 0;
  let haveWrong = 0;
  for (const q of S.bank?.questions ?? []) {
    if (q.kind === 'hotspot' || !keys.has(sheetKey(q.bank, q.sheet))) continue;
    have += 1;
    if (inNotebook(S.progress?.questions?.[q.id], ms)) haveWrong += 1;
  }
  return { have, haveWrong, checked: keys.size, onlyAi: keys.size === 0 && aiSheets > 0, skippedAi: aiSheets > 0 && keys.size > 0, hasAi: aiSheets > 0 };
}

/** The AI sheets of the checked ones are never sent (the server skips them too) */
export const nonAiScope = (scope: ReadonlyArray<{ bank: number; sheet: string }>): Array<{ bank: number; sheet: string }> => {
  const aiBanks = new Set(S.banks.filter((b) => b.ai).map((b) => b.id));
  return scope.filter((s) => !aiBanks.has(s.bank)).map((s) => ({ bank: s.bank, sheet: s.sheet }));
};

// ---------------------------------------------------------------- the quota line and the dialogs

export function quotaLine(gen: GenStatus, key: 'aigen.dlg.quota' | 'aigen.imp.dlg.quota' = 'aigen.dlg.quota'): string {
  if (gen.unlimited) return t('aigen.dlg.unlimited');
  return t(key, { limit: gen.perDay ?? 0, left: gen.left ?? 0 });
}

/** Home: the name dialog, then start (GB-3) */
export async function startScopeGeneration(mode: 'scope' | 'wrong', scope: ReadonlyArray<{ bank: number; sheet: string }>): Promise<void> {
  const gen = aiGenStatus();
  if (!gen) return;
  const sc = scopeQuestions(scope);
  const have = mode === 'wrong' ? sc.haveWrong : sc.have;
  const input = h('input', {
    type: 'text', id: 'gen-name', class: 'gen-name', maxlength: String(NAME_MAX_HOME), autocomplete: 'off', spellcheck: false,
    value: t(mode === 'wrong' ? 'aigen.name.wrong' : 'aigen.name.scope', { time: stampText(new Date()) }), 'aria-describedby': 'gen-name-hint',
  });
  const hint = h('p', { class: 'dim gen-hint', id: 'gen-name-hint' }, t('aigen.dlg.nameHint', { max: NAME_MAX_HOME }));
  // Administrators only: the new bank goes into a category (pre-set to the one the source banks share)
  let picker: CategoryPicker | null = null;
  if (pickerAllowed()) {
    const ids = [...new Set(nonAiScope(scope).map((s) => s.bank))];
    const c = commonCategory(ids, S.banks, S.categories);
    const catName = c.id != null ? S.categories.find((x) => x.id === c.id)?.name : undefined;
    const catHint = catName != null ? t('aigen.dlg.catSame', { name: catName }) : c.mixed ? t('aigen.dlg.catMixed', { none: t('banks.cat.none') }) : undefined;
    picker = categoryPicker({ id: 'gen-cat', initial: c.id, ...(catHint ? { hint: catHint } : {}) });
  }
  const content = h('div', { class: 'gen-form' },
    h('label', { for: 'gen-name', class: 'gen-label' }, t('aigen.dlg.name')), input, hint,
    ...(picker ? [picker.el] : []),
    h('p', { class: 'gen-quota' }, quotaLine(gen)));
  await formDialog({
    title: t(mode === 'wrong' ? 'aigen.dlg.wrongTitle' : 'aigen.dlg.scopeTitle'),
    body: t(mode === 'wrong' ? 'aigen.dlg.wrongBody' : 'aigen.dlg.scopeBody', { n: genCount(gen, mode), have }),
    content, ok: t('aigen.dlg.start'), busy: t('aigen.dlg.start'), cancel: t('aigen.dlg.cancel'), focus: input,
    submit: async () => {
      const c = checkName(input.value);
      if (!c.ok) return t(c.error === 'empty' ? 'aigen.dlg.nameEmpty' : c.error === 'long' ? 'aigen.dlg.nameLong' : 'aigen.dlg.nameBad', { max: NAME_MAX_HOME });
      const sheets = nonAiScope(scope);
      if (sheets.length === 0) return t('aigen.why.noScope');
      const cat = picker?.value() ?? null;
      return startGeneration({ source: mode, sheets, name: c.name, ...(cat != null ? { categoryId: cat } : {}) });
    },
  });
}

// ---------------------------------------------------------------- the buttons

/** One AI control in its three looks: usable, greyed with / without the 无法使用 tag (SH-17) */
function control(o: {
  state: GenViewState; icon: 'aiGen' | 'aiImport'; label: string; short?: [MsgKey, MsgKey]; aria?: string; tip?: string; cls: string;
  onClick: () => void; showLabel: boolean;
}): HTMLElement | null {
  const s = o.state;
  if (!s.show) return null;
  const btn = iconButton({ icon: o.icon, label: o.aria ?? o.label, tone: 'ai', showLabel: o.showLabel, ...(s.usable ? { onClick: o.onClick } : {}) });
  btn.classList.add(...o.cls.split(' ').filter(Boolean));
  if (o.showLabel && o.short) {
    btn.querySelector('.ibtn-lbl')?.replaceChildren(...shortLabel(o.short[0], o.short[1]));
    if (o.aria) btn.setAttribute('aria-label', o.aria);
  }
  if (s.usable) {
    if (o.tip) btn.title = o.tip;
    return btn;
  }
  if (s.tag) btn.append(h('span', { class: 'gen-na', 'aria-hidden': 'true' }, t('aiplus.na')));
  return withReason(btn, reasonText(s), { tapTip: true });
}

/** Draws only when what it shows changed: the job state is polled every 2 s, and a control drawn anew loses its open tip and the tap in progress */
export function onlyOnChange(): (shown: unknown, draw: () => void) => void {
  let last: string | null = null;
  return (shown, draw) => {
    const now = JSON.stringify(shown);
    if (now === last) return;
    last = now;
    draw();
  };
}

/**
 * Home's header button (C-F1): `mode` follows the 全部 / 错题本 switch, `scope` = the checked sheets. Null when the control is
 * hidden (no AI+ or no bank management, M-7). It redraws itself when the job state changes.
 */
export function homeGenButton(mode: 'all' | 'wrong', scope: Array<{ bank: number; sheet: string }>): HTMLElement | null {
  const host = h('span', { class: 'gen-host' });
  const changed = onlyOnChange();
  const draw = (): void => {
    const gen = aiGenStatus();
    const sc = scopeQuestions(scope);
    const m: GenMode = mode === 'wrong' ? 'wrong' : 'scope';
    const st = genView(viewOf('generate'), gen, {
      mode: m, checkedSheets: sc.checked, onlyAi: sc.onlyAi, skippedAi: sc.skippedAi, hasAi: sc.hasAi, have: mode === 'wrong' ? sc.haveWrong : sc.have,
    });
    const n = gen ? genCount(gen, mode === 'wrong' ? 'wrong' : 'bank') : 0;
    changed([st, n], () => {
      const el = control({
        state: st, icon: 'aiGen', label: t(mode === 'wrong' ? 'aigen.home.wrong' : 'aigen.home.scope'),
        short: mode === 'wrong' ? ['aigen.home.wrong', 'aigen.home.wrongShort'] : ['aigen.home.scope', 'aigen.home.scopeShort'],
        tip: t(mode === 'wrong' ? 'aigen.home.wrongTip' : 'aigen.home.scopeTip', { n }), cls: 'gen-btn gen-home',
        onClick: () => void startScopeGeneration(m === 'wrong' ? 'wrong' : 'scope', scope), showLabel: true,
      });
      host.replaceChildren(...(el ? [el] : []));
      host.hidden = el == null;
    });
  };
  draw();
  subscribeGen(host, draw);
  return host.hidden ? null : host;
}

/**
 * Generation over the checked sheets of Bank management (BL-3): same decision as Home's (scope mode). `sheets` are the
 * checked sheets (AI banks cannot be checked there). Returns the button, or null while hidden.
 */
export function selectedGenButton(sheets: Array<{ bank: number; sheet: string }>): HTMLElement | null {
  const host = h('span', { class: 'gen-host' });
  const changed = onlyOnChange();
  const draw = (): void => {
    const sc = scopeQuestions(sheets);
    const st = genView(viewOf('generate'), aiGenStatus(), { mode: 'scope', checkedSheets: sc.checked, onlyAi: sc.onlyAi, skippedAi: sc.skippedAi, hasAi: sc.hasAi, have: sc.have });
    changed(st, () => {
      const el = control({
        state: st, icon: 'aiGen', label: t('aigen.sel.action'), cls: 'gen-btn gen-sel', showLabel: true,
        onClick: () => void startScopeGeneration('scope', sheets),
      });
      host.replaceChildren(...(el ? [el] : []));
      host.hidden = el == null;
    });
  };
  draw();
  subscribeGen(host, draw);
  return host.hidden ? null : host;
}

// ---------------------------------------------------------------- the progress cards (GB-7)

/**
 * A drawn card. `update` puts a newer state of the same shape (domain/ai-gen.ts cardShape) into it without replacing an element
 * the person may be using: only texts, the bar, the figures and new rows change.
 */
export interface DrawnCard {
  el: HTMLElement;
  update: (job: GenJob | null, upload: UploadView | null) => void;
}

/** Changes a text only when it differs (a live region would be read again otherwise) */
export function setText(el: Element, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** The progress bar; `pct` null = running without a known share */
export function progressBar(pct: number | null, label: string): { el: HTMLElement; set: (pct: number | null) => void } {
  const fill = h('div', { class: 'gen-fill' });
  const el = h('div', { class: 'gen-bar', role: 'progressbar', 'aria-label': label, 'aria-valuemin': '0', 'aria-valuemax': '100' }, fill);
  const set = (p: number | null): void => {
    el.classList.toggle('ind', p == null);
    fill.style.width = p == null ? '' : `${p}%`;
    if (p == null) el.removeAttribute('aria-valuenow');
    else el.setAttribute('aria-valuenow', String(p));
  };
  set(pct);
  return { el, set };
}

/** The job as the status has it now (a card keeps its buttons while the numbers move on) */
export function liveJob(job: GenJob): GenJob {
  const now = aiGenStatus()?.job;
  return now?.id === job.id ? now : job;
}

async function askCancel(job: GenJob, btn: HTMLButtonElement): Promise<void> {
  const free = liveJob(job).calls === 0;
  const ok = await ask({
    title: t('aigen.card.cancelAsk'), body: t(free ? 'aigen.card.cancelBodyFree' : 'aigen.card.cancelBody'),
    ok: t('aigen.card.cancelOk'), cancel: t('aigen.card.cancelKeep'), danger: true,
  });
  if (!ok) return;
  await whileSending(btn, () => cancelJob(job));
}

/**
 * A-OWNER-67: the job's live figures (calls, input and output tokens, exact, with separators). A plain note, no live region
 * (the progress line above stays the only polite one); kept on the end states. Empty while the job has made no call.
 */
export function usageView(job: GenJob): { el: HTMLElement; update: (job: GenJob) => void } {
  const slot = h('div');
  const id = `gen-usage-tip-${job.id}`;
  const cell = (cls: string, ...kids: Array<string | HTMLElement>): HTMLElement => h('span', { class: cls }, ...kids);
  const p: HTMLElement = h('div', { class: 'dim gen-note gen-usage', tabindex: '0', 'aria-describedby': id });
  const tip = tipEl(id, '');
  // Never break a row: when the three columns do not fit, the call count takes its own line (no comma) and the label rows sit
  // under each other; if even that is too wide the type shrinks a little
  const fit = (): void => {
    if (!p.isConnected || p.clientWidth === 0) return;
    p.classList.remove('gu-narrow', 'gu-tiny', 'gu-stack');
    if (p.scrollWidth <= p.clientWidth) return;
    p.classList.add('gu-narrow');
    if (p.scrollWidth > p.clientWidth) p.classList.add('gu-tiny');
    // last step, any font: each label on its own line above its figure
    if (p.scrollWidth > p.clientWidth) p.classList.add('gu-stack');
  };
  const update = (j: GenJob): void => {
    const u = j.usage;
    if (!u || u.calls <= 0 || j.state === 'queued') return;
    const f = (n: number): string => n.toLocaleString(localeTag());
    // A-OWNER-84: one grid, three max-content columns: "本轮调用 N 次，" | label | numbers; row 2 (cache) only when write or read > 0.
    // The exact numbers stay in the tip (tap / hover / focus).
    const { io, cache } = tokenFigures(u);
    const exactCache = cache ? t('ai.set.usage.sumCached', { w: f(u.tokensCacheWrite ?? 0), r: f(u.tokensCached ?? 0) }) : '';
    const exact = tn('aigen.card.usage', u.calls, { calls: f(u.calls), tin: f(u.tokensIn), tout: f(u.tokensOut) }) + exactCache;
    if (tip.textContent === exact) return;
    tip.textContent = exact;
    const rows: HTMLElement[] = [
      cell('gu-n', tn('aigen.card.calls', u.calls, { calls: f(u.calls) }), cell('gu-c', t('aigen.card.callsSep'))),
      cell('gu-l', t('aigen.card.ioLabel')), cell('gu-v', t('aigen.card.tokens', { n: io })),
    ];
    if (cache) rows.push(cell('gu-n gu-e', ''), cell('gu-l', t('aigen.card.cacheLabel')), cell('gu-v', t('aigen.card.tokens', { n: cache })));
    p.replaceChildren(...rows);
    if (!slot.firstChild) slot.append(h('span', { class: 'has-tip tip-tap gen-usage-wrap' }, p, tip));
    fit();
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fit).observe(p);
  update(job);
  return { el: slot, update };
}

/**
 * A-OWNER-68: the cancel button of a running AI bank job: a red outline, a cancel mark (x in a circle) before the label. The
 * handler gets the button so it can grey it while the cancel is sent. `id` keeps the focus when the card is drawn anew.
 */
export function cancelButton(label: string, onClick: (btn: HTMLButtonElement) => void, id?: string): HTMLButtonElement {
  const btn: HTMLButtonElement = h('button', { type: 'button', class: 'btn gen-cancel', id: id ?? null, onclick: () => onClick(btn) }, miniIcon('xCircle', 'gen-cancel-ic'), label);
  return btn;
}

/** Runs a cancel request with its button greyed meanwhile (back to normal if it failed) */
export async function whileSending(btn: HTMLButtonElement, run: () => Promise<string | null | undefined | void>): Promise<void> {
  btn.disabled = true;
  btn.setAttribute('aria-busy', 'true');
  const problem = await run();
  btn.disabled = false;
  btn.removeAttribute('aria-busy');
  if (problem) toast(problem, 4000);
}

// ---------------------------------------------------------------- the questions written so far (v1.3, COST 3.5)

/** The list's own state when a page render draws the card anew: open / closed, expanded rows, scroll, rows already drawn */
const listUi = { open: null as boolean | null, expanded: new Set<number>(), scroll: 0, drawn: new Set<number>(), jobId: -1 };

/**
 * The collapsible list of the questions the job has written so far: collapsed on phones, open on wide screens until the
 * reader chooses. Each row = number, type chip, stem (2 lines); a tap expands options and explanation, and only then the
 * correct option(s) show in green. New rows are added in place and fade in. Nothing for an empty list.
 */
function itemsView(job: GenJob): { el: HTMLElement; update: () => void } {
  if (listUi.jobId !== job.id) {
    Object.assign(listUi, { open: null, scroll: 0, jobId: job.id });
    listUi.expanded.clear();
    listUi.drawn.clear();
  }
  const slot = h('div');
  const sum = h('summary', { class: 'gen-list-sum' });
  const rows = h('div', { class: 'gen-items', role: 'list' });
  const det = h('details', { class: 'gen-list' }, sum, rows, h('p', { class: 'dim gen-note' }, t('aigen.items.note')));
  det.open = listUi.open ?? !matches(PHONE_MQ);
  det.addEventListener('toggle', () => { listUi.open = det.open; });
  rows.addEventListener('scroll', () => { listUi.scroll = rows.scrollTop; }, { passive: true });
  /** The rows on screen and the question each was drawn from */
  const drawn = new Map<number, { it: string; el: HTMLElement }>();
  const update = (): void => {
    const items = jobItems(job.id);
    const nos = new Set(items.map((it) => it.no));
    for (const [no, r] of drawn) {
      if (nos.has(no)) continue;
      r.el.remove();
      drawn.delete(no);
    }
    items.forEach((it, i) => {
      const text = JSON.stringify(it);
      let r = drawn.get(it.no);
      if (r?.it !== text) {
        const el = itemRow(it, !listUi.drawn.has(it.no));
        r?.el.replaceWith(el);
        r = { it: text, el };
        drawn.set(it.no, r);
        listUi.drawn.add(it.no);
      }
      if (rows.children[i] !== r.el) rows.insertBefore(r.el, rows.children[i] ?? null);
    });
    setText(sum, t('aigen.items.title', { n: items.length }));
    if (items.length === 0) det.remove();
    else if (!det.parentNode) {
      slot.append(det);
      queueMicrotask(() => { rows.scrollTop = listUi.scroll; });
    }
  };
  update();
  return { el: slot, update };
}

function itemRow(it: GenItem, fresh: boolean): HTMLElement {
  const open = listUi.expanded.has(it.no);
  const detail = h('div', { class: 'gen-item-body' },
    h('ul', { class: 'gen-opts' }, ...it.options.map((o, i) =>
      h('li', { class: o.correct ? 'gen-opt right' : 'gen-opt' }, h('b', null, `${String.fromCharCode(65 + i)}. `), o.text))),
    it.explanation ? h('p', { class: 'dim gen-expl' }, it.explanation) : null);
  const row = h('div', { class: `gen-item${fresh ? ' fresh' : ''}`, role: 'listitem' },
    h('button', {
      type: 'button', class: 'gen-item-head', 'aria-expanded': String(open),
      onclick: () => {
        const now = row.querySelector('.gen-item-head')!.getAttribute('aria-expanded') !== 'true';
        if (now) listUi.expanded.add(it.no); else listUi.expanded.delete(it.no);
        row.querySelector('.gen-item-head')!.setAttribute('aria-expanded', String(now));
        detail.hidden = !now;
      },
    },
    h('span', { class: 'gen-item-no num' }, String(it.no)),
    h('span', { class: 'gen-item-kind' }, t(it.kind === 'multi' || it.kind === 'multiple' ? 'banks.guide.exMulti' : 'banks.guide.exSingle')),
    h('span', { class: 'gen-item-stem' }, it.stem)),
    detail);
  detail.hidden = !open;
  return row;
}

/** The card of a generation job (running, done, failed) */
function genCard(job: GenJob): DrawnCard {
  const active = job.state === 'queued' || job.state === 'running';
  const card = h('section', { class: 'panel gen-card', 'data-gen-card': String(job.id), tabindex: '-1', 'aria-label': t('aigen.card.title', { name: job.name }) });
  const usage = usageView(job);
  if (active) {
    const lineOf = (j: GenJob): string => t(runningLine(j).key, { made: j.made, goal: j.goal });
    const pctOf = (j: GenJob): number => (j.state === 'queued' ? 0 : runningLine(j).pct);
    const barView = progressBar(pctOf(job), t('aigen.card.progressLabel'));
    const line = h('p', { class: 'gen-line', 'aria-live': 'polite' }, lineOf(job));
    const items = itemsView(job);
    const cancelId = `gen-cancel-${job.id}`;
    card.append(
      h('h3', { class: 'gen-title' }, t('aigen.card.title', { name: job.name })),
      barView.el,
      line,
      ...(waitingNow(job) ? [h('p', { class: 'gen-line gen-wait dim', 'aria-live': 'polite' }, t('aigen.card.waiting'))] : []),
      h('p', { class: 'dim gen-note' }, t('aigen.card.leave')),
      items.el,
      usage.el,
      job.phase === 'saving'
        ? withReason(cancelButton(t('aigen.card.cancel'), () => undefined, cancelId), t('aigen.err.tooLate'))
        : cancelButton(t('aigen.card.cancel'), (btn) => void askCancel(job, btn), cancelId));
    return {
      el: card,
      update: (j) => {
        if (!j) return;
        barView.set(pctOf(j));
        setText(line, lineOf(j));
        items.update();
        usage.update(j);
      },
    };
  }
  // A-OWNER-33: the close button first, floated into the card's top-right corner, so the text wraps beside it
  card.append(dismissButton(job));
  if (job.state === 'done') {
    card.append(
      h('p', { class: 'gen-line gen-done' }, miniIcon('check', 'gen-ic'), // v2.4: a bank with fewer questions than asked (questions that kept failing the checks were left out) says so
      t(doneKey(job), { name: job.name, made: job.made, goal: job.goal, n: job.goal - job.made })),
      ...(job.stop ? [h('p', { class: 'dim gen-note' }, t('aigen.card.stopped', { reason: stopReason(job) }))] : []),
      usage.el,
      h('div', { class: 'acts gen-acts' }, practiceButton(job)));
  } else {
    card.append(
      h('p', { class: 'gen-line gen-failed', role: 'status' }, miniIcon('xCircle', 'gen-ic'), t('aigen.card.failed', { reason: jobReasonText(job) })),
      h('p', { class: 'dim gen-note' }, t('aigen.card.notCounted')),
      usage.el);
  }
  return { el: card, update: () => {} };
}

/** v3.8: why a job that was saved ended early (`job.stop`) */
export const stopReason = (job: GenJob): string => jobReasonText({ error: job.stop ?? null, errorArg: null });

/**
 * v1.3: the placeholder row of the bank a running generation will create (Home and Bank management): name, AI+ badge and
 * 「生成中 made / goal」. It is drawn from the job (no bank exists yet): no checkbox, no menu, never selectable for practice or
 * exam. A tap opens the list of written questions in the progress card. Gone when the job ends (the real bank replaces it)
 * and on the quiz route. `where` only tells the two pages apart for styling.
 */
export function placeholderRow(where: 'study' | 'banks'): HTMLElement {
  const host = h('div', { class: `gen-ph-host gen-ph-${where}` });
  let row: { id: number; btn: HTMLElement; state: HTMLElement } | null = null;
  const draw = (): void => {
    const ph = placeholderOf(aiGenStatus(), S.route.name);
    host.hidden = !ph;
    if (!ph) {
      host.replaceChildren();
      row = null;
      return;
    }
    const state = t('aigen.placeholder', { made: ph.made, goal: ph.goal });
    if (row?.id === ph.id) {
      // the same job: only its count moves on
      if (row.state.textContent !== state) {
        row.state.textContent = state;
        row.btn.setAttribute('aria-label', `${ph.name} · ${state}`);
      }
      return;
    }
    const stateEl = h('span', { class: 'gen-ph-state num', 'aria-live': 'polite' }, state);
    const btn = h('button', {
      type: 'button', class: 'gen-ph', 'data-gen-placeholder': String(ph.id), 'aria-label': `${ph.name} · ${state}`, title: ph.name,
      onclick: () => {
        const det = document.querySelector<HTMLDetailsElement>('[data-gen-card] details.gen-list');
        if (det) det.open = true;
        scrollToCard();
      },
    },
    h('span', { class: 'gen-ph-name' }, ph.name),
    h('span', { class: 'ai-badge ai-set', 'aria-hidden': 'true' }, 'AI+'),
    stateEl);
    row = { id: ph.id, btn, state: stateEl };
    host.replaceChildren(btn);
  };
  draw();
  subscribeGen(host, draw);
  return host;
}

/** The close "x" of a finished job's card (A-OWNER-33): a rounded-square outline button in the card's top-right corner */
export function dismissButton(job: GenJob): HTMLButtonElement {
  return h('button', { type: 'button', class: 'gen-x', 'aria-label': t('aigen.card.dismiss'), title: t('aigen.card.dismiss'), onclick: () => void dismissJob(job) }, miniIcon('x'));
}

/** Exam & practice with only this bank ticked and the start panel in view; false (and no page change) when the bank is not in the list */
export function openBankSetup(bankId: number): boolean {
  if (!selectBank(bankId)) return false;
  openSetup();
  return true;
}

function openSetup(): void {
  navigate({ name: 'study' });
  setTimeout(() => document.getElementById('home-setup-h')?.scrollIntoView({ block: 'start' }), 80);
}

let opening = false;

/**
 * 去练习: Exam & practice with the new bank ticked, then the card is dismissed. The card can be there before the bank list was
 * read again (or that read failed): then the list is read first, and the card stays when the bank cannot be opened.
 */
async function practiceBank(job: GenJob, btn: HTMLButtonElement): Promise<void> {
  if (opening) return;
  const id = job.bankId;
  if (id != null && !S.banks.some((b) => b.id === id)) {
    const from = S.route.name;
    opening = true;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    try {
      await refreshLibrary();
    } catch (e) {
      if (S.route.name === from) toast(errorText(e), 4000);
      return;
    } finally {
      opening = false;
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }
    if (S.route.name !== from) return;
    if (!S.banks.some((b) => b.id === id)) {
      toast(t('aigen.card.bankGone'), 4000);
      render();
      return;
    }
  }
  if (id == null) openSetup();
  else openBankSetup(id);
  void dismissJob(job);
}

export function practiceButton(job: GenJob): HTMLButtonElement {
  const btn: HTMLButtonElement = h('button', { type: 'button', class: 'btn primary', onclick: () => void practiceBank(job, btn) }, t('aigen.card.practice'));
  return btn;
}

/**
 * The card host (C-F1): the client-only upload card first, then the active job and the unseen finished ones (at most 3).
 * It draws itself from state/ai-gen.ts. Never on the quiz page (no page puts it there). A card whose shape did not change is
 * kept and updated in place (the job is polled every 2 s, an upload reports every percent).
 */
export function genCardHost(where: 'study' | 'banks'): HTMLElement {
  const host = h('div', { class: 'gen-cards', 'data-gen-host': where });
  let drawn: Array<{ shape: string; card: DrawnCard }> = [];
  const draw = (): void => {
    const up = currentUpload();
    const want: Array<{ shape: string; job: GenJob | null; up: UploadView | null }> = S.route.name === 'quiz' ? [] : [
      ...(up ? [{ shape: `upload ${up.name}`, job: null, up }] : []),
      ...cardJobs(aiGenStatus()).map((job) => ({ shape: cardShape(job), job, up: null })),
    ];
    const next = want.map((w) => {
      const old = drawn.find((d) => d.shape === w.shape);
      if (!old) return { shape: w.shape, card: w.job && w.job.source !== 'file' ? genCard(w.job) : fileCard(w.job, w.up) };
      old.card.update(w.job, w.up);
      return old;
    });
    if (next.length !== drawn.length || next.some((d, i) => d !== drawn[i])) {
      keepFocus(() => {
        for (const d of drawn) if (!next.includes(d)) d.card.el.remove();
        // a card that stays is not moved, so its list keeps its place
        next.forEach((d, i) => {
          if (host.children[i] !== d.card.el) host.insertBefore(d.card.el, host.children[i] ?? null);
        });
      });
    }
    drawn = next;
    host.hidden = next.length === 0;
  };
  draw();
  subscribeGen(host, draw);
  return host;
}
