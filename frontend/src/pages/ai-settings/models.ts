// AI settings page, steps 2 and 3. Step 2 turns AI+ on: a default model is chosen from the merged list and tested, and only a
// passing test switches AI+ on (a failing one changes nothing). Step 3 is seven model rows (default, chat, hint, analysis,
// summary, AI questions, AI import). Every row except the default carries its own feature switch (v1.9): off means off for
// everyone, administrators included, and the chosen model is kept (the pickers are disabled). A row whose model sits on a
// connection that is switched off keeps its choice and says the feature cannot be used. Choosing a model in a row tests it first (skipped when it passed in the last 10 minutes),
// then the row changes at once; running calls are not cancelled and AI+ is never switched off by a pick. When a row's model
// cannot be used the default stands in (a note says so); when the default cannot be used either the row says it is paused.
// Nothing is ever switched to another model automatically. Each row has two pickers: the connection on the left and, on the
// right, the models of that connection only. Changing the connection does not switch the row; picking a model does.
import { fetchModels, pickModel, setEffort, setEnabled as setEnabledApi, setFeatureSwitches } from '../../api/ai-admin.ts';
import { miniIcon } from '../../components/mini-icons.ts';
import { miniSwitch } from '../../components/mini-switch.ts';
import { holdTip } from '../../components/tooltip.ts';
import { effortAria, effortTip, providerIcon } from '../../components/provider-icons.ts';
import {
  connOn, defaultUnusable, emptyListNote, firstChoice, inSentence, listSummary, modelGroups, modelKind, parseRefKey, refKey, slotFeature,
  slotModel, slotNote, slotOn, slotUsing, SLOTS, validChoice, type ModelGroup,
} from '../../domain/ai-settings.ts';
import { createLatest } from '../../domain/ai-reads.ts';
import { aiCodeText, errorText } from '../../i18n/errors.ts';
import { t, tn, type MsgKey } from '../../i18n/index.ts';
import { onRouteChange, refreshAi } from '../../state/actions.ts';
import { onClearUserData } from '../../state/store.ts';
import type { AiSettings, AiSlot, ModelRef } from '../../types/api.ts';
import { h, scrollToY, type Child } from '../../utils/dom.ts';
import { matches, TOUCH_MQ } from '../../utils/media.ts';
import { toast } from '../../utils/toast.ts';
import { effortPost, effortView, rowPaused } from './effort.ts';
import { aiDown } from './status.ts';
import { A, adopt, connErrorText, connTurns, focusFree, num, redraw, restoreFocus } from './state.ts';

const KIND_LABEL: Record<NonNullable<ReturnType<typeof modelKind>>, MsgKey> = {
  rerank: 'ai.set.kind.rerank', embedding: 'ai.set.kind.embedding', guard: 'ai.set.kind.guard', image: 'ai.set.kind.image',
  audio: 'ai.set.kind.audio', parse: 'ai.set.kind.parse', vision: 'ai.set.kind.vision',
};

// ---------------------------------------------------------------- loading the merged list

/** Asked for while a listing runs (a connection was added or switched on meanwhile): listed once more afterwards */
let again: { refresh: boolean } | null = null;
const takeAgain = (): { refresh: boolean } | null => {
  const a = again;
  again = null;
  return a;
};
const listReads = createLatest();

/** Reads the models of every connection (the service caches them for 10 minutes; `refresh` lists again) */
export async function loadModels(refresh: boolean): Promise<void> {
  if (A.modelsBusy) {
    again = { refresh: refresh || again?.refresh === true };
    return;
  }
  const newest = listReads.begin();
  A.modelsBusy = true;
  A.modelsError = null;
  redraw();
  let next: { refresh: boolean } | null = { refresh };
  while (next) {
    let down = false;
    try {
      const list = await fetchModels(next.refresh);
      if (!newest()) return;
      A.models = list;
      A.modelsError = null;
    } catch (e) {
      if (!newest()) return;
      down = aiDown(e);
      if (!down) A.modelsError = t('ai.set.modelsErr', { reason: errorText(e) });
    }
    next = takeAgain();
    if (down) next = null;
    // The first answer shows while the second one is awaited
    else if (next) redraw();
  }
  A.modelsBusy = false;
  redraw();
}

const labelOf = (r: ModelRef | null, s: AiSettings): string => {
  if (!r) return '';
  const name = s.connections.find((c) => c.id === r.connectionId)?.name ?? '';
  return name ? `${name} · ${r.model}` : r.model;
};

// ---------------------------------------------------------------- the model picker (a combobox over the merged list)

type Opt = { kind: 'follow' } | { kind: 'manual' } | { kind: 'model'; ref: ModelRef };

interface PickerOptions {
  id: string;
  /** What the field shows now ('' = nothing chosen) */
  text: string;
  /** A feature row: the first option is "Follow the default model" */
  follow: boolean;
  disabled: boolean;
  placeholder: string;
  onPick: (r: ModelRef | null) => void;
  onManual?: () => void;
  /** Only this connection's models (a model row: the connection is chosen in the picker on its left) */
  connectionId?: number;
  /** The accessible name of the field and its list (a row without a <label for>) */
  label?: string;
  /** The field lost the focus (after its own blur handling) */
  onLeave?: () => void;
}

/**
 * Typing filters the merged list by model name; the list is grouped by connection (the group header shows the name and a
 * problem chip); a tick marks a model that already passed a test. Keyboard: up / down / Enter / Escape.
 */
/** The field being focused by the page itself (after a pick): its list stays closed until the user asks for it */
let quietId: string | null = null;
/** Puts the focus on a model field without opening its list (the list would cover the rows below on a phone) */
function focusQuiet(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  quietId = id;
  el.focus({ preventScroll: true });
  quietId = null;
}

/** The text typed into the open picker (a filter): a redraw in the background builds the field with it again */
let draft: { id: string; text: string } | null = null;

function modelPicker(s: AiSettings, o: PickerOptions): HTMLElement {
  let opts: Opt[] = [];
  let active = -1;
  const kept = draft?.id === o.id ? draft.text : null;
  let typed = kept != null;
  const listId = `${o.id}-list`;
  const listEl = h('ul', { id: listId, class: 'ais-combo-list', role: 'listbox', 'aria-label': o.label ?? t('ai.set.pickModel') });
  listEl.hidden = true;
  const paint = (): void => {
    const one = o.connectionId != null;
    const groups: ModelGroup[] = modelGroups(A.models, s, typed ? input.value : '').filter((g) => !one || g.connectionId === o.connectionId);
    opts = [];
    const items: HTMLElement[] = [];
    const add = (opt: Opt, el: (i: number) => HTMLElement): void => {
      opts.push(opt);
      items.push(el(opts.length - 1));
    };
    const optEl = (i: number, ...kids: Child[]): HTMLElement => h('li', {
      id: `${o.id}-o${i}`, role: 'option', class: 'ais-combo-o' + (i === active ? ' on' : ''), 'aria-selected': String(i === active),
      // mousedown, not click: it comes before the field's blur, which closes the list
      onmousedown: (e: MouseEvent) => {
        e.preventDefault();
        choose(i);
      },
    }, ...kids);
    if (o.follow) add({ kind: 'follow' }, (i) => optEl(i, h('span', { class: 'ais-combo-id' }, t('ai.set.slot.follow'))));
    for (const g of groups) {
      const conn = s.connections.find((c) => c.id === g.connectionId);
      // One connection: its name is in the picker on the left, so the header only stays to show a problem
      if (!one || g.status === 'broken') items.push(h('li', { class: 'ais-combo-g', role: 'presentation' }, g.name,
        g.status === 'broken' && conn ? h('span', { class: 'ais-kind' }, t('ai.set.conn.statusBad', { reason: aiCodeText(conn.errorCode ?? 'ai.keyProblem') })) : null));
      for (const m of g.models) {
        const kind = modelKind(m.id);
        add({ kind: 'model', ref: { connectionId: g.connectionId, model: m.id } }, (i) => optEl(i,
          h('span', { class: 'ais-combo-id' + (kind ? ' other' : '') }, m.id),
          kind ? h('span', { class: 'ais-kind' }, t(KIND_LABEL[kind])) : null,
          m.inPool ? miniIcon('check', 'ais-tick') : null));
      }
    }
    if (!groups.some((g) => g.models.length)) {
      const note = emptyListNote(modelGroups(A.models, s, '').filter((g) => !one || g.connectionId === o.connectionId), A.modelsBusy, typed && input.value.trim() !== '');
      // Without "type a model name" there is always a line, so the open list is never empty
      const text = note === 'loading' ? t('ai.set.detecting') : typeof note === 'object' && note ? t('ai.set.modelsErr', { reason: aiCodeText(note.error) })
        : note === 'noMatch' || !o.onManual ? t('ai.set.noMatch') : null;
      if (text) items.push(h('li', { class: 'ais-combo-none', role: 'presentation' }, text));
    }
    if (o.onManual) add({ kind: 'manual' }, (i) => optEl(i, h('span', { class: 'ais-combo-id ais-manual' }, t('ai.set.slot.manual'))));
    listEl.replaceChildren(...items);
    if (active >= 0) input.setAttribute('aria-activedescendant', `${o.id}-o${active}`);
    else input.removeAttribute('aria-activedescendant');
    document.getElementById(`${o.id}-o${active}`)?.scrollIntoView({ block: 'nearest' });
  };
  function open(on: boolean): void {
    if (on) {
      // Above the field when less than 200 px are free below it (the on-screen keyboard counts: the visual viewport)
      const vv = window.visualViewport;
      const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
      listEl.classList.toggle('up', bottom - input.getBoundingClientRect().bottom < 200);
    }
    listEl.hidden = !on;
    input.setAttribute('aria-expanded', String(on));
    if (on) paint();
  }
  function choose(i: number): void {
    const opt = opts[i];
    if (!opt) return;
    draft = null;
    open(false);
    if (opt.kind === 'manual') o.onManual?.();
    else o.onPick(opt.kind === 'follow' ? null : opt.ref);
  }
  const input = h('input', {
    type: 'text', id: o.id, class: 'ais-model', value: kept ?? o.text, title: o.text || null, maxlength: '200', role: 'combobox', 'aria-autocomplete': 'list',
    'aria-expanded': 'false', 'aria-controls': listId, placeholder: o.placeholder || t('ai.set.modelFilter'), autocomplete: 'off',
    spellcheck: 'false', disabled: o.disabled, 'aria-label': o.label ?? null,
    onfocus: () => {
      // Back in the field after a redraw: the typed filter goes on
      const going = draft?.id === o.id ? draft.text : null;
      typed = going != null;
      active = -1;
      if (going == null) input.select();
      else if (input.value !== going) input.value = going;
      // Focused by the page after a pick: no scrolling, no list (a click, a tap or a key opens it)
      if (quietId === o.id) return;
      // On touch the field goes near the top of the visual viewport (below the top bar), so the list and the keyboard fit
      if (going == null && matches(TOUCH_MQ)) {
        const nudge = (): void => {
          if (!input.isConnected) return;
          const top = (window.visualViewport?.offsetTop ?? 0) + (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 0) + 12;
          const delta = input.getBoundingClientRect().top - top;
          if (Math.abs(delta) > 4) scrollToY(window.scrollY + delta, false);
        };
        nudge();
        window.setTimeout(nudge, 300);
      }
      open(true);
    },
    onblur: () => {
      open(false);
      input.value = o.text;
      // A redraw removes the field (blur) and focuses the new one at once: only a focus that really went away ends the filter
      window.setTimeout(() => {
        if (draft?.id === o.id && document.activeElement?.id !== o.id) draft = null;
      }, 0);
      o.onLeave?.();
    },
    // A click or tap on the field that already has the focus (its list is closed after a pick or Escape)
    onclick: () => {
      if (listEl.hidden) open(true);
    },
    oninput: () => {
      typed = true;
      draft = { id: o.id, text: input.value };
      active = -1;
      open(true);
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (listEl.hidden) open(true);
        if (!opts.length) return;
        active = e.key === 'ArrowDown' ? Math.min(opts.length - 1, active + 1) : Math.max(0, active - 1);
        paint();
      } else if (e.key === 'Enter' && !listEl.hidden && opts[active]) {
        e.preventDefault();
        choose(active);
      } else if (e.key === 'Escape' && !listEl.hidden) {
        e.preventDefault();
        draft = null;
        open(false);
      }
    },
  });
  return h('div', { class: 'ais-combo' }, input, listEl);
}

// ---------------------------------------------------------------- picking a model for a row

/** The connection chosen on the left of a row whose model is not picked yet (the row itself has not changed) */
const pendingConn: Partial<Record<AiSlot, number>> = {};
/** The model names being typed by hand, per row (a redraw in the background builds the field with them again) */
const manualText: Partial<Record<AiSlot, string>> = {};

/** Drops every half-made choice (also called when another settings category is chosen: the rows leave the page) */
export function forgetPending(): void {
  for (const k of SLOTS) {
    delete pendingConn[k];
    delete manualText[k];
  }
  draft = null;
}
// A half-made choice never outlives the page (entering, leaving, sign-out)
onRouteChange((from, to) => {
  if ((from.name === 'aiSettings') !== (to.name === 'aiSettings')) forgetPending();
});
onClearUserData(() => {
  forgetPending();
  again = null;
  listReads.cancel();
});

/** The focus left a row whose connection was chosen but no model: the row shows its saved value again */
function dropPending(slot: AiSlot): void {
  const s = A.settings;
  if (pendingConn[slot] == null || A.slotBusy[slot] || A.manualOpen === slot) return;
  const li = document.getElementById(`ais-slot-${slot}`);
  if (li?.contains(document.activeElement)) return;
  delete pendingConn[slot];
  // Only this row is rebuilt: a full redraw could swallow the click that took the focus away
  if (li && s) li.replaceWith(slotRow(s, slot));
}

async function pickSlot(slot: AiSlot, ref: ModelRef | null, manual = false): Promise<void> {
  const s = A.settings;
  if (!s || A.slotBusy[slot]) return;
  if (!ref && slot === 'default') return;
  A.picking[slot] = ref;
  const was = slotUsing(s, slot);
  A.slotBusy[slot] = true;
  A.slotMsg[slot] = null;
  if (A.manualOpen === slot) A.manualOpen = null;
  redraw();
  try {
    // One test per connection at a time: the row shows "Testing…" while it waits for its turn
    const r = ref
      ? await connTurns.run(ref.connectionId, () => pickModel({ slot, connectionId: ref.connectionId, model: ref.model, manual }))
      : await pickModel({ slot: slot as Exclude<AiSlot, 'default'>, clear: true as const });
    // Signed out while it waited
    if (!r) return;
    adopt(r.settings);
    if (!ref || r.ok) delete manualText[slot];
    if (!ref) A.slotMsg[slot] = null;
    else if (r.ok) A.slotMsg[slot] = { ok: true, text: t('ai.set.slot.switched', { ms: num(r.latencyMs ?? 0) }) };
    else A.slotMsg[slot] = { ok: false, text: t('ai.set.slot.failed', { reason: inSentence(aiCodeText(r.code ?? 'ai.internal')), model: was?.model ?? t('ai.set.card.model.none') }) };
    void refreshAi(true);
  } catch (e) {
    if (!aiDown(e)) A.slotMsg[slot] = { ok: false, text: connErrorText(e) };
  }
  A.slotBusy[slot] = false;
  delete A.picking[slot];
  delete pendingConn[slot];
  redraw();
  // A row that follows the default has no model field to focus (it is disabled): the connection picker takes the focus
  // The list of the model field stays closed (it would cover the rows below on a phone)
  const field = document.getElementById(`ai-slot-${slot}`) as HTMLInputElement | null;
  if (!field || field.disabled) restoreFocus(`ai-slot-${slot}-conn`);
  else if (focusFree()) focusQuiet(field.id);
}

/** "Type a model name" for the connection chosen on the left (for a service that lists no models) */
function manualRow(slot: AiSlot, connId: number, connName: string): HTMLElement {
  const input = h('input', {
    type: 'text', id: `ai-slot-${slot}-name`, class: 'ais-model', maxlength: '200', autocomplete: 'off', spellcheck: 'false', value: manualText[slot] ?? '',
    placeholder: t('ai.set.slot.manual'), 'aria-label': `${connName} · ${t('ai.set.slot.manual')}`,
    oninput: () => {
      manualText[slot] = input.value;
    },
  });
  const go = (): void => {
    const model = input.value.trim();
    if (model && connId) void pickSlot(slot, { connectionId: connId, model }, true);
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      go();
    }
  });
  return h('div', { class: 'ais-inline ais-manual-row' }, input,
    h('button', { class: 'btn primary', type: 'button', onclick: go }, t('ai.set.save')),
    h('button', { class: 'btn', type: 'button', onclick: () => {
      A.manualOpen = null;
      delete manualText[slot];
      redraw();
      focusQuiet(`ai-slot-${slot}`);
    } }, t('common.cancel')));
}

// ---------------------------------------------------------------- step 2: turn AI+ on

async function enable(on: boolean, def?: ModelRef): Promise<void> {
  const s = A.settings;
  if (!s || A.enableBusy) return;
  A.enableBusy = true;
  A.enableMsg = null;
  redraw();
  try {
    const r = def ? await connTurns.run(def.connectionId, () => setEnabledApi(on, def)) : await setEnabledApi(on, def);
    if (!r) return;
    adopt(r.settings);
    if (r.ok) toast(t(on ? 'ai.set.enabled' : 'ai.set.disabled'));
    else A.enableMsg = { ok: false, text: t('ai.set.testFail', { reason: aiCodeText(r.code ?? 'ai.internal') }) };
  } catch (e) {
    if (!aiDown(e)) A.enableMsg = { ok: false, text: connErrorText(e) };
  }
  A.enableBusy = false;
  await refreshAi(true);
  redraw();
  restoreFocus('ai-enable');
}

export function enableSection(s: AiSettings): HTMLElement {
  const def = slotModel(s, 'default');
  const msg = A.enableMsg ? h('p', { class: A.enableMsg.ok ? 'ais-ok' : 'ais-ferr', role: A.enableMsg.ok ? 'status' : 'alert' }, A.enableMsg.text) : null;
  let body: Child;
  if (def) {
    // The default model exists: AI+ is a plain switch
    body = h('div', { class: 'ais-enable' },
      h('span', { class: 'ais-enable-l', id: 'ai-enable-l' }, t('ai.set.enable')),
      miniSwitch({
        id: 'ai-enable', checked: s.enabled, labelledBy: 'ai-enable-l', disabled: A.enableBusy, onToggle: (v) => void enable(v),
      }),
      s.enabled ? h('span', { class: 'ais-enable-v' }, t('ai.set.enable.on', { conn: def.connectionName, model: def.model })) : null);
  } else {
    const none = !s.connections.length;
    // A model of a connection that was deleted or switched off meanwhile is no choice any more
    A.enableChoice = validChoice(A.enableChoice, s, A.models, A.enableByHand);
    if (!A.enableChoice) {
      A.enableByHand = false;
      const first = firstChoice(A.models, s);
      if (first) A.enableChoice = refKey(first);
    }
    const choice = parseRefKey(A.enableChoice);
    body = h('div', null,
      h('div', { class: 'ais-inline' },
        h('div', { class: 'fld ais-enable-pick' },
          h('label', { class: 'fld-l', for: 'ai-enable-model' }, t('ai.set.slot.default')),
          modelPicker(s, {
            id: 'ai-enable-model', text: labelOf(choice, s), follow: false, disabled: none || A.enableBusy, placeholder: '',
            onPick: (r) => {
              A.enableChoice = r ? refKey(r) : '';
              A.enableByHand = r != null;
              redraw();
              focusQuiet('ai-enable-model');
            },
          })),
        h('button', {
          class: 'btn primary', id: 'ai-enable', type: 'button', disabled: none || !choice || A.enableBusy,
          'aria-busy': A.enableBusy ? 'true' : null, onclick: () => choice && void enable(true, choice),
        }, A.enableBusy ? t('ai.set.testing') : t('ai.set.enable.first'))),
      none ? h('p', { class: 'ais-note' }, t('ai.set.enable.needConn')) : null);
  }
  return h('section', { class: 'panel ais-sec', 'aria-labelledby': 'ais-enable-h' },
    h('h2', { id: 'ais-enable-h', tabindex: '-1' }, t('ai.set.card.main')), body, msg);
}

// ---------------------------------------------------------------- the feature switch of a row (v1.9)

/** Switches one feature for everyone (one key; the stored model stays) and redraws; the row waits meanwhile */
async function flipFeature(slot: AiSlot, on: boolean): Promise<void> {
  const f = slotFeature(slot);
  if (!f || A.slotBusy[slot]) return;
  A.slotBusy[slot] = true;
  A.slotMsg[slot] = null;
  redraw();
  try {
    adopt(await setFeatureSwitches({ [f]: on }));
    void refreshAi(true);
  } catch (e) {
    if (!aiDown(e)) A.slotMsg[slot] = { ok: false, text: errorText(e) };
  }
  A.slotBusy[slot] = false;
  redraw();
  restoreFocus(`ai-sw-${slot}`);
}

// ---------------------------------------------------------------- thinking strength (v1.6, v2.1)

/** Saves one slot's thinking strength at once (null = Default: no strength parameter is sent); the row is busy meanwhile */
async function saveEffort(slot: AiSlot, level: string | null, focusId: string): Promise<void> {
  if (A.slotBusy[slot]) return;
  A.slotBusy[slot] = true;
  A.slotMsg[slot] = null;
  redraw();
  try {
    const r = await setEffort({ slot, level });
    adopt(r.settings);
  } catch (e) {
    if (!aiDown(e)) A.slotMsg[slot] = { ok: false, text: errorText(e) };
  }
  A.slotBusy[slot] = false;
  redraw();
  restoreFocus(focusId);
}

/**
 * The thinking strength of a slot (v2.1; the last column of a wide row, a line above the pickers on narrow screens): the family icon of the connection the row uses (not a button; its tip is the
 * parameter it sends), the level list of that family (Default first: nothing is sent) and a grey hint saying so. Untouched rows show Default. A row that does not resolve has an empty, disabled list; hidden on an older ai-service.
 */
function effortRow(s: AiSettings, slot: AiSlot, busy: boolean, slotName: string): HTMLElement | null {
  if (!s.effortLevels) return null;
  const view = effortView(s, slot);
  const fam = view?.family ?? null;
  const id = `ai-slot-${slot}-effort`;
  const select = h('select', {
    id: `${id}-level`, class: 'ais-select ais-effort-level', 'aria-label': t('ai.set.effort.levelOf', { slot: slotName }),
    disabled: busy || fam === null, title: view?.level === '' ? t('ai.set.effort.defaultTip') : null,
    onchange: (e: Event) => void saveEffort(slot, effortPost((e.target as HTMLSelectElement).value), `${id}-level`),
  }, fam === null
    ? h('option', { value: '' }, '')
    : [h('option', { value: '', title: t('ai.set.effort.defaultTip') }, t('ai.set.effort.default')),
      ...(view?.levels ?? []).map((x) => h('option', { value: x, title: x }, x))]);
  if (view) (select as HTMLSelectElement).value = view.level;
  const mark = fam
    ? holdTip(h('span', { class: 'ais-fam', id: `${id}-fam`, role: 'img', 'aria-label': effortAria(fam) }, providerIcon(fam)), effortTip(fam))
    : null;
  return h('div', { class: 'ais-effort' },
    mark,
    select);
}

// ---------------------------------------------------------------- step 3: the seven model rows

function slotRow(s: AiSettings, slot: AiSlot): HTMLElement {
  const own = slotModel(s, slot);
  const busy = A.slotBusy[slot] === true;
  const note = slotNote(s, slot);
  const msg = A.slotMsg[slot];
  // One message per row: a connection that is off already explains why the default cannot be used
  const bad = slot === 'default' && defaultUnusable(s) && note?.kind !== 'connOff';
  // v1.9: the feature of this row is switched off for everyone (the model choice stays, the pickers wait)
  const featureOff = !slotOn(s, slot);
  // v2.1 master switch: while AI+ is off every row (the default one too) is greyed and shows its switch off; stored values stay
  const paused = rowPaused(s);
  const off = featureOff || paused;
  const locked = busy || off;
  const labelId = `ai-slot-${slot}-l`;
  const name = t(`ai.set.slot.${slot}` as MsgKey);
  const canFollow = slot !== 'default';
  // The connection shown on the left: the one being chosen, else the row's own, else "follow" (the default row: none yet)
  const pend = pendingConn[slot];
  const pendOk = pend != null && s.connections.some((c) => c.id === pend);
  // While a pick is tested the row shows that pick (not the saved value), so it does not look dropped
  const pick = busy ? A.picking[slot] : undefined;
  const connId = pick !== undefined ? pick?.connectionId ?? 0 : pendOk ? pend : own?.connectionId ?? 0;
  const conn = s.connections.find((c) => c.id === connId);
  // The row's own model, unless another connection was just chosen on the left (then: "Choose a model…")
  const text = pick ? pick.model : own && own.connectionId === connId ? own.model : '';
  const def = slotModel(s, 'default');
  const onConn = (): void => {
    const v = Number(sel.value);
    if (A.manualOpen === slot) A.manualOpen = null;
    delete manualText[slot];
    if (!v) {
      // "Follow the default model" switches at once (nothing to test)
      delete pendingConn[slot];
      if (own) void pickSlot(slot, null);
      else redraw();
      return;
    }
    if (own?.connectionId === v) delete pendingConn[slot];
    else pendingConn[slot] = v;
    A.slotMsg[slot] = null;
    redraw();
    // The models of the chosen connection open right away
    document.getElementById(`ai-slot-${slot}`)?.focus();
  };
  const sel = h('select', {
    id: `ai-slot-${slot}-conn`, class: 'ais-select ais-slot-conn', 'aria-label': t('ai.set.slot.connOf', { slot: name }), disabled: locked,
    onchange: onConn,
    // The focus left the row through this picker with no model picked (after the blur has settled, as on the right)
    onblur: () => window.setTimeout(() => dropPending(slot), 0),
  },
    canFollow ? h('option', { value: '0' }, t('ai.set.slot.follow')) : null,
    !canFollow && !connId ? h('option', { value: '0', disabled: true, hidden: true }, t('ai.set.slot.pickConn')) : null,
    // Connections that are on; the row's own connection stays as a disabled entry when it was switched off (the choice is kept)
    s.connections.filter((c) => connOn(c) || c.id === connId).map((c) => (connOn(c)
      ? h('option', { value: String(c.id) }, c.status === 'broken' ? t('ai.set.slot.connBad', { name: c.name }) : c.name)
      : h('option', { value: String(c.id), disabled: true }, t('ai.set.slot.connOff', { name: c.name })))));
  sel.value = String(connId);
  const connIsOff = conn != null && !connOn(conn);
  // Its own model on a connection that is off: shown (kept), not editable; following the default: the default's model (its
  // connection is in the default row and in the tip)
  const mutedText = connIsOff ? text : canFollow ? def?.model ?? '' : '';
  const mutedTip = !connIsOff && canFollow && def ? labelOf({ connectionId: def.connectionId, model: def.model }, s) : mutedText;
  const picker = conn && !connIsOff
    ? modelPicker(s, {
      id: `ai-slot-${slot}`, text, follow: false, disabled: locked, placeholder: t('ai.set.slot.pickModel'), connectionId: conn.id,
      label: t('ai.set.slot.modelOf', { slot: name }),
      onPick: (r) => void pickSlot(slot, r),
      // After the blur has settled: the focus may only have moved inside the row
      onLeave: pendOk ? () => window.setTimeout(() => dropPending(slot), 0) : undefined,
      onManual: () => {
        A.manualOpen = slot;
        redraw();
        document.getElementById(`ai-slot-${slot}-name`)?.focus();
      },
    })
    // Following the default (or no connection chosen yet): nothing to pick; the default's model shows, muted
    : h('div', { class: 'ais-combo' }, h('input', {
      type: 'text', id: `ai-slot-${slot}`, class: 'ais-model ais-model-follow', disabled: true,
      value: mutedText, title: mutedTip || null,
      placeholder: canFollow ? '' : t('ai.set.slot.pickModel'), 'aria-label': t('ai.set.slot.modelOf', { slot: name }),
    }));
  const switched = slot === 'default' ? null : miniSwitch({
    id: `ai-sw-${slot}`, checked: !off, label: t('ai.set.slot.swAria', { name }), disabled: busy || paused, onToggle: (v) => void flipFeature(slot, v),
  });
  return h('li', { class: 'ais-slot' + (off ? ' off' : (note?.kind === 'noRoute' || note?.kind === 'connOff' || bad ? ' warn' : ''))
    // Follows the default: phones leave out the greyed field with the default's name
    + (canFollow && !conn ? ' follows' : ''), id: `ais-slot-${slot}` },
    h('div', { class: 'ais-slot-h' }, h('span', { class: 'ais-slot-l', id: labelId }, name), switched),
    h('div', { class: 'ais-slot-pick', role: 'group', 'aria-labelledby': labelId }, sel, picker),
    effortRow(s, slot, locked, name),
    busy && slot in A.picking ? h('p', { class: 'ais-note ais-slot-s', role: 'status' }, t(pick === null ? 'ai.set.slot.switching' : 'ai.set.slot.testing')) : null,
    paused ? h('p', { class: 'ais-note ais-slot-n' }, t('ai.set.slot.paused'))
      : featureOff ? h('p', { class: 'ais-note ais-slot-n' }, t('ai.set.slot.off')) : null,
    msg ? h('p', { class: (msg.ok ? 'ais-ok' : 'ais-ferr') + ' ais-slot-s', role: msg.ok ? 'status' : 'alert' }, msg.text) : null,
    A.manualOpen === slot && conn ? manualRow(slot, conn.id, conn.name) : null,
    bad && own ? h('p', { class: 'ais-warn ais-slot-n' }, t('ai.set.card.model.bad', { conn: own.connectionName, model: own.model })) : null,
    note?.kind === 'connOff' && !off ? h('p', { class: 'ais-warn ais-slot-n' }, t('ai.set.slot.connOffWarn', { conn: note.conn })) : null,
    note?.kind === 'fallback' ? h('p', { class: 'ais-note ais-slot-n' }, t('ai.set.slot.fallback', { conn: note.conn })) : null,
    note?.kind === 'noRoute' && !bad && !off ? h('p', { class: 'ais-warn ais-slot-n' }, t('ai.set.slot.noRoute')) : null);
}

export function modelsSection(s: AiSettings): HTMLElement {
  let status: Child[] = [];
  if (A.modelsBusy) status = [h('p', { class: 'ais-note', role: 'status' }, t('ai.set.detecting'))];
  else if (A.modelsError) status = [h('p', { class: 'ais-ferr', role: 'alert' }, A.modelsError)];
  else if (A.models) {
    const sum = listSummary(modelGroups(A.models, s, ''));
    status = [
      sum.n || sum.noList ? h('p', { class: 'ais-note', role: 'status' }, sum.n ? tn('ai.set.models', sum.n) : t('ai.set.noList')) : null,
      ...sum.failed.map((f) => h('p', { class: 'ais-ferr', role: 'alert' }, t('ai.set.modelsErrOf', { name: f.name, reason: inSentence(aiCodeText(f.error)) }))),
    ];
  }
  return h('section', { class: 'panel ais-sec', 'aria-labelledby': 'ais-models-h' },
    h('div', { class: 'ais-sechead' },
      h('h2', { id: 'ais-models-h', tabindex: '-1' }, t('ai.set.sec.model')),
      h('button', {
        class: 'btn', id: 'ai-models-refresh', type: 'button', disabled: !s.connections.length,
        'aria-disabled': A.modelsBusy ? 'true' : null, 'aria-busy': A.modelsBusy ? 'true' : null,
        onclick: () => { if (!A.modelsBusy) void loadModels(true); },
      }, t('ai.set.models.refresh'))),
    s.connections.length ? h('p', { class: 'ais-note' }, t('ai.set.models.note')) : null,
    // The column names of the one-line rows (wide screens); every control has its own accessible name
    s.connections.length
      ? h('div', { class: 'ais-slots-head', 'aria-hidden': 'true' }, h('span', null, t('ai.usage.col.connection')), h('span', null, t('ai.set.col.model')),
        s.effortLevels ? h('span', null, t('ai.set.effort.label')) : null)
      : null,
    s.connections.length
      ? h('ul', { class: 'ais-slots' }, SLOTS.map((k) => slotRow(s, k)))
      : h('p', { class: 'ais-note' }, t('ai.set.enable.needConn')),
    ...status);
}
