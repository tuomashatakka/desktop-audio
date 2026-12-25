/**
 * The equaliser's magnitude response, in dB.
 *
 * The curve on screen has to be the curve the filters actually produce, not a
 * spline through the band gains: sixteen bands overlap heavily (see
 * `BAND_Q`), so what neighbours do adds up. All of them at +12 dB once played
 * +26. {@link filterGainsFor} works out what to ask of the filters for the sum of
 * them to be what was drawn, and with that the true curve is a smooth one too.
 *
 * So this evaluates the same biquads Chromium builds. The coefficient formulas
 * are the ones the Web Audio spec names for `peaking`, `lowshelf` and
 * `highshelf` — RBJ's cookbook, with the shelf slope `S` welded to 1, which is
 * what `BiquadFilterNode` uses and why `Q` is ignored on a shelf.
 *
 * Pure, and deliberately free of an `AudioContext`: `getFrequencyResponse()`
 * would give the same answer but only once a graph exists, which would make the
 * panel undrawable before playback and untestable in jsdom.
 */
import { BAND_Q, EQ_BANDS, centreOf, settledAt } from './eqBands'


const FLAT: Coefficients = { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 }

/** What Chromium opens an output at, where nobody says otherwise. */
const USUAL_RATE = 48_000

/**
 * What a filter does elsewhere is all but in proportion to its gain, in decibels. How much
 * all but is what this is for; each round leaves a tenth of what the last one was off by.
 */
const ROUNDS = 4

/** What a band that is not to do anything is taken to be like, to see what it would do. */
const PROBE_DB = 0.5

/** Biquad coefficients, already normalised by `a0`. */
interface Coefficients {
  readonly b0: number
  readonly b1: number
  readonly b2: number
  readonly a1: number
  readonly a2: number
}

function peaking (w0: number, gainDb: number, q: number): Coefficients {
  const a     = 10 ** (gainDb / 40)
  const alpha = Math.sin(w0) / (2 * q)
  const cos   = Math.cos(w0)
  const a0    = 1 + alpha / a

  return {
    b0: (1 + alpha * a) / a0,
    b1: -2 * cos / a0,
    b2: (1 - alpha * a) / a0,
    a1: -2 * cos / a0,
    a2: (1 - alpha / a) / a0,
  }
}

/**
 * `direction` is +1 for a low shelf and −1 for a high shelf: the two formulas
 * are the same expression with the sign of every `cos` term flipped.
 */
function shelf (w0: number, gainDb: number, direction: 1 | -1): Coefficients {
  const a            = 10 ** (gainDb / 40)
  const cos          = Math.cos(w0) * direction
  const alpha        = Math.sin(w0) / 2 * Math.SQRT2
  const twoSqrtAlpha = 2 * Math.sqrt(a) * alpha

  const a0 = a + 1 + (a - 1) * cos + twoSqrtAlpha

  return {
    b0: a * (a + 1 - (a - 1) * cos + twoSqrtAlpha) / a0,
    b1: 2 * a * (a - 1 - (a + 1) * cos) * direction / a0,
    b2: a * (a + 1 - (a - 1) * cos - twoSqrtAlpha) / a0,
    a1: -2 * (a - 1 + (a + 1) * cos) * direction / a0,
    a2: (a + 1 + (a - 1) * cos - twoSqrtAlpha) / a0,
  }
}

function coefficientsFor (index: number, gainDb: number, sampleRate: number): Coefficients {
  const band = EQ_BANDS[index]
  if (!band || gainDb === 0)
    return FLAT

  const w0 = 2 * Math.PI * centreOf(band, sampleRate) / sampleRate

  if (band.type === 'lowshelf')
    return shelf(w0, gainDb, 1)

  if (band.type === 'highshelf')
    return shelf(w0, gainDb, -1)

  return peaking(w0, gainDb, BAND_Q)
}

/** |H(e^jw)| in dB for one normalised biquad. */
function magnitudeDb (c: Coefficients, w: number): number {
  const cos1 = Math.cos(w)
  const sin1 = Math.sin(w)
  const cos2 = Math.cos(2 * w)
  const sin2 = Math.sin(2 * w)

  const numRe = c.b0 + c.b1 * cos1 + c.b2 * cos2
  const numIm = -(c.b1 * sin1 + c.b2 * sin2)
  const denRe = 1 + c.a1 * cos1 + c.a2 * cos2
  const denIm = -(c.a1 * sin1 + c.a2 * sin2)

  const num = Math.hypot(numRe, numIm)
  const den = Math.hypot(denRe, denIm)

  return den === 0 ? 0 : 20 * Math.log10(num / den)
}

/**
 * Total response of the cascade at each frequency, in dB.
 *
 * Filters in series multiply their magnitudes, so in dB they add — which is
 * why this is a sum and not a maximum.
 *
 * @param gains   One entry per {@link EQ_BANDS} band, in dB.
 * @param hz      The frequencies to evaluate, in Hz.
 * @param sampleRate Defaults to the rate Chromium opens an output at.
 */
export function eqResponseDb (
  gains: readonly number[],
  hz: readonly number[],
  sampleRate = USUAL_RATE
): Float32Array {
  const out = new Float32Array(hz.length)

  for (let band = 0; band < EQ_BANDS.length; band++) {
    const gain = gains[band] ?? 0
    if (gain === 0)
      continue

    const coefficients = coefficientsFor(band, gain, sampleRate)

    for (let i = 0; i < hz.length; i++)
      out[i] += magnitudeDb(coefficients, 2 * Math.PI * (hz[i] ?? 0) / sampleRate)
  }

  return out
}

/**
 * The gains to give the filters for the curve to go where it was drawn.
 *
 * @param drawn One height per {@link EQ_BANDS} band, in dB.
 */
export function filterGainsFor (drawn: readonly number[], sampleRate = USUAL_RATE): readonly number[] {
  if (drawn.every(height =>
    height === 0))
    return drawn

  // What is past the end of what the device can play is not a filter there is.
  const bands = EQ_BANDS.flatMap((band, i) =>
    centreOf(band, sampleRate) < (band.corner ?? band.hz) ? [] : [ i ])
  const wanted = bands.map(band =>
    drawn[band] ?? 0)
  const angles = bands.map(band =>
    Math.min(Math.PI, 2 * Math.PI * settledAt(EQ_BANDS[band]!) / sampleRate))

  let gains: readonly number[] = wanted
  for (let round = 0; round < ROUNDS; round++) {
    const reach = gains.map((gain, i) => {
      const probe = Math.abs(gain) < PROBE_DB ? PROBE_DB : gain
      const alone = coefficientsFor(bands[i]!, probe, sampleRate)
      return angles.map(angle =>
        magnitudeDb(alone, angle) / probe)
    })

    gains = solve(wanted.map((height, at) =>
      [ ...reach.map(band =>
        band[at] ?? 0), height ]))
  }
  return drawn.map((_, band) =>
    gains[bands.indexOf(band)] ?? 0)
}

/** Gaussian elimination, on rows that have the right-hand side as their last column. */
function solve (rows: number[][]): readonly number[] {
  const size = rows.length

  for (let column = 0; column < size; column++) {
    const pivot = rows.reduce((best, row, i) =>
      i > column && Math.abs(row[column]!) > Math.abs(rows[best]![column]!) ? i : best, column);
    [ rows[column], rows[pivot] ] = [ rows[pivot]!, rows[column]! ]

    for (const row of rows.slice(column + 1)) {
      const factor = row[column]! / rows[column]![column]!
      for (let i = column; i <= size; i++)
        row[i]! -= factor * rows[column]![i]!
    }
  }

  const solution = rows.map(() =>
    0)
  for (let i = size - 1; i >= 0; i--) {
    const row  = rows[i]!
    const rest = row.slice(i + 1, size).reduce((sum, value, k) =>
      sum + value * solution[i + 1 + k]!, 0)
    solution[i] = (row[size]! - rest) / row[i]!
  }
  return solution
}

/**
 * Where a frequency sits on a logarithmic axis, 0–1.
 *
 * Shared by the curve, the spectrum drawn under it and the pointer handler that
 * edits a band, so a drag lands on the band it appears to land on.
 */
export function axisPosition (value: number, min: number, max: number): number {
  return Math.log(value / min) / Math.log(max / min)
}

/** The inverse, for turning a pointer's x back into a frequency. */
export function axisFrequency (position: number, min: number, max: number): number {
  return min * (max / min) ** position
}
