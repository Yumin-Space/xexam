// Days as people write them, in the language of the interface
import { localeTag } from './index.ts';

const day = new Map<string, Intl.DateTimeFormat>();

export function formatDay(date: Date, opts: Intl.DateTimeFormatOptions): string {
  const key = localeTag() + JSON.stringify(opts);
  let f = day.get(key);
  if (!f) day.set(key, f = new Intl.DateTimeFormat(localeTag(), opts));
  return f.format(date);
}

/** "2026-12-24" as people write it: "12月24日", "Dec 24" (`year`: with it) */
export function dateText(iso: string, year = false): string {
  const [y, m, d] = iso.split('-').map(Number);
  return formatDay(new Date(y!, m! - 1, d), { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
}
