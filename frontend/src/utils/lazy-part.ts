// v3.8: a part of the app (a page of the administrators) that is a file of its own and is fetched when it is needed for the first
// time. Drawing asks `get()`: the part, or null while it is on its way or could not be loaded (`failed()`); `changed` is called
// when a part that was asked for has arrived or failed, so the page is drawn again.
import { inTime } from './in-time.ts';

export interface LazyPart<T> {
  /** The part when it is here; otherwise it is fetched (not again after a failure) */
  get: () => T | null;
  failed: () => boolean;
  /** Fetches it again after a failure */
  retry: () => void;
  /** Forgets a failure: the next `get()` tries again (the page was opened anew) */
  forget: () => void;
  /** Fetches it ahead of time; a failure says nothing, the page tries again when it is opened */
  prefetch: () => void;
}

const LOAD_MS = 30_000;

export function lazyPart<T>(load: () => Promise<T>, changed: () => void): LazyPart<T> {
  let part: T | null = null;
  let state: 'idle' | 'loading' | 'failed' = 'idle';
  /** A page waits for it */
  let asked = false;

  function fetchPart(): void {
    if (part !== null || state === 'loading') return;
    state = 'loading';
    inTime(load(), LOAD_MS).then((p) => {
      part = p;
      state = 'idle';
    }, () => {
      state = asked ? 'failed' : 'idle';
    }).then(() => {
      const waits = asked;
      asked = false;
      if (waits) changed();
    });
  }

  return {
    get() {
      if (part === null && state !== 'failed') {
        asked = true;
        fetchPart();
      }
      return part;
    },
    failed: () => state === 'failed',
    retry() {
      asked = true;
      fetchPart();
    },
    forget() {
      if (state === 'failed') state = 'idle';
    },
    prefetch() {
      if (state === 'idle') fetchPart();
    },
  };
}
