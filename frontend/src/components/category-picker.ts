// The category picker (v3.4): a labelled select of the categories (+ "Uncategorised") with a "New category..." button beside it.
// Used by the Excel import preview, the AI import confirm and the AI generation start dialog (administrators only).
// The button is not an option of the select: a collapsed select fires `change` on every arrow key, which would open the dialog.
// The widget never redraws the page itself; a page that wants to do so hooks `onCreated`.
import '../styles/category-picker.css';
import { editCategories } from '../api/categories.ts';
import { cleanCategoryName, nameTakenLocally, pickerOptions, validCategoryName } from '../domain/categories.ts';
import { errorText } from '../i18n/errors.ts';
import { t } from '../i18n/index.ts';
import { S, applyBankList, isAdmin } from '../state/store.ts';
import { formDialog } from '../utils/dialog.ts';
import { h } from '../utils/dom.ts';
import { iconButton } from './icon-button.ts';

export interface CategoryPickerOptions {
  /** The <select> id (label for=) */
  id: string;
  /** null = uncategorised; an id missing from S.categories falls back to null */
  initial: number | null;
  /** Optional line under the row (p.fld-hint.catpick-hint, aria-describedby of the select) */
  hint?: string;
  disabled?: boolean;
  /** Also called after an inline create picked the new category, and with null when a redraw drops a deleted category */
  onChange?: (v: number | null) => void;
  /** After an inline create, before the focus moves; the page may redraw itself here */
  onCreated?: () => void;
}

export interface CategoryPicker {
  /** div.fld.catpick */
  el: HTMLElement;
  value(): number | null;
  set(v: number | null): void;
  /** Redraw the options from S.categories, keep the value if it still exists, else null */
  refresh(): void;
  /** The select and the New button */
  setDisabled(on: boolean): void;
}

/** Pickers are for administrators only */
export const pickerAllowed = (): boolean => isAdmin();

/** The "New category" name dialog (opens above any open dialog); resolves the new id, or null when cancelled */
export async function askNewCategory(): Promise<number | null> {
  const input = h('input', { id: 'catpick-name', class: 'catpick-name', type: 'text', maxlength: '60', autocomplete: 'off' });
  let created: number | null = null;
  const ok = await formDialog({
    title: t('banks.catpick.newTitle'),
    content: h('div', { class: 'fld' }, h('label', { class: 'fld-l', for: 'catpick-name' }, t('banks.cat.namePh')), input),
    ok: t('banks.catpick.newOk'),
    busy: t('common.saving'),
    className: 'catpick-dlg',
    focus: input,
    submit: async () => {
      const name = cleanCategoryName(input.value);
      if (!validCategoryName(name)) return t('banks.cat.nameBad');
      if (nameTakenLocally(name, S.categories)) return t('banks.catpick.taken');
      try {
        const r = await editCategories({ op: 'create', name });
        applyBankList(r);
        const found = r.categories.find((c) => c.name === name);
        if (!found) return t('banks.cat.failed', { reason: t('err.generic') });
        created = found.id;
        return null;
      } catch (e) {
        return t('banks.cat.failed', { reason: errorText(e) });
      }
    },
  });
  return ok ? created : null;
}

export function categoryPicker(o: CategoryPickerOptions): CategoryPicker {
  let current: number | null = o.initial;
  const sel = h('select', { id: o.id, class: 'catpick-sel' });
  const draw = (): void => {
    const { options, selected } = pickerOptions(S.categories, current);
    sel.replaceChildren(...options.map((x) =>
      h('option', { value: x.value }, x.cat == null ? t('banks.cat.none') : (S.categories.find((c) => c.id === x.cat)?.name ?? ''))));
    sel.value = selected;
    const was = current;
    current = selected === '' ? null : Number(selected);
    // The chosen category is gone: tell the owner, so what it sends matches what the select shows
    if (was != null && current == null) o.onChange?.(null);
  };
  const newBtn = iconButton({ icon: 'plus', tone: 'quiet', label: t('banks.catpick.new'), showLabel: true, onClick: () => { void create(); } });
  newBtn.classList.add('catpick-new');
  newBtn.id = o.id + '-new';
  const hintEl = o.hint ? h('p', { class: 'fld-hint catpick-hint', id: o.id + '-hint' }, o.hint) : null;
  if (hintEl) sel.setAttribute('aria-describedby', o.id + '-hint');
  const setDisabled = (on: boolean): void => {
    sel.disabled = on;
    newBtn.disabled = on;
  };
  sel.addEventListener('change', () => {
    current = sel.value === '' ? null : Number(sel.value);
    o.onChange?.(current);
  });
  async function create(): Promise<void> {
    const id = await askNewCategory();
    if (id == null) return;
    current = id;
    draw();
    o.onChange?.(id);
    o.onCreated?.();
    // The page may have redrawn in onCreated: the old select is detached, so look it up again by id
    document.getElementById(o.id)?.focus();
  }
  draw();
  setDisabled(o.disabled ?? false);
  const el = h('div', { class: 'fld catpick' },
    h('label', { class: 'fld-l catpick-l', for: o.id }, t('banks.catpick.label')),
    h('div', { class: 'catpick-row' }, sel, newBtn),
    hintEl);
  return {
    el,
    value: () => current,
    set(v) {
      current = v;
      draw();
    },
    refresh: draw,
    setDisabled,
  };
}
