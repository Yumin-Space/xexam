// Reads of the server that overlap (v3.5): a late answer of an older read never changes the page, and one polling loop never
// becomes two. Pure: the timers and the reads are injected, so `node --test` drives them with fakes.

export interface Latest {
  /** Starts a read; the returned function says whether it is still the newest one (ask it after every await) */
  begin(): () => boolean;
  /** The running read is no longer wanted (another chat, the page left, signed out) */
  cancel(): void;
}

export function createLatest(): Latest {
  let seq = 0;
  return {
    begin() {
      const mine = ++seq;
      return () => mine === seq;
    },
    cancel() {
      seq += 1;
    },
  };
}

export interface PollerEnv<T> {
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  ms: number;
  read(id: number): Promise<T>;
  /** Is `id` still what the page shows? Asked before and after every read; false ends the loop */
  wanted(id: number): boolean;
  /** An answer arrived: true = read again after `ms` */
  got(id: number, answer: T): boolean;
  /** A read failed: true = try again after `ms` */
  failed(id: number, error: unknown): boolean;
}

export interface Poller {
  /** Reads `id` now and then every `ms`; does nothing while a loop runs */
  start(id: number): void;
  stop(): void;
  active(): boolean;
}

/** One polling loop at a time. `stop` cannot take back a request on its way, so its answer or error is dropped by its number */
export function createPoller<T>(env: PollerEnv<T>): Poller {
  const loops = createLatest();
  let on = false;
  let timer: unknown = null;
  const stop = (): void => {
    on = false;
    loops.cancel();
    if (timer != null) env.clearTimer(timer);
    timer = null;
  };
  const tick = async (id: number, mine: () => boolean): Promise<void> => {
    timer = null;
    if (!mine()) return;
    if (!env.wanted(id)) {
      stop();
      return;
    }
    let act: () => boolean;
    try {
      const answer = await env.read(id);
      act = () => env.got(id, answer);
    } catch (e) {
      act = () => env.failed(id, e);
    }
    if (!mine()) return;
    const again = env.wanted(id) && act();
    // `act` may have stopped this loop, or started another one
    if (!mine()) return;
    if (again) timer = env.setTimer(() => void tick(id, mine), env.ms);
    else stop();
  };
  return {
    start(id) {
      if (on) return;
      on = true;
      void tick(id, loops.begin());
    },
    stop,
    active: () => on,
  };
}
