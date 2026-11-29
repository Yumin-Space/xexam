import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// Small expect() shim over node:assert (the project runs node:test, not vitest).
function expect(actual: unknown) {
  return {
    toBe: (want: unknown) => assert.equal(actual, want),
    toEqual: (want: unknown) => assert.deepEqual(actual, want),
    toBeCloseTo: (want: number, digits = 2) =>
      assert.ok(Math.abs((actual as number) - want) < 10 ** -digits / 2, `${String(actual)} is not close to ${want}`),
  };
}
import {
  classify, commitMs, mainZone, parallax, progress, shouldCommit, startOk, velocity, zoneAt,
} from './edge-swipe.ts'

describe('startOk', () => {
  it('uses insets and the main offset', () => {
    expect(startOk(24, mainZone(0))).toBe(true)
    expect(startOk(25, mainZone(0))).toBe(false)
    expect(startOk(50, mainZone(0, 26))).toBe(true)
    expect(startOk(51, mainZone(0, 26))).toBe(false)
    expect(startOk(100, mainZone(76))).toBe(true)
    expect(startOk(101, mainZone(76))).toBe(false)
    expect(mainZone(-10).max).toBe(24)
  })
  it('wide offsets', () => {
    const z = zoneAt(200)
    expect(startOk(199, z)).toBe(false)
    expect(startOk(200, z)).toBe(true)
    expect(startOk(224, z)).toBe(true)
    expect(startOk(225, z)).toBe(false)
  })
  it('rejects zoom and multi-touch', () => {
    expect(startOk(5, mainZone(0), 1.5)).toBe(false)
    expect(startOk(5, mainZone(0), 1.01)).toBe(true)
    expect(startOk(5, mainZone(0), 1, 2)).toBe(false)
  })
})

describe('classify', () => {
  it('waits under 8 px', () => expect(classify(5, 3, true)).toBe('wait'))
  it('claims a horizontal move', () => expect(classify(12, 4, true)).toBe('claim'))
  it('releases vertical-first', () => expect(classify(9, 10, true)).toBe('release'))
  it('releases a leftward move', () => expect(classify(-12, 0, true)).toBe('release'))
  it('releases a non-cancelable move', () => expect(classify(20, 0, false)).toBe('release'))
  it('boundary 1.5 ratio', () => {
    expect(classify(12, 8, true)).toBe('claim')
    expect(classify(11, 8, true)).toBe('release')
  })
})

describe('shouldCommit', () => {
  it('by distance', () => {
    expect(shouldCommit(140, 0, 400)).toBe(true)
    expect(shouldCommit(139, 0, 400)).toBe(false)
  })
  it('by velocity', () => {
    expect(shouldCommit(40, 0.6, 400)).toBe(true)
    expect(shouldCommit(31, 0.9, 400)).toBe(false)
    expect(shouldCommit(40, 0.4, 400)).toBe(false)
  })
  it('cancel on non-positive or bad width', () => {
    expect(shouldCommit(-50, 2, 400)).toBe(false)
    expect(shouldCommit(50, 2, 0)).toBe(false)
  })
})

describe('commitMs', () => {
  it('clamps', () => {
    expect(commitMs(400, 390, 5)).toBe(120)
    expect(commitMs(400, 50, 0)).toBe(260)
    expect(commitMs(400, 200, 1.2)).toBeCloseTo(166.67, 1)
    expect(commitMs(400, 500, 1)).toBe(120)
  })
})

describe('velocity', () => {
  it('uses the last 80 ms', () => {
    expect(velocity([{ x: 0, t: 0 }, { x: 10, t: 100 }, { x: 50, t: 140 }, { x: 90, t: 180 }])).toBeCloseTo(1, 5)
  })
  it('handles short input', () => {
    expect(velocity([])).toBe(0)
    expect(velocity([{ x: 1, t: 1 }])).toBe(0)
  })
})

describe('parallax / progress', () => {
  it('endpoints and clamp', () => {
    expect(parallax(0)).toEqual({ underPct: -30, dim: 0.12, backdrop: 1 })
    expect(parallax(1)).toEqual({ underPct: 0, dim: 0, backdrop: 0 })
    expect(parallax(2).dim).toBe(0)
    expect(parallax(0.5).underPct).toBeCloseTo(-15, 5)
  })
  it('progress', () => {
    expect(progress(100, 400)).toBe(0.25)
    expect(progress(500, 400)).toBe(1)
    expect(progress(-5, 400)).toBe(0)
    expect(progress(5, 0)).toBe(0)
  })
})
