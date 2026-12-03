// Bank categories (v3.1): grouping the bank list. Pure functions, shared by the banks page, the Home picker and the study
// records filter. Order rules (contract D18): categories by (sort, id); banks inside a group by ((sort = 0), sort, id), so
// banks that were never placed (sort 0) come after the placed ones, in id order.
import type { BankCategory, BankSummary } from '../types/api.ts';

export interface BankGroup<B> { category: BankCategory | null; banks: B[] }

type Placed = Pick<BankSummary, 'id' | 'categoryId' | 'sort'>;

const byPlace = (a: Placed, b: Placed): number =>
  (a.sort === 0 ? 1 : 0) - (b.sort === 0 ? 1 : 0) || a.sort - b.sort || a.id - b.id;

/** Categories in (sort, id) order, each with its banks in ((sort = 0), sort, id) order, then "Uncategorised" (only when not
 *  empty, same bank order). No category at all gives one group (category null) holding every bank in the given order.
 *  A bank whose category is not in the list counts as uncategorised. */
export function groupBanks<B extends Placed>(banks: readonly B[],
  categories: readonly BankCategory[]): { hasCategories: boolean; groups: BankGroup<B>[] } {
  if (!categories.length) return { hasCategories: false, groups: [{ category: null, banks: [...banks] }] };
  const cats = [...categories].sort((a, b) => a.sort - b.sort || a.id - b.id);
  const known = new Set(cats.map((c) => c.id));
  const groups: BankGroup<B>[] = cats.map((category) => ({
    category,
    banks: banks.filter((b) => b.categoryId === category.id).sort(byPlace),
  }));
  const rest = banks.filter((b) => b.categoryId == null || !known.has(b.categoryId)).sort(byPlace);
  if (rest.length) groups.push({ category: null, banks: rest });
  return { hasCategories: true, groups };
}

/** Tri-state of a category checkbox from the keys it covers and the selected keys (no keys = 'none') */
export function triState(keys: readonly string[], selected: ReadonlySet<string>): 'all' | 'some' | 'none' {
  let on = 0;
  for (const k of keys) if (selected.has(k)) on++;
  if (on === 0) return 'none';
  return on === keys.length ? 'all' : 'some';
}

/** The ids with `id` moved one place up (-1) or down (+1); unchanged at the ends or when `id` is not in the list */
export function moveInList(ids: readonly number[], id: number, delta: -1 | 1): number[] {
  const out = [...ids];
  const i = out.indexOf(id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= out.length) return out;
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

// ---------------------------------------------------------------- v3.4: the category picker

/** The cleaned form of a category name (the server cleans the same way): whitespace runs become one space, trimmed */
export const cleanCategoryName = (raw: string): string => raw.replace(/\s+/g, ' ').trim();

/** A category name has 1-60 code points (same rule as the backend `clean_category_name`) */
export const validCategoryName = (name: string): boolean => {
  const n = [...name].length;
  return n >= 1 && n <= 60;
};

const foldAscii = (s: string): string => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** Whether a category with this name exists already; only ASCII case is folded (as SQLite NOCASE does) */
export function nameTakenLocally(name: string, cats: readonly BankCategory[]): boolean {
  const n = foldAscii(name);
  return cats.some((c) => foldAscii(c.name) === n);
}

/** The picker's options: categories by (sort, id), then "Uncategorised" (cat null, value ""). A value that is not in `cats`
 *  selects "Uncategorised". */
export function pickerOptions(cats: readonly BankCategory[],
  value: number | null): { options: Array<{ value: string; cat: number | null }>; selected: string } {
  const sorted = [...cats].sort((a, b) => a.sort - b.sort || a.id - b.id);
  const options: Array<{ value: string; cat: number | null }> = sorted.map((c) => ({ value: String(c.id), cat: c.id }));
  options.push({ value: '', cat: null });
  const known = value != null && sorted.some((c) => c.id === value);
  return { options, selected: known ? String(value) : '' };
}

/** The category the given banks share. A category missing from `cats` counts as uncategorised. All in one category: that id;
 *  in different categories (also some uncategorised): `{ id: null, mixed: true }`; all uncategorised or none: not mixed. */
export function commonCategory(bankIds: readonly number[], banks: readonly { id: number; categoryId: number | null }[],
  cats: readonly BankCategory[]): { id: number | null; mixed: boolean } {
  const known = new Set(cats.map((c) => c.id));
  const seen = new Set<number | null>();
  for (const id of bankIds) {
    const b = banks.find((x) => x.id === id);
    if (!b) continue;
    seen.add(b.categoryId != null && known.has(b.categoryId) ? b.categoryId : null);
  }
  if (seen.size === 1) return { id: [...seen][0] ?? null, mixed: false };
  return { id: null, mixed: seen.size > 1 };
}
