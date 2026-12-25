// Finished exams / practices whose save failed (v3.5; v3.8: every one of them). The request itself is kept, per user, until the server
// has it: actions.ts sends it again by itself (sendUnsent), and until then the quiz is finished, not unfinished again. Repeating
// is safe: the server saves one record per session key. Nothing read back is trusted.
import type { AttemptRequest } from '../types/api.ts';
import { storageOwner, unsentKey } from './storage-keys.ts';

export type UnsentResult = AttemptRequest & {
  key: string;
  /** v3.8: when it was finished (ms, this device's clock): the record gets that time, not the time of the late save */
  finishedAt?: number;
  /**
   * v3.8: the time ran out while the server gave no answer. The exam may go on on another device, so the server is asked before
   * this is sent; the answers stay as the saved copy too
   */
  ask?: boolean;
  /** v3.8, with `ask`: the server's revision of the exam that was known here then; what another device wrote later is news */
  rev?: number;
};

/** The longest "ago" the server takes */
const MAX_AGO = 30 * 86_400;

/** The request of a kept result as it is sent now */
export function requestOf(kept: AttemptRequest & { finishedAt?: number; ask?: boolean; rev?: number }, now = Date.now()): AttemptRequest {
  const { finishedAt, ask: _ask, rev: _rev, ...body } = kept;
  const ago = typeof finishedAt === 'number' ? Math.min(MAX_AGO, Math.floor((now - finishedAt) / 1000)) : 0;
  return ago > 0 ? { ...body, ago } : body;
}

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

/** Keeps a request until it is sent; the same session again replaces the earlier one. False: only while the page is open (or not at all) */
export function keepUnsent(body: AttemptRequest & { finishedAt?: number; ask?: boolean; rev?: number }): boolean {
  const id = storageOwner();
  if (id == null || !isUnsent(body)) return false;
  dropUnsent(body.key);
  if (store(id, [...stored(id), body])) return true;
  memory.set(id, [...(memory.get(id) ?? []), body]);
  return false;
}

export const isUnsentKey = (key: string): boolean => unsentResults().some((b) => b.key === key);

/** The server has it (or will never take it) */
export function dropUnsent(key: string): void {
  const id = storageOwner();
  if (id == null) return;
  const list = stored(id);
  if (list.some((b) => b.key === key)) store(id, list.filter((b) => b.key !== key));
  const mem = memory.get(id);
  if (mem) memory.set(id, mem.filter((b) => b.key !== key));
}
