/**
 * Chords and key, from the pitch classes heard over each beat.
 *
 * Every beat is compared with a template per chord — which notes it is made of
 * — and the sequence is then chosen as a whole (Viterbi), because a chord that
 * lasts is far likelier than one that flickers for a single beat.
 */
import type { ChordSegment, KeyEstimate } from '../types'
import { BINS_PER_SEMITONE, CHROMA_BINS, chromaTime } from './features'
import type { Features } from './features'


const SEMITONES = 12

const SHARPS = [ 'C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B' ] as const
const FLATS  = [ 'C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B' ] as const

/** Major keys written with flats; a minor key goes with its relative major. */
const FLAT_KEYS: ReadonlySet<number> = new Set([ 5, 10, 3, 8, 1 ])

const QUALITIES: readonly ChordQuality[] = [
  { suffix: '', notes: [ 0, 4, 7 ], penalty: 0 },
  { suffix: 'm', notes: [ 0, 3, 7 ], penalty: 0 },
  { suffix: '7', notes: [ 0, 4, 7, 10 ], penalty: 0.045 },
  { suffix: 'm7', notes: [ 0, 3, 7, 10 ], penalty: 0.045 },
  { suffix: 'maj7', notes: [ 0, 4, 7, 11 ], penalty: 0.055 },
  { suffix: 'dim', notes: [ 0, 3, 6 ], penalty: 0.08 },
  { suffix: 'sus4', notes: [ 0, 5, 7 ], penalty: 0.08 },
]

/** How much the bass sitting on the root counts for. It is what tells Am7 from C6. */
const BASS_WEIGHT = 0.2

/** Cost of changing chord between two beats, on the scale of the similarities. */
const CHANGE_COST = 0.14

/** Below this similarity to anything, or this level, no chord is sounding. */
const NO_CHORD_SCORE = 0.55
const SILENCE        = 0.05

/** Beats are the natural unit; without any, this many seconds stand in for one. */
const FALLBACK_BEAT_S = 0.5

/**
 * How strongly each degree of the scale belongs to a key — Krumhansl and
 * Kessler's probe-tone ratings.
 */
const MAJOR_PROFILE = [ 6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88 ]
const MINOR_PROFILE = [ 6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17 ]

const TEMPLATES: readonly ChordTemplate[] = QUALITIES.flatMap(quality =>
  Array.from({ length: SEMITONES }, (_, root) => {
    const vector = new Float32Array(SEMITONES)
    for (const note of quality.notes)
      vector[(root + note) % SEMITONES] = 1
    return { root, quality, vector: normalized(vector) }
  }))

/** The state after the last template: nothing worth naming. */
const NO_CHORD = TEMPLATES.length

interface ChordQuality {
  readonly suffix: string
  readonly notes:  readonly number[]

  /** What it costs to call something this. Rarer and fussier chords cost more. */
  readonly penalty: number
}

/** One beat's worth of harmony: how much of each pitch class, overall and in the bass. */
export interface HarmonyBeat {
  readonly start:  number
  readonly end:    number
  readonly chroma: Float32Array
  readonly bass:   Float32Array

  /** Loudness against the track's own, 0–1. */
  readonly level: number
}

interface ChordTemplate {
  readonly root:    number
  readonly quality: ChordQuality
  readonly vector:  Float32Array
}

function normalized (vector: Float32Array): Float32Array {
  const length = Math.hypot(...vector)
  return length > 0
    ? vector.map(value =>
      value / length)
    : vector
}

/** Folds fine bins into twelve pitch classes, undoing the recording's tuning. */
function foldInto (target: Float32Array, frame: Float32Array, tuning: number): void {
  const shift = Math.round(tuning * BINS_PER_SEMITONE)

  for (let bin = 0; bin < CHROMA_BINS; bin++) {
    const semitone = Math.round((bin - shift) / BINS_PER_SEMITONE)
    target[(semitone % SEMITONES + SEMITONES) % SEMITONES]! += frame[bin]!
  }
}

/** Averages the pitch measurements between each pair of `boundaries`. */
export function harmonyBetween (features: Features, boundaries: readonly number[]): readonly HarmonyBeat[] {
  const { chroma, bass, tuning } = features
  const beats: HarmonyBeat[]     = []
  let frame                      = 0

  for (const [ i, start ] of boundaries.slice(0, -1).entries()) {
    const end      = boundaries[i + 1]!
    const notes    = new Float32Array(SEMITONES)
    const low      = new Float32Array(SEMITONES)
    const firstOne = frame

    while (frame < chroma.length && chromaTime(frame) < end) {
      if (chromaTime(frame) >= start) {
        foldInto(notes, chroma[frame]!, tuning)
        foldInto(low, bass[frame]!, tuning)
      }
      frame++
    }

    const level = notes.reduce((sum, value) =>
      sum + value, 0) / Math.max(1, frame - firstOne)
    beats.push({ start, end, chroma: normalized(notes), bass: normalized(low), level })
  }

  const loudest = beats.reduce((max, beat) =>
    Math.max(max, beat.level), 1e-6)
  return beats.map(beat =>
    ({ ...beat, level: beat.level / loudest }))
}

const similarity = (a: Float32Array, b: Float32Array): number =>
  a.reduce((sum, value, i) =>
    sum + value * b[i]!, 0)

/** How different each beat's harmony is from the one before it, 0–1. */
export function harmonicChange (beats: readonly HarmonyBeat[]): readonly number[] {
  return beats.map((beat, i) =>
    i === 0 ? 0 : 1 - similarity(beat.chroma, beats[i - 1]!.chroma))
}

/** Pearson correlation of a chroma vector with a key profile rotated to `tonic`. */
function keyFit (chroma: Float32Array, profile: readonly number[], tonic: number): number {
  const rotated  = chroma.map((_, i) =>
    chroma[(i + tonic) % SEMITONES]!)
  const mean     = rotated.reduce((a, b) =>
    a + b, 0) / SEMITONES
  const expected = profile.reduce((a, b) =>
    a + b, 0) / SEMITONES

  let cross = 0
  let heard = 0
  let ideal = 0
  for (const [ i, value ] of rotated.entries()) {
    cross += (value - mean) * (profile[i]! - expected)
    heard += (value - mean) ** 2
    ideal += (profile[i]! - expected) ** 2
  }
  return heard > 0 ? cross / Math.sqrt(heard * ideal) : 0
}

/** Whether a key's notes are named with flats. */
const usesFlats = (tonic: number, isMinor: boolean) =>
  FLAT_KEYS.has(isMinor ? (tonic + 3) % SEMITONES : tonic)

export function estimateKey (beats: readonly HarmonyBeat[]): KeyEstimate {
  const total = new Float32Array(SEMITONES)
  for (const { chroma, start, end, level } of beats)
    for (const [ i, value ] of chroma.entries())
      total[i]! += value * (end - start) * level

  const candidates = Array.from({ length: SEMITONES * 2 }, (_, i) => {
    const isMinor = i >= SEMITONES
    const tonic   = i % SEMITONES
    return { isMinor, tonic, fit: keyFit(total, isMinor ? MINOR_PROFILE : MAJOR_PROFILE, tonic) }
  }).sort((a, b) =>
    b.fit - a.fit)

  const [ best, runnerUp ] = candidates
  if (!best || best.fit <= 0)
    return { tonic: 'C', scale: 'unknown', label: 'Unknown', confidence: 0 }

  const tonic = (usesFlats(best.tonic, best.isMinor) ? FLATS : SHARPS)[best.tonic]!
  const scale = best.isMinor ? 'minor' : 'major'

  return {
    tonic,
    scale,
    label:      `${tonic} ${scale}`,
    confidence: Math.max(0, Math.min(1, best.fit * 0.6 + (best.fit - (runnerUp?.fit ?? 0)) * 4)),
  }
}

function scoreBeat ({ chroma, bass, level }: HarmonyBeat): Float32Array {
  const scores = new Float32Array(NO_CHORD + 1)

  for (const [ i, { root, quality, vector }] of TEMPLATES.entries())
    scores[i] = similarity(chroma, vector) + BASS_WEIGHT * bass[root]! - quality.penalty
  scores[NO_CHORD] = level < SILENCE ? 2 : NO_CHORD_SCORE
  return scores
}

/** The likeliest state at every beat, taking the cost of changing into account. */
function decode (beats: readonly HarmonyBeat[]): readonly number[] {
  const origins: Int16Array[] = []
  let totals                  = new Float32Array(NO_CHORD + 1)

  for (const beat of beats) {
    // Every change costs the same, so the best place to change *from* is the
    // best state overall — no need to try all of them against all of them.
    const leader = totals.indexOf(totals.reduce((a, b) =>
      Math.max(a, b), -Infinity))
    const origin = new Int16Array(NO_CHORD + 1)
    const scores = scoreBeat(beat)

    totals = totals.map((stay, state) => {
      const move    = totals[leader]! - CHANGE_COST
      origin[state] = stay >= move ? state : leader
      return Math.max(stay, move) + scores[state]!
    })
    origins.push(origin)
  }

  const path: number[] = []
  let state            = totals.indexOf(totals.reduce((a, b) =>
    Math.max(a, b), -Infinity))
  for (const origin of origins.reverse()) {
    path.push(state)
    state = origin[state]!
  }
  return path.reverse()
}

/** Chord regions for a whole track, named the way `key` would spell them. */
export function detectChords (beats: readonly HarmonyBeat[], key: KeyEstimate): readonly ChordSegment[] {
  const names = key.label.includes('♭') || key.label.startsWith('F ') ||
    key.scale === 'minor' && [ 'D', 'G', 'C', 'F' ].includes(key.tonic)
    ? FLATS
    : SHARPS
  const states                   = decode(beats)
  const segments: ChordSegment[] = []

  for (const [ i, state ] of states.entries()) {
    const beat     = beats[i]!
    const previous = segments.at(-1)

    if (state === NO_CHORD)
      continue

    const { root, quality, vector } = TEMPLATES[state]!
    const label                     = names[root]! + quality.suffix

    if (previous?.label === label && previous.end === beat.start)
      segments[segments.length - 1] = { ...previous, end: beat.end }
    else
      segments.push({
        label,
        start:      beat.start,
        end:        beat.end,
        confidence: Math.max(0, Math.min(1, similarity(beat.chroma, vector))),
        notes:      quality.notes.map(note =>
          60 + root + note),
      })
  }

  return segments
}

/** Where one chord may give way to another: every beat, and the track's edges. */
export function chordBoundaries (beatTimes: readonly number[], duration: number): readonly number[] {
  if (beatTimes.length < 2)
    return Array.from({ length: Math.ceil(duration / FALLBACK_BEAT_S) + 1 }, (_, i) =>
      Math.min(duration, i * FALLBACK_BEAT_S))

  return [ ...beatTimes[0]! > 0 ? [ 0 ] : [], ...beatTimes, duration ]
}
