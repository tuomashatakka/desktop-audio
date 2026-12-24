/**
 * The analyzer the app carries with it: chords, key, tempo and beats, computed
 * from decoded audio with nothing installed and nothing sent anywhere.
 */
import type { TrackAnalysis } from '../types'
import { chordBoundaries, detectChords, estimateKey, harmonicChange, harmonyBetween } from './chords'
import type { Features } from './features'
import { analyzeRhythm } from './rhythm'


export { FeatureExtractor } from './features'

/** Matches `ANALYSIS_VERSION` in `src/workers/analysis-schema.ts`. */
const RESULT_VERSION = 1

export function analyzeFeatures (features: Features, duration: number, startedAt: number): TrackAnalysis {
  const { tempo, beats } = analyzeRhythm(features, times =>
    harmonicChange(harmonyBetween(features, [ ...times, duration ])))

  const boundaries = chordBoundaries(beats.map(beat =>
    beat.time), duration)
  const harmony = harmonyBetween(features, boundaries)
  const key     = estimateKey(harmony)

  return {
    version:  RESULT_VERSION,
    duration,
    tempo,
    key,
    beats,
    chords:   detectChords(harmony, key),
    engine:   { audio: 'built-in', analysisSeconds: (performance.now() - startedAt) / 1000 },
    warnings: [],
  }
}
