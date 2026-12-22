// v3.5: finished exams / practices whose save failed when nothing else held them any more (another quiz had already replaced
// their saved copy, see session-storage.ts). The request itself is kept, per user, until the server has it: actions.ts sends it
// again by itself (sendUnsent). Repeating is safe: the server saves one record per session key. Nothing read back is trusted.
import type { AttemptRequest } from '../types/api.ts';
import { storageOwner, unsentKey } from './storage-keys.ts';

export type UnsentResult = AttemptRequest & { key: string };

const KEY_RE = /^[0-9a-f]{32}$/;

/** What could not be written to localStorage (full, blocked): kept while the page is open */
const memory = new Map<number, UnsentResult[]>();

function isUnsent(x: unknown): x is UnsentResult {
  if (typeof x !== 'object' || x === null) return false;
  const b = x as Record<string, unknown>;
  return typeof b.key === 'string' && KEY_RE.test(b.key) && Array.isArray(b.results) && b.results.length > 0;
}

function stored(userId: number): UnsentResult[] {
  try {
    const d: unknown = JSON.parse(localStorage.getItem(unsentKey(userId)) ?? 'null');
    return Array.isArray(d) ? d.filter(isUnsent) : [];
  } catch {
    return [];
  }
}

function store(userId: number, list: UnsentResult[]): boolean {
  try {
    if (list.length) localStorage.setItem(unsentKey(userId), JSON.stringify(list));
    else localStorage.removeItem(unsentKey(userId));
    return true;
  } catch {
    return false;
  }
}

/** The signed-in user's kept results, oldest first (empty when nobody is signed in) */
export function unsentResults(): UnsentResult[] {
  const id = storageOwner();
  return id == null ? [] : [...stored(id), ...(memory.get(id) ?? [])];
}

/** Keeps a request until it is sent; the same session again replaces the earlier one */
export function keepUnsent(body: AttemptRequest): void {
  const id = storageOwner();
  if (id == null || !isUnsent(body)) return;
  dropUnsent(body.key);
  if (!store(id, [...stored(id), body])) memory.set(id, [...(memory.get(id) ?? []), body]);
}

/** The server has it (or will never take it) */
export function dropUnsent(key: string): void {
  const id = storageOwner();
  if (id == null) return;
  const list = stored(id);
  if (list.some((b) => b.key === key)) store(id, list.filter((b) => b.key !== key));
  const mem = memory.get(id);
  if (mem) memory.set(id, mem.filter((b) => b.key !== key));
}
