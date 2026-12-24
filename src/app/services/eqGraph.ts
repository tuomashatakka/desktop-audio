/** The sheet the equaliser's curve is drawn on: pitch across, decibels up. */
import { DSP_RANGES } from './dspChain'
import { axisPosition } from './eqResponse'


export const VIEW_W = 1000
export const VIEW_H = 260

/** The audible decade span the axis covers. */
export const MIN_HZ = 20
export const MAX_HZ = 20_000

/** Vertical breathing room, so a band at the limit is not welded to the edge. */
const PAD = 18

/** Where 0 dB is, and how far from it a band at its limit. */
export const HALF  = VIEW_H / 2
export const SCALE = HALF - PAD

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max)

export const xOf = (hz: number): number =>
  axisPosition(hz, MIN_HZ, MAX_HZ) * VIEW_W

/** dB → y, with 0 dB on the centre line. */
export const gainY = (db: number): number =>
  clamp(HALF - db / DSP_RANGES.eqGain.max * SCALE, 0, VIEW_H)
