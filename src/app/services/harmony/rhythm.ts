/**
 * Tempo and beats, from the onset curve.
 *
 * After Ellis, *Beat Tracking by Dynamic Programming* (2007): find the tempo
 * whose period the curve best repeats at, then the sequence of beats that sits
 * on strong onsets while keeping close to that period. It follows a drummer who
 * drifts, which a fixed grid would not.
 */
import type { BeatMarker, TempoEstimate } from '../types'
import { onsetTime } from './features'
import type { Features } from './features'


const MIN_BPM = 50
const MAX_BPM = 210

/** Listeners tap near two beats a second; this is how strongly to assume it. */
const PREFERRED_BPM   = 118
const PREFERENCE_BASE = 0.85

/** How much a beat may stray from the period before a strong onset is not worth it. */
const TIGHTNESS = 100

/** Seconds of context the onset curve is measured against. */
const NORMALIZE_S = 3

/** Bars longer than this many beats are not considered. */
const METERS = [ 4, 3 ] as const

/** Four-four is so much more common that three has to win clearly. */
const TRIPLE_MARGIN = 1.15

export interface Rhythm {
  readonly tempo: TempoEstimate
  readonly beats: readonly BeatMarker[]
}

/** The curve with its local average taken out, so quiet passages count too. */
function normalize (curve: readonly number[], interval: number): Float32Array {
  const reach = Math.round(NORMALIZE_S / interval / 2)
  const sums  = new Float64Array(curve.length + 1)
  for (const [ i, value ] of curve.entries())
    sums[i + 1] = sums[i]! + value

  const out = Float32Array.from(curve, (value, i) => {
    const from = Math.max(0, i - reach)
    const to   = Math.min(curve.length, i + reach)
    return Math.max(0, value - (sums[to]! - sums[from]!) / (to - from))
  })

  const power = Math.sqrt(out.reduce((sum, value) =>
    sum + value * value, 0) / Math.max(1, out.length))
  return power > 0
    ? out.map(value =>
      value / power)
    : out
}

/** How well the curve lines up with itself `lag` frames later. */
function autocorrelation (curve: Float32Array, lag: number): number {
  const whole = Math.floor(lag)
  const part  = lag - whole
  let sum     = 0

  for (let i = 0; i + whole + 1 < curve.length; i++)
    sum += curve[i]! * (curve[i + whole]! * (1 - part) + curve[i + whole + 1]! * part)
  return sum / Math.max(1, curve.length - whole)
}

/** Beat period in onset frames, and how sure of it we are. */
function findPeriod (curve: Float32Array, interval: number): readonly [ period: number, confidence: number ] {
  const shortest = 60 / MAX_BPM / interval
  const longest  = 60 / MIN_BPM / interval
  const strength = autocorrelation(curve, 0) || 1

  const score = (lag: number) => {
    const octaves = Math.log2(60 / (lag * interval) / PREFERRED_BPM)

    // A true beat also repeats at two and four times its period; half of one
    // does not, which is what settles most octave ambiguities.
    const repeats = autocorrelation(curve, lag) +
      0.5 * autocorrelation(curve, lag * 2) +
      0.25 * autocorrelation(curve, lag * 4)
    return repeats * Math.exp(-0.5 * (octaves / PREFERENCE_BASE) ** 2)
  }

  let best      = shortest
  let bestScore = -Infinity
  for (let lag = Math.floor(shortest); lag <= longest; lag++) {
    const value = score(lag)
    if (value > bestScore)
      [ best, bestScore ] = [ lag, value ]
  }

  // Eight periods away the same peak is eight times easier to place.
  const precise = (lag: number) =>
    autocorrelation(curve, lag * 4) + autocorrelation(curve, lag * 8)
  let refined      = best
  let refinedScore = -Infinity
  for (let lag = best - 1; lag <= best + 1; lag += 0.02) {
    const value = precise(lag)
    if (value > refinedScore)
      [ refined, refinedScore ] = [ lag, value ]
  }

  return [ refined, Math.max(0, Math.min(1, autocorrelation(curve, best) / strength * 1.5)) ]
}

/** The best-scoring chain of beats through the whole curve, as frame indices. */
function trackBeats (curve: Float32Array, period: number): readonly number[] {
  const score  = Float64Array.from(curve)
  const source = new Int32Array(curve.length).fill(-1)
  const near   = Math.round(period / 2)
  const far    = Math.round(period * 2)

  for (let i = near; i < curve.length; i++) {
    let best     = 0
    let bestFrom = -1

    for (let from = Math.max(0, i - far); from <= i - near; from++) {
      const value = score[from]! - TIGHTNESS * Math.log((i - from) / period) ** 2
      if (value > best)
        [ best, bestFrom ] = [ value, from ]
    }

    score[i]!  += best
    source[i]   = bestFrom
  }

  // The last beat is the best end within the final two periods.
  let last = Math.max(0, curve.length - far)
  for (let i = last; i < curve.length; i++)
    if (score[i]! > score[last]!)
      last = i

  const beats: number[] = []
  for (let i = last; i >= 0; i = source[i]!)
    beats.push(i)
  return beats.reverse()
}

/** Loudest onset within a hair of `frame` — a beat rarely lands on the exact one. */
function strengthAt (curve: ArrayLike<number>, frame: number): number {
  return Math.max(curve[frame - 1] ?? 0, curve[frame] ?? 0, curve[frame + 1] ?? 0)
}

/**
 * Which beat of the bar each beat is.
 *
 * Bars start where the low drum lands and where the harmony moves, so the
 * phase that collects the most of both is the downbeat.
 */
function findBars (accents: readonly number[]): readonly [ meter: number, phase: number ] {
  const average = (meter: number, phase: number) => {
    const downbeats = accents.filter((_, i) =>
      i % meter === phase)
    return downbeats.reduce((sum, accent) =>
      sum + accent, 0) / Math.max(1, downbeats.length)
  }

  const [ duple, triple ] = METERS.map(meter =>
    Array.from({ length: meter }, (_, phase) =>
      ({ meter, phase, score: average(meter, phase) }))
      .sort((a, b) =>
        b.score - a.score)[0]!)

  const winner = triple!.score > duple!.score * TRIPLE_MARGIN ? triple! : duple!
  return [ winner.meter, winner.phase ]
}

/**
 * @param harmonicChange How much the harmony moves on arriving at each beat,
 *   given the beats' times. Asked for once the beats are known.
 */
export function analyzeRhythm (
  { onsets, lowOnsets, onsetInterval }: Features,
  harmonicChange: (times: readonly number[]) => readonly number[]
): Rhythm {
  const curve                  = normalize(onsets, onsetInterval)
  const [ period, confidence ] = findPeriod(curve, onsetInterval)

  if (curve.length < period * 8 || confidence === 0)
    return { tempo: { bpm: 0, confidence: 0 }, beats: []}

  const frames = trackBeats(curve, period)
  const times  = frames.map(onsetTime)
  const change = harmonicChange(times)
  const lows   = normalize(lowOnsets, onsetInterval)

  const [ meter, phase ] = findBars(frames.map((frame, i) =>
    strengthAt(lows, frame) + 4 * (change[i] ?? 0)))

  const peak = frames.reduce((max, frame) =>
    Math.max(max, strengthAt(curve, frame)), 1e-6)

  return {
    tempo: { bpm: 60 / (period * onsetInterval), confidence },
    beats: frames.map((frame, i) => {
      const beat = ((i - phase) % meter + meter) % meter

      return {
        time:     times[i]!,
        strength: strengthAt(curve, frame) / peak,
        source:   'beat',
        downbeat: beat === 0,
        bar:      Math.floor((i - phase) / meter) + (phase > 0 ? 1 : 0),
        beat,
      }
    }),
  }
}
