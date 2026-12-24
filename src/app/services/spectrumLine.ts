/**
 * A spectrum as a line over pitch rather than over frequency.
 *
 * An FFT is linear and such an axis is not: at the bottom of it one bin is as wide as an
 * octave, and at the top an octave is a thousand of them. So low down the line goes from one
 * bin to the next, high up it goes by the loudest of those there are to each point — skipping
 * between them would make a comb of it — and then neither end is allowed any corners.
 */

/** How far along the line, in points, a point is evened out over. About a sixth of an octave. */
const REACH = 4

/** A bell, the points' own weight in the middle. */
const BELL = Float32Array.from({ length: REACH * 2 + 1 }, (_, i) =>
  Math.exp(-(((i - REACH) / (REACH / 2)) ** 2) / 2))

const BELL_SUM = BELL.reduce((sum, weight) =>
  sum + weight, 0)

/** What there is of the FFT for one point of the line, in bins. */
interface Slice {
  readonly at:    number
  readonly start: number
  readonly end:   number
}

export class SpectrumLine {
  private readonly slices: readonly Slice[]
  private readonly rough:  Float32Array
  private readonly line:   Float32Array

  /** @param points The frequencies to have a level at, from the lowest. */
  constructor (points: readonly number[], binHz: number, binCount: number) {
    const last  = binCount - 1
    const binAt = (hz: number) =>
      Math.max(0, Math.min(last, hz / binHz))

    this.slices = points.map((hz, i) =>
      ({
        at:    binAt(hz),
        start: Math.ceil(binAt(((points[i - 1] ?? hz) + hz) / 2)),
        end:   Math.floor(binAt(((points[i + 1] ?? hz) + hz) / 2)),
      }))
    this.rough = new Float32Array(points.length)
    this.line  = new Float32Array(points.length)
  }

  /** @returns The level at each point, from 0 to 1. The same array every time. */
  read (bins: Uint8Array): Float32Array {
    for (const [ i, slice ] of this.slices.entries())
      this.rough[i] = levelOf(slice, bins) / 255

    // Beyond either end it goes on as it ends.
    const { rough, line } = this
    const last            = rough.length - 1
    for (let i = 0; i <= last; i++) {
      let sum = 0
      for (let k = -REACH; k <= REACH; k++)
        sum += rough[Math.max(0, Math.min(last, i + k))]! * BELL[k + REACH]!
      line[i] = sum / BELL_SUM
    }
    return line
  }
}

function levelOf ({ at, start, end }: Slice, bins: Uint8Array): number {
  let peak = 0
  for (let bin = start; bin <= end; bin++)
    peak = Math.max(peak, bins[bin] ?? 0)
  if (end > start)
    return peak

  const low  = Math.floor(at)
  const way  = at - low
  const from = bins[low] ?? 0
  const to   = bins[low + 1] ?? from
  return from + (to - from) * way * way * (3 - 2 * way)
}
