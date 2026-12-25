// AI file import, the UI (v1.1, section 5A, IM-2 .. IM-8): the card in Bank management, the notice dialog before
// the upload, the card of a file job and the confirm dialog. The decisions are the pure functions of domain/ai-import.ts;
// the state (upload, status, polling) is state/ai-gen.ts. Nothing here is drawn on #/quiz.
import '../styles/ai-import.css';
import {
  awaitsConfirm, acceptFile, ACCEPT, cardLines, confirmText, fmtSize, importNotes, importView, STOP_KEY, type CardAction, type CardLine, type CardModel, type CountLabels,
  type ImportViewState,
} from '../domain/ai-import.ts';
import { jobReasonText } from '../i18n/errors.ts';
import { localeTag, t, tn, type MsgKey } from '../i18n/index.ts';
import { aiGenStatus } from '../state/ai.ts';
import { categoryPicker, pickerAllowed } from './category-picker.ts';
import { cancelJob, confirmJob, currentUpload, onConfirmDue, scrollToCard, startUpload, subscribeGen, type UploadView } from '../state/ai-gen.ts';
import { onRouteChange } from '../state/actions.ts';
import { onClearUserData, S } from '../state/store.ts';
import type { GenJob, GenStatus } from '../types/api.ts';
import { NAME_MAX_BANK } from '../domain/ai-gen.ts';
import { ask, askChoice, dialogTitleId, formDialog } from '../utils/dialog.ts';
import { h } from '../utils/dom.ts';
import { toast } from '../utils/toast.ts';
import {
  cancelButton, dismissButton, liveJob, onlyOnChange, practiceButton, progressBar, quotaLine, reasonText, setText, stopReason, usageView, viewOf, whileSending, type DrawnCard,
} from './ai-gen.ts';
import { iconButton, withReason } from './icon-button.ts';
import { miniIcon } from './mini-icons.ts';

const msg = (k: string): MsgKey => k as MsgKey;

const clockOf = (unix: number): string => {
  const d = new Date(unix * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

// ---------------------------------------------------------------- the card (IM-6)

/** Lines with a one-form in English */
const COUNTED = new Set(['aigen.imp.card.done', 'aigen.imp.card.confirmQ', 'aigen.imp.note.tooLong', 'aigen.imp.note.aiAnswers', 'aigen.imp.note.pages']);

function lineText(job: GenJob | null, l: { key: string; params: Record<string, string | number> }): string {
  const params: Record<string, string | number> = { ...l.params };
  if (l.key === 'aigen.imp.card.failed' && job) params['reason'] = jobReasonText(job);
  if (typeof params['list'] === 'string') params['list'] = params['list'].split(/, ?/).join(t('common.listSep'));
  if (l.key === STOP_KEY && job) params['reason'] = stopReason(job);
  if (COUNTED.has(l.key)) return tn(msg(l.key), Number(params['made'] ?? params['n'] ?? 0), params);
  return t(msg(l.key), params);
}

/** The action buttons of a card, by the model's list */
function actionButtons(m: CardModel, job: GenJob | null, upload: UploadView | null): HTMLElement[] {
  return m.actions.flatMap((a: CardAction): HTMLElement[] => {
    switch (a) {
      case 'cancelUpload':
        return [cancelButton(t('aigen.imp.card.cancelUpload'), () => upload?.abort(), 'gen-cancel-upload')];
      case 'cancel':
        return job ? [cancelButton(t('aigen.imp.card.cancel'), (btn) => {
          // the card is kept while the numbers move on: what a cancel means now
          const now = cardLines(liveJob(job), null) ?? m;
          void askCancelImport(job, now.cancelBodyKey ?? 'aigen.card.cancelBody', btn, now.cancelKeep);
        }, `gen-cancel-${job.id}`)] : [];
      case 'cancelDisabled':
        return [withReason(cancelButton(t('aigen.imp.card.cancel'), () => undefined, job ? `gen-cancel-${job.id}` : undefined), t('aigen.err.tooLate'))];
      case 'import':
        return job ? [h('button', { type: 'button', class: 'btn primary ai gen-import', onclick: () => openConfirm(job) }, t('aigen.imp.card.import'))] : [];
      case 'decline':
        return job ? [h('button', { type: 'button', class: 'btn quiet danger-text gen-decline', onclick: () => void askDecline(job) }, t('aigen.imp.card.decline'))] : [];
      case 'practice':
        return job ? [practiceButton(job)] : [];
      case 'dismiss':
        // drawn in the card's top-right corner by fileCard (A-OWNER-33), not in the action row
        return [];
    }
  });
}

async function askCancelImport(job: GenJob, bodyKey: string, btn: HTMLButtonElement, finished?: number): Promise<void> {
  if (finished) {
    // A-OWNER-66: finished questions exist, so the answer is "save them" or "discard all"
    const r = await askChoice({
      title: t('aigen.imp.card.cancelAsk'), body: tn(msg('aigen.imp.card.keepBody'), finished),
      keep: t(msg('aigen.imp.card.keepOk'), { n: finished }), discard: t('aigen.imp.card.keepDiscard'), back: t('aigen.card.cancelKeep'),
    });
    if (!r) return;
    await whileSending(btn, () => cancelJob(job, false, r === 'keep'));
    return;
  }
  const ok = await ask({
    title: t('aigen.imp.card.cancelAsk'), body: t(msg(bodyKey)), ok: t('aigen.imp.card.cancelOk'), cancel: t('aigen.card.cancelKeep'), danger: true,
  });
  if (!ok) return;
  await whileSending(btn, () => cancelJob(job));
}

async function askDecline(job: GenJob): Promise<void> {
  const ok = await ask({
    title: t('aigen.imp.card.declineAsk'), body: t('aigen.imp.card.declineBody'), ok: t('aigen.imp.card.decline'), cancel: t('aigen.card.cancelKeep'), danger: true,
  });
  if (!ok) return;
  const problem = await cancelJob(job, true);
  if (problem) toast(problem, 4000);
}

/** A-OWNER-72 / 73: the file's question count and, when over the limit, the limit: two labels, both red with white text when over */
function countsEl(c: CountLabels | undefined): HTMLElement[] {
  if (!c) return [];
  const over = c.limit != null;
  return [h('p', { class: 'gen-counts' },
    h('span', { class: 'gen-cnt' + (over ? ' gen-cnt-red' : '') }, tn(c.fileKey, c.total, { n: c.total.toLocaleString(localeTag()) })),
    ...(over ? [h('span', { class: 'gen-cnt gen-cnt-red' }, t('aigen.imp.cnt.limit', { n: c.limit as number }))] : []))];
}

/** The card of a file job, or of the client-only upload (`job` null) */
export function fileCard(job: GenJob | null, upload: UploadView | null): DrawnCard {
  const m = cardLines(job, upload, clockOf);
  const card = h('section', { class: 'panel gen-card gen-file', 'data-gen-card': String(job?.id ?? 'upload'), tabindex: '-1' });
  if (!m) return { el: card, update: () => {} };
  card.setAttribute('aria-label', t(m.titleKey, { file: m.file }));
  const share = (x: CardModel): number | null => (x.bar.mode === 'determinate' ? x.bar.pct : null);
  const barView = m.bar.mode === 'none' ? null : progressBar(share(m), t('aigen.card.progressLabel'));
  const failed = m.kind === 'failed';
  const acts = actionButtons(m, job, upload);
  // The upload's line changes with every percent: the bar tells it, a live region would read out each one
  const live = m.kind !== 'uploading';
  const lines = m.lines.map((l, i) => h('p', { class: (l.muted ? 'dim gen-note' : 'gen-line') + (failed && i === 0 ? ' gen-failed' : ''), ...(i === 0 && live ? { 'aria-live': 'polite' } : {}) }, lineText(job, l)));
  const usage = job ? usageView(job) : null;
  card.append(
    ...(job && m.actions.includes('dismiss') ? [dismissButton(job)] : []),
    h('h3', { class: 'gen-title gen-file-title', title: m.file }, t(m.titleKey, { file: m.file })),
    ...(barView ? [barView.el] : []),
    ...countsEl(m.counts),
    ...lines,
    ...(usage ? [usage.el] : []),
    ...(acts.length ? [h('div', { class: 'acts gen-acts' + (m.kind === 'confirm' ? ' gen-confirm-acts' : '') }, ...acts)] : []));
  return {
    el: card,
    update: (j, u) => {
      const now = cardLines(j, u, clockOf);
      if (!now) return;
      barView?.set(share(now));
      now.lines.forEach((l: CardLine, i) => {
        const el = lines[i];
        if (el) setText(el, lineText(j, l));
      });
      if (j) usage?.update(j);
    },
  };
}

// ---------------------------------------------------------------- the confirm dialog (IM-7)

/**
 * The confirm dialog: the recognised result, the required bank name (A-OWNER-57: filled in advance with the suggested name,
 * the import button stays off until the trimmed name is not empty) and the two choices. Also opened by the card's button.
 */
function openConfirm(job: GenJob): void {
  const gen = aiGenStatus();
  if (!gen || !awaitsConfirm(job) || document.querySelector('dialog.gen-cfm[open]')) return;
  const m = confirmText(job, gen);
  const titleId = dialogTitleId();
  const note = m.left == null ? t('aigen.dlg.unlimited') : t('aigen.imp.cfm.note', { left: m.left });
  const nameId = `gen-cfm-name-${job.id}`;
  const needId = `${nameId}-need`;
  const name = h('input', {
    type: 'text', id: nameId, class: 'gen-cfm-name', value: job.name, maxlength: String(NAME_MAX_BANK), autocomplete: 'off', spellcheck: 'false',
    required: '', 'aria-describedby': needId, placeholder: t('aigen.imp.cfm.namePh'),
  });
  const need = h('p', { class: 'fld-hint gen-cfm-need', id: needId });
  const err = h('p', { class: 'err gen-cfm-err', role: 'alert', hidden: '' });
  const go = h('button', { type: 'button', class: 'btn primary ai', onclick: () => void submit() }, t('aigen.imp.card.import'));
  const picker = pickerAllowed()
    ? categoryPicker({ id: 'gen-cfm-cat-' + job.id, initial: null, hint: t('banks.catpick.hintNew'), onChange: () => { err.hidden = true; } })
    : null;
  let busy = false;
  /** The job no longer waits: confirmed or declined on another device, or expired. An unread status says nothing. */
  const gone = (): boolean => {
    const now = aiGenStatus();
    return now != null && (now.job?.id !== job.id || !awaitsConfirm(now.job));
  };
  const closeStale = (): void => {
    if (!d.open) return;
    d.close('stale');
    toast(t('aigen.imp.toast.stale'), 5000);
  };
  const sync = (): void => {
    const v = name.value.trim();
    const bad = v === '' ? t('aigen.imp.cfm.nameNeed') : [...v].length > NAME_MAX_BANK ? t('aigen.dlg.nameLong', { max: NAME_MAX_BANK }) : '';
    need.textContent = bad;
    name.setAttribute('aria-invalid', bad ? 'true' : 'false');
    const off = bad !== '' || busy;
    go.disabled = off;
    go.setAttribute('aria-disabled', off ? 'true' : 'false');
    picker?.setDisabled(busy);
    err.hidden = true;
  };
  async function submit(): Promise<void> {
    if (go.disabled) return;
    busy = true;
    sync();
    const problem = await confirmJob(job, name.value.trim(), picker?.value() ?? null);
    busy = false;
    if (problem == null) {
      d.close('ok');
      return;
    }
    if (gone()) {
      closeStale();
      return;
    }
    sync();
    err.textContent = problem;
    err.hidden = false;
    name.focus();
  }
  name.addEventListener('input', sync);
  const d = h('dialog', { class: 'dlg dlg-wide gen-cfm', 'aria-labelledby': titleId },
    h('form', { class: 'dlg-form', method: 'dialog', onsubmit: (e: Event) => { e.preventDefault(); void submit(); } },
      h('h3', { id: titleId, tabindex: '-1' }, t('aigen.imp.cfm.title')),
      ...countsEl(m.counts),
      h('p', null, tn(m.bodyKey, m.n, m.params)),
      ...importNotes(job).map((l) => h('p', { class: 'dim' }, lineText(job, l))),
      h('div', { class: 'fld' }, h('label', { class: 'fld-l', for: nameId }, t('aigen.imp.cfm.nameLabel')), name, need),
      ...(picker ? [picker.el] : []),
      err,
      h('p', { class: 'dim' }, note),
      h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'btn quiet danger-text', onclick: () => { d.close('decline'); } }, t('aigen.imp.card.decline')),
        go)));
  d.addEventListener('close', () => {
    const r = d.returnValue;
    d.remove();
    if (r === 'decline') void cancelJob(job, true).then((p) => { if (p) toast(p, 4000); });
  });
  sync();
  document.body.append(d);
  subscribeGen(d, () => { if (!busy && gone()) closeStale(); });
  if (typeof d.showModal === 'function') d.showModal();
  else d.setAttribute('open', '');
}

onConfirmDue(openConfirm);

// ---------------------------------------------------------------- the card in Bank management (IM-2 .. IM-4)

/** The notice before the upload (IM-4); resolves true when the user starts it */
function noticeDialog(file: File): Promise<boolean> {
  const gen = aiGenStatus();
  if (!gen) return Promise.resolve(false);
  const max = gen.import?.maxQuestions ?? 50;
  const n = gen.bank.single + gen.bank.multi;
  return formDialog({
    title: t('aigen.imp.dlg.title'),
    content: h('div', { class: 'gen-form' },
      h('p', { class: 'gen-file-line' }, t('aigen.imp.dlg.file', { name: file.name, size: fmtSize(file.size) })),
      h('p', null, t('aigen.imp.dlg.body', { max, n })),
      h('p', { class: 'gen-privacy' }, miniIcon('info', 'gen-ic'), h('span', null, t('aigen.imp.dlg.privacy'))),
      h('p', { class: 'gen-quota' }, quotaLine(gen, 'aigen.imp.dlg.quota'))),
    ok: t('aigen.imp.dlg.start'), busy: t('aigen.imp.dlg.start'), cancel: t('aigen.dlg.cancel'),
    submit: async () => null,
  });
}

/** The refusal shown on the card: kept here, because the page may be drawn again while a file is being sent */
let importErr: string | null = null;
/** Shows `importErr` in the card that is on the page now */
let showImportErr: () => void = () => {};

function setImportErr(text: string | null): void {
  importErr = text;
  showImportErr();
}

onRouteChange((from, to) => {
  if (from.name === 'banks' && to.name !== 'banks') importErr = null;
});
onClearUserData(() => { importErr = null; });

/**
 * The "AI 导入" card of Bank management (A-OWNER-35): its own card under the Excel one with the same layout (heading, the
 * accepted types / size / question limit, the AI+ orange button and "or drop it here", the notice that the file goes to the
 * AI service). null when hidden. Its refusals show in its own error box. The card redraws itself when the job state changes
 * (the "AI 导入中…" link, busy, quota).
 */
export function importCard(): HTMLElement | null {
  const host = h('section', { class: 'panel bk-import bk-drop bk-aicard', id: 'bk-aiimport', 'aria-labelledby': 'bk-aiimport-h' });
  const input = h('input', { type: 'file', accept: ACCEPT, hidden: true, id: 'bk-aifile' });
  let usable = false;
  const changed = onlyOnChange();
  const errBox = h('div', { class: 'err', role: 'alert' });
  showImportErr = () => {
    errBox.hidden = importErr == null;
    errBox.replaceChildren(...(importErr == null ? [] : [h('p', null, importErr)]));
  };
  const pick = async (file: File): Promise<void> => {
    const gen = aiGenStatus();
    const a = acceptFile(file.name, file.size, gen?.import?.maxMb ?? 20);
    if (!a.ok) {
      const key: Record<string, string> = { type: a.ext ? 'aigen.imp.err.type' : 'aigen.imp.err.typeNone', legacy: 'aigen.imp.err.legacy', image: 'aigen.imp.err.image', empty: 'aigen.imp.err.empty', tooLarge: 'aigen.imp.err.tooLarge' };
      setImportErr(t(msg(key[a.error] ?? 'aigen.imp.err.type'), { ext: a.ext ? `.${a.ext}` : '', types: t('aigen.imp.types'), mb: gen?.import?.maxMb ?? 20 }));
      return;
    }
    setImportErr(null);
    if (!(await noticeDialog(file))) return;
    const user = S.user?.id;
    const r = await startUpload(file, a.type);
    if (r == null || r === 'aborted' || S.user?.id !== user) return;
    // The person may be on another page by now
    if (S.route.name === 'banks') setImportErr(r);
    else toast(r, 9000);
  };
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    input.value = '';
    if (f) void pick(f);
  });
  // a dropped file starts the same way as a chosen one, when the button is usable
  host.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (usable) host.classList.add('over');
  });
  host.addEventListener('dragleave', (e) => {
    if (!(e.relatedTarget instanceof Node && host.contains(e.relatedTarget))) host.classList.remove('over');
  });
  host.addEventListener('drop', (e) => {
    e.preventDefault();
    host.classList.remove('over');
    const f = e.dataTransfer?.files[0];
    if (usable && f) void pick(f);
  });
  const draw = (): void => {
    const gen = aiGenStatus();
    const st = importView(viewOf('import'), gen, currentUpload() != null);
    changed([st, gen?.bank, gen?.import], () => paint(gen, st));
  };
  const paint = (gen: GenStatus | null, st: ImportViewState): void => {
    if (!st.show) {
      host.replaceChildren();
      host.hidden = true;
      return;
    }
    host.hidden = false;
    usable = st.usable;
    // read by the page-wide drag handler (pages/banks.ts)
    host.dataset['drop'] = usable ? '1' : '0';
    const n = gen ? gen.bank.single + gen.bank.multi : 20;
    const max = gen?.import?.maxQuestions ?? 50;
    const note = h('p', { class: 'bk-hint gen-impnote', id: 'bk-aiimport-note' }, t('aigen.imp.note', { types: t('aigen.imp.types'), mb: gen?.import?.maxMb ?? 20, max, n }));
    let btn: HTMLElement;
    let why: string | null = null;
    if (st.usable) {
      btn = iconButton({ icon: 'aiImport', label: t('aigen.imp.actionAria'), tone: 'ai', showLabel: true, onClick: () => input.click() });
      btn.querySelector('.ibtn-lbl')?.replaceChildren(t('aigen.imp.action'));
      btn.setAttribute('aria-label', t('aigen.imp.actionAria'));
    } else if (st.reason === 'ownImport') {
      btn = h('button', { type: 'button', class: 'btn quiet gen-impbusy', onclick: () => scrollToCard() }, miniIcon('aiImport', 'gen-ic'), t('aigen.imp.busyShort'));
    } else {
      const b = iconButton({ icon: 'aiImport', label: t('aigen.imp.actionAria'), tone: 'ai', showLabel: true });
      b.querySelector('.ibtn-lbl')?.replaceChildren(t('aigen.imp.action'));
      b.setAttribute('aria-label', t('aigen.imp.actionAria'));
      if (st.tag) b.append(h('span', { class: 'gen-na', 'aria-hidden': 'true' }, t('aiplus.na')));
      // the real button stays in the reason wrapper (same box as the Excel button, greyed); the reason is only in its tip (A-OWNER-65c)
      b.classList.add('gen-impbtn');
      why = reasonText({ show: true, usable: false, reason: 'busy', tag: st.tag, key: st.key, params: st.params, skippedNote: false });
      btn = withReason(b, why, { tapTip: true });
      btn.classList.add('gen-impwrap');
    }
    if (st.usable || st.reason === 'ownImport') btn.classList.add('gen-impbtn');
    showImportErr();
    host.replaceChildren(
      h('div', { class: 'bk-head' }, h('h2', { id: 'bk-aiimport-h' }, t('aigen.imp.group'))),
      note,
      h('div', { class: 'bk-droprow bk-aidrop', role: 'group', 'aria-label': t('banks.drop.label') },
        btn,
        st.usable ? h('span', { class: 'bk-or' }, t('banks.drop.or')) : null,
        input,
        h('span', { class: 'bk-note', id: 'bk-aidrop-note' }, t('aigen.imp.dropNote', { mb: gen?.import?.maxMb ?? 20 }))),
      h('p', { class: 'bk-hint gen-imppriv' }, miniIcon('info', 'gen-ic'), t('aigen.imp.privacy')),
      errBox);
    twinWidth();
  };
  draw();
  subscribeGen(host, draw);
  return host.hidden ? null : host;
}

/** v2.9: the Excel and AI import buttons sit in different cards but are one pair: both take the wider of the two natural
 *  widths (measured, so it holds in every font and language), capped at the row by CSS (the label then wraps). */
let twinBound = false;
function twinWidth(): void {
  const run = (): void => {
    const bs = Array.from(document.querySelectorAll<HTMLElement>('.btn.bk-choose, .gen-impbtn.ibtn'));
    if (bs.length < 2) return;
    for (const b of bs) { b.style.setProperty('--bk-btn-w', 'max-content'); }
    const w = Math.ceil(Math.max(...bs.map((b) => b.getBoundingClientRect().width)));
    for (const b of bs) b.style.setProperty('--bk-btn-w', `${w}px`);
  };
  requestAnimationFrame(run);
  if (twinBound) return;
  twinBound = true;
  window.addEventListener('resize', () => requestAnimationFrame(run));
  void document.fonts?.ready.then(() => requestAnimationFrame(run));
}
