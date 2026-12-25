// The half-written messages of AI Chat, one per chat, kept in the browser until they are sent (a phone may drop the installed
// app at any time). Pure: pages/ai.ts brings the browser's storage and the user's own keys (state/storage-keys.ts).

/** Which message box a draft belongs to: a chat, or the new chat not sent yet */
export type DraftKey = number | 'new';

export const DRAFT_MAX_AGE_MS = 7 * 86_400_000;
/** Only this many characters of a draft are kept (no message may be longer) */
export const DRAFT_MAX_CHARS = 16_000;
/** Only the newest drafts are kept */
export const DRAFTS_MAX = 20;

interface Draft { text: string; t: number }

/** The stored drafts that are still good: broken data, empty or old ones are left out */
function readAll(raw: string | null, now: number): Map<string, Draft> {
  const out = new Map<string, Draft>();
  if (!raw) return out;
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return out;
  }
  if (typeof j !== 'object' || j === null || Array.isArray(j)) return out;
  for (const [k, v] of Object.entries(j)) {
    const d = v as Partial<Draft> | null;
    if (typeof d?.text === 'string' && d.text !== '' && typeof d.t === 'number' && now - d.t < DRAFT_MAX_AGE_MS) out.set(k, { text: d.text, t: d.t });
  }
  return out;
}

/** The draft of one box ('' = none) */
export const readDraft = (raw: string | null, key: DraftKey, now: number): string => readAll(raw, now).get(String(key))?.text ?? '';

/** The stored text after the draft of `key` became `text` (a blank text removes it); null = nothing is left to store */
export function withDraft(raw: string | null, key: DraftKey, text: string, now: number): string | null {
  const all = readAll(raw, now);
  all.delete(String(key));
  if (text.trim() !== '') all.set(String(key), { text: text.slice(0, DRAFT_MAX_CHARS), t: now });
  const kept = [...all].sort((a, b) => b[1].t - a[1].t).slice(0, DRAFTS_MAX);
  return kept.length ? JSON.stringify(Object.fromEntries(kept)) : null;
}

export interface DraftEnv {
  /** The names of the signed-in user's keys: the drafts, and the mark of the last sign-out; null = nobody is signed in */
  keys(): { drafts: string; out: string } | null;
  /** The browser's storage (null = no value); both may throw (private mode, full) */
  get(name: string): string | null;
  set(name: string, value: string | null): void;
  now(): number;
}

export interface Drafts {
  read(key: DraftKey): string;
  /** A blank text removes the draft */
  write(key: DraftKey, text: string): void;
  /** Every draft goes; the ones written from now on are kept again */
  clear(): void;
  /** The user signs out: every draft goes, and no window of this browser stores one again before the next sign-in */
  signedOut(): void;
  signedIn(): void;
}

/**
 * The drafts as the page uses them. Another window of the browser may still show AI Chat after the user signed out here, and
 * would write its text back when it is closed: each window remembers the sign-out mark it started with and stores nothing once
 * the mark is another one. What the storage does not take whole stays in memory, so switching chats never loses a text.
 */
export function createDrafts(env: DraftEnv): Drafts {
  const unsaved = new Map<string, string>();
  let mark: string | null = null;
  const get = (name: string): string | null => {
    try {
      return env.get(name);
    } catch {
      return null;
    }
  };
  const put = (name: string, value: string | null): boolean => {
    try {
      env.set(name, value);
      return true;
    } catch {
      return false;
    }
  };
  const store = (key: DraftKey, text: string): boolean => {
    const k = env.keys();
    if (!k || get(k.out) !== mark) return false;
    const next = withDraft(get(k.drafts), key, text, env.now());
    return put(k.drafts, next) && readDraft(next, key, env.now()) === text;
  };
  const clear = (): void => {
    const k = env.keys();
    unsaved.clear();
    if (k) put(k.drafts, null);
  };
  return {
    read(key) {
      const k = env.keys();
      return unsaved.get(String(key)) ?? (k ? readDraft(get(k.drafts), key, env.now()) : '');
    },
    write(key, text) {
      const kept = text.trim() === '' ? '' : text;
      if (store(key, kept)) unsaved.delete(String(key));
      else unsaved.set(String(key), kept);
    },
    clear,
    signedOut() {
      const k = env.keys();
      if (k) put(k.out, String(env.now()));
      clear();
    },
    signedIn() {
      const k = env.keys();
      mark = k ? get(k.out) : null;
    },
  };
}
