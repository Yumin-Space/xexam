// The unfinished practice / exam of the account (v3.1: a marker for the reminders; v3.8: the whole state, shared by every device).
// Nothing is swallowed here: state/saved-sync.ts keeps what could not be sent and tries again.
import type { SavedAnswer, SavedBody, SavedList } from '../types/api.ts';
import { getJson, postJson } from './client.ts';

const PATH = '/api/study/saved';
/** One request at a time goes out: a try that hangs must not hold up the next one for minutes */
const TIMEOUT_MS = 15_000;
/** Browsers refuse a keepalive body over 64 KB (all of them together) */
const KEEPALIVE_MAX = 60_000;

/** The unfinished sessions of the account; `have`: also say whether this one has ended */
export const fetchSaved = (have?: string | null): Promise<SavedList> =>
  getJson<SavedList>(have ? `${PATH}?have=${have}` : PATH, { timeoutMs: TIMEOUT_MS });

/** Sends one session. `keepalive`: the page may be going away, the request outlives it (a body too large for that goes the usual way) */
export async function sendSaved(b: SavedBody, keepalive = false): Promise<SavedAnswer> {
  const body = JSON.stringify(b);
  if (!keepalive || new TextEncoder().encode(body).length > KEEPALIVE_MAX) return postJson<SavedAnswer>(PATH, b, { timeoutMs: TIMEOUT_MS });
  // The page may come back while this hangs (a frozen page, the network gone): then it must fail like any other request
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(PATH, {
      method: 'POST', credentials: 'same-origin', keepalive: true, headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal,
    });
    if (!r.ok) throw Object.assign(new Error(`status ${r.status}`), { status: r.status });
    return (await r.json()) as SavedAnswer;
  } finally {
    clearTimeout(timer);
  }
}

export const discardSaved = (key: string): Promise<{ ok: boolean; stamp?: string }> =>
  postJson<{ ok: boolean; stamp?: string }>(`${PATH}/discard`, { key }, { timeoutMs: TIMEOUT_MS });
