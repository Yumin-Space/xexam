// How much time a quiz has used (v3.8). Pure: the callers pass what the two clocks of the browser say. Every look at the clocks
// (each second while the quiz is on screen, and whenever the page is hidden or shown) adds what passed since the look before:
//   · a practice and an untimed exam count only the time the page is on screen: a locked phone, another app or another tab in
//     front and a sleeping computer do not count;
//   · a timed exam goes on in the background, else its limit could be avoided by switching apps;
//   · the device's own clock may be corrected or set by hand: while the page is on screen the steady clock (performance.now)
//     decides, so a changed clock never gives time back or ends an exam at once.

export interface ClockLook {
  /** Date.now() and performance.now(), milliseconds */
  wall: number;
  steady: number;
  /** The page was not on screen from this look on */
  hidden: boolean;
}

/** The quiz looks at the clocks every second: a longer pause on screen means that the computer slept */
export const SLEEP_MS = 60_000;

/** The milliseconds that count between two looks */
export function usedMs(from: ClockLook, to: ClockLook, timed: boolean): number {
  const steady = Math.max(0, to.steady - from.steady);
  // In the background the steady clock may stand still (a sleeping phone); the wall clock never gives time back
  if (timed) return from.hidden ? Math.max(steady, to.wall - from.wall) : steady;
  return from.hidden || steady > SLEEP_MS ? 0 : steady;
}

/** The look that belongs to the wall time `t0`, taken from the last one (they are the same, or `t0` is a moment later) */
export function lookAt(last: ClockLook, t0: number): ClockLook {
  return { wall: t0, steady: last.steady + (t0 - last.wall), hidden: last.hidden };
}
