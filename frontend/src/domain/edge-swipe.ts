// Pure gesture math for the iOS app-made edge swipe (installed mode only). No DOM, no timers.

/** Horizontal start zone in viewport pixels, inclusive on both ends. */
export interface Zone {
  min: number
  max: number
}

/** Width of the grab strip next to the zone's left boundary. */
export const EDGE_PX = 24
/** Movement before the touch is claimed or released. */
export const DECIDE_PX = 8
export const COMMIT_RATIO = 0.35
export const COMMIT_VELOCITY = 0.5
export const COMMIT_MIN_DX = 32
export const VELOCITY_WINDOW_MS = 80
export const CANCEL_MS = 180
export const MAX_SCALE = 1.01

/** Zone starting at `left` (0 for full-width pages, the dialog / pane left for wide layouts). */
export function zoneAt(left: number, insetL = 0): Zone {
  const l = Math.max(left, 0)
  return { min: l, max: l + EDGE_PX + Math.max(insetL, 0) }
}

/** Zone for pages whose `#main` may be offset from the viewport edge: `<= max(mainLeft, 0) + 24 + insetL`. */
export function mainZone(mainLeft: number, insetL = 0): Zone {
  return { min: 0, max: Math.max(mainLeft, 0) + EDGE_PX + Math.max(insetL, 0) }
}

export function startOk(x: number, zone: Zone, scale = 1, touches = 1): boolean {
  if (touches !== 1 || scale > MAX_SCALE) return false
  return x >= zone.min && x <= zone.max
}

export type Verdict = 'wait' | 'claim' | 'release'

/**
 * Decide the touch after the first movement. Uses `cancelable` only (never `defaultPrevented`):
 * a non-cancelable move cannot be claimed, so it is released for the rest of the touch.
 */
export function classify(dx: number, dy: number, cancelable: boolean): Verdict {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (Math.max(ax, ay) < DECIDE_PX) return 'wait'
  if (dx >= DECIDE_PX && dx >= 1.5 * ay && cancelable) return 'claim'
  return 'release'
}

export interface Sample {
  x: number
  t: number
}

/** Rightward velocity (px/ms) over the last 80 ms of samples (oldest first). */
export function velocity(samples: readonly Sample[]): number {
  if (samples.length < 2) return 0
  const last = samples[samples.length - 1]!
  let first = last
  for (let i = samples.length - 2; i >= 0; i--) {
    const s = samples[i]!
    if (last.t - s.t > VELOCITY_WINDOW_MS) break
    first = s
  }
  const dt = last.t - first.t
  return dt > 0 ? (last.x - first.x) / dt : 0
}

/** Commit by distance (>= 35 % of the width) or by a fast flick (>= 0.5 px/ms and at least 32 px). */
export function shouldCommit(dx: number, v: number, width: number): boolean {
  if (width <= 0 || dx <= 0) return false
  return dx / width >= COMMIT_RATIO || (v >= COMMIT_VELOCITY && dx >= COMMIT_MIN_DX)
}

/** Duration of the finishing slide to 100 %: clamp((width - dx) / max(v, 1.2), 120, 260) ms. */
export function commitMs(width: number, dx: number, v: number): number {
  const ms = Math.max(width - dx, 0) / Math.max(v, 1.2)
  return Math.min(260, Math.max(120, ms))
}

export function progress(dx: number, width: number): number {
  if (width <= 0) return 0
  return Math.min(1, Math.max(0, dx / width))
}

export interface Parallax {
  /** Under-layer offset, percent of its width (-30 -> 0). */
  underPct: number
  /** Dim overlay opacity over the under-layer (0.12 -> 0). */
  dim: number
  /** Backdrop opacity factor for dialog targets (1 -> 0). */
  backdrop: number
}

export function parallax(p: number): Parallax {
  const q = Math.min(1, Math.max(0, p))
  return { underPct: 30 * (q - 1), dim: 0.12 * (1 - q), backdrop: 1 - q }
}
