/** Curves for the equaliser to start from: those that come with the app, and how to tell one. */
import { DSP_RANGES, normalizeEqGains } from './dspChain'
import { EQ_BANDS } from './eqBands'


/** As they would be drawn by hand: at so many hertz, so many decibels, and a line in between. */
const SHAPES: Readonly<Record<string, Shape>> = {
  'Flat':            [],
  'Bass boost':      [[ 25, 7 ], [ 80, 6 ], [ 200, 2 ], [ 500, 0 ]],
  'Less bass':       [[ 25, -9 ], [ 80, -7 ], [ 200, -2 ], [ 500, 0 ]],
  'Treble boost':    [[ 1250, 0 ], [ 3150, 2 ], [ 8000, 5 ], [ 15_800, 6 ]],
  'Quiet listening': [[ 25, 7 ], [ 80, 5 ], [ 315, 0 ], [ 2000, 0 ], [ 8000, 3 ], [ 15_800, 5 ]],
  'Voices':          [[ 50, -10 ], [ 125, -4 ], [ 315, 0 ], [ 1250, 3 ], [ 3150, 4 ], [ 8000, 0 ], [ 15_800, -3 ]],
  'Small speakers':  [[ 31.5, -12 ], [ 80, 0 ], [ 125, 5 ], [ 315, 3 ], [ 800, 0 ], [ 3150, 1 ], [ 8000, 3 ]],
  'Warm':            [[ 50, 2 ], [ 200, 3 ], [ 800, 0 ], [ 3150, -2 ], [ 8000, -4 ], [ 15_800, -5 ]],
}

export const EQ_PRESETS: readonly EqPreset[] = Object.entries(SHAPES).map(([ name, shape ]) =>
  ({ name, gains: gainsOf(shape) }))

type Shape = readonly (readonly [ hz: number, decibels: number ])[]

export interface EqPreset {
  readonly name: string

  /** One for each of `EQ_BANDS`, in decibels. */
  readonly gains: readonly number[]
}

/** The height of the line at `hz`, which pitch is even along, and level beyond its ends. */
function heightAt (shape: Shape, hz: number): number {
  const next     = shape.findIndex(([ at ]) =>
    at >= hz)
  const after  = shape.at(next)
  const before = shape[next - 1] ?? after
  if (!before || !after)
    return 0

  const [ from, low ] = before
  const [ to, high ]  = after
  const way           = from === to ? 0 : Math.log(hz / from) / Math.log(to / from)
  return low + (high - low) * way
}

/**
 * What makes a curve is its shape: half of what it raises is taken off everywhere, so
 * that a record that is as loud as can be already has some room left to be raised in.
 */
function gainsOf (shape: Shape): readonly number[] {
  const heights  = EQ_BANDS.map(({ hz }) =>
    heightAt(shape, hz))
  const { step } = DSP_RANGES.eqGain
  const lowered  = Math.max(0, ...heights) / 2

  return normalizeEqGains(heights.map(height =>
    Math.round((height - lowered) / step) * step))
}

export function isSameCurve (a: readonly number[], b: readonly number[]): boolean {
  return a.every((gain, i) =>
    gain === b[i])
}

export const withoutPreset = (name: string) =>
  (presets: readonly EqPreset[]): readonly EqPreset[] =>
    presets.filter(preset =>
      preset.name !== name)

/** In the place of one that went by the same name, if there was one. */
export const withPreset = (preset: EqPreset) =>
  (presets: readonly EqPreset[]): readonly EqPreset[] =>
    [ ...withoutPreset(preset.name)(presets), preset ]
