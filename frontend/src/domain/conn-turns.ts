// AI settings: the tests of one connection run one after another. ai-service tests a connection once at a time and refuses a
// second test meanwhile (409 `ai.busy`), so choosing the models of several features in a row waits here instead of failing.
// Pure, so `node --test` drives it.

export interface Turns {
  /** Runs `job` after every earlier one of the same connection (however they ended); null when `clear` came first */
  run<T>(connectionId: number, job: () => Promise<T>): Promise<T | null>;
  /** Signed out: a job that still waits never runs */
  clear(): void;
}

export function createTurns(): Turns {
  const last = new Map<number, Promise<unknown>>();
  let round = 0;
  return {
    async run<T>(connectionId: number, job: () => Promise<T>): Promise<T | null> {
      const mine = round;
      const before = last.get(connectionId);
      const go = async (): Promise<T | null> => {
        if (before) await before.catch(() => undefined);
        return mine === round ? job() : null;
      };
      const turn = go();
      last.set(connectionId, turn);
      try {
        return await turn;
      } finally {
        if (last.get(connectionId) === turn) last.delete(connectionId);
      }
    },
    clear() {
      round += 1;
      last.clear();
    },
  };
}
