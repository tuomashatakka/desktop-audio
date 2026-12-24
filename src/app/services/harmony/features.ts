/**
 * What the analysis hears: which pitch classes are sounding, and when things
 * are struck.
 *
 * Both are measured while the audio streams past and are tiny next to it, so an
 * hour-long mix is analysed without ever being in memory.
 */
import { createSpectra } from './fft'
import { Framer, Resampler } from './signal'


/** Everything is analysed at this rate; harmony lives well below its Nyquist. */
const ANALYSIS_RATE = 11025

/** Long frames for pitch: 2.7 Hz per bin tells neighbouring bass notes apart. */
const PITCH_FRAME = 4096
const PITCH_HOP   = 1024

/** Short ones for rhythm, where what matters is *when*. */
const ONSET_FRAME = 512
const ONSET_HOP   = 128

/** The range chords are voiced in, and the part of it that carries the root. */
const MIN_PITCH_HZ = 55
const MAX_PITCH_HZ = 2000
const MAX_BASS_HZ  = 220

/** Three bins to a semitone, so a recording tuned off A440 can be put right. */
export const BINS_PER_SEMITONE = 3
export const CHROMA_BINS       = 12 * BINS_PER_SEMITONE

const C1_HZ = 32.7032

/** Peaks quieter than this, next to the frame's loudest, are not notes. */
const PEAK_FLOOR = 0.02

/**
 * A note rings at multiples of itself, so a peak is also evidence for the notes
 * it could be a harmonic of — fading, because each is less likely than the last.
 */
const HARMONICS      = 4
const HARMONIC_DECAY = 0.55

/** Log compression for the onset curve: how loud matters less than how sudden. */
const ONSET_GAIN = 40

/** Bins of the onset transform that a kick drum lives in. */
const LOW_BAND_BINS = 8

/** Measurements of one track, in order. */
export interface Features {

  /** {@link CHROMA_BINS} values per frame, whole range and bass alone. */
  readonly chroma:         readonly Float32Array[]
  readonly bass:           readonly Float32Array[]
  readonly chromaInterval: number

  /** How suddenly the sound changed, per short frame; and in the lows only. */
  readonly onsets:        readonly number[]
  readonly lowOnsets:     readonly number[]
  readonly onsetInterval: number

  /** How far off A440 the recording is, in semitones (−0.5…0.5). */
  readonly tuning: number
}

export class FeatureExtractor {
  private readonly resampler:   Resampler
  private readonly pitchFrames: Framer
  private readonly onsetFrames: Framer

  private readonly chroma:    Float32Array[] = []
  private readonly bass:      Float32Array[] = []
  private readonly onsets:    number[] = []
  private readonly lowOnsets: number[] = []

  private previous = new Float32Array(ONSET_FRAME / 2)

  /** Peaks' distances from the nearest semitone, summed as vectors on a circle. */
  private tuningX = 0
  private tuningY = 0

  constructor (sampleRate: number) {
    const pitch = createSpectra(PITCH_FRAME)
    const onset = createSpectra(ONSET_FRAME)

    this.resampler   = new Resampler(sampleRate, ANALYSIS_RATE)
    this.pitchFrames = new Framer(PITCH_FRAME, PITCH_HOP, (first, second) => {
      for (const spectrum of pitch.transform(first, second))
        this.addPitch(spectrum)
    })
    this.onsetFrames = new Framer(ONSET_FRAME, ONSET_HOP, (first, second) => {
      for (const spectrum of onset.transform(first, second))
        this.addOnset(spectrum)
    })
  }

  private addPitch (spectrum: Float32Array): void {
    const chroma  = new Float32Array(CHROMA_BINS)
    const bass    = new Float32Array(CHROMA_BINS)
    const binHz   = ANALYSIS_RATE / PITCH_FRAME
    const from    = Math.ceil(MIN_PITCH_HZ / binHz)
    const to      = Math.floor(MAX_PITCH_HZ / binHz)
    const loudest = spectrum.subarray(from, to).reduce((a, b) =>
      Math.max(a, b), 0)

    for (let k = from; k < to; k++) {
      const level = spectrum[k]!
      if (level < loudest * PEAK_FLOOR || level <= spectrum[k - 1]! || level < spectrum[k + 1]!)
        continue

      const [ position, height ] = refinePeak(spectrum, k)
      const hz                   = position * binHz
      const weight               = Math.sqrt(height)
      const semitones            = 12 * Math.log2(hz / C1_HZ)
      const angle                = 2 * Math.PI * semitones

      this.tuningX += weight * Math.cos(angle)
      this.tuningY += weight * Math.sin(angle)

      for (let harmonic = 1, share = weight; harmonic <= HARMONICS; harmonic++, share *= HARMONIC_DECAY) {
        const bin = Math.round((semitones - 12 * Math.log2(harmonic)) * BINS_PER_SEMITONE)
        chroma[(bin % CHROMA_BINS + CHROMA_BINS) % CHROMA_BINS]! += share
      }
      if (hz < MAX_BASS_HZ)
        bass[Math.round(semitones * BINS_PER_SEMITONE) % CHROMA_BINS]! += weight
    }

    this.chroma.push(chroma)
    this.bass.push(bass)
  }

  private addOnset (spectrum: Float32Array): void {
    let flux = 0
    let low  = 0

    for (let k = 1; k < spectrum.length; k++) {
      const level = Math.log1p(ONSET_GAIN * spectrum[k]!)
      const rise  = Math.max(0, level - this.previous[k]!)

      this.previous[k] = level
      flux += rise
      if (k <= LOW_BAND_BINS)
        low += rise
    }

    this.onsets.push(flux)
    this.lowOnsets.push(low)
  }

  push (samples: Float32Array): void {
    const resampled = this.resampler.push(samples)
    this.pitchFrames.push(resampled)
    this.onsetFrames.push(resampled)
  }

  finish (): Features {
    return {
      chroma:         this.chroma,
      bass:           this.bass,
      chromaInterval: PITCH_HOP / ANALYSIS_RATE,
      onsets:         this.onsets,
      lowOnsets:      this.lowOnsets,
      onsetInterval:  ONSET_HOP / ANALYSIS_RATE,
      tuning:         Math.atan2(this.tuningY, this.tuningX) / (2 * Math.PI),
    }
  }
}

/** Exact frequency and height of the peak at bin `k`, from a parabola through it. */
function refinePeak (spectrum: Float32Array, k: number): readonly [ position: number, height: number ] {
  const [ left, centre, right ] = [ spectrum[k - 1]!, spectrum[k]!, spectrum[k + 1]! ]
  const curvature               = left - 2 * centre + right
  const offset                  = curvature === 0 ? 0 : (left - right) / (2 * curvature)

  return [ k + offset, centre - (left - right) * offset / 4 ]
}

/** When a chroma frame is centred, in seconds. */
export const chromaTime = (frame: number): number =>
  (frame * PITCH_HOP + PITCH_FRAME / 2) / ANALYSIS_RATE

/** When an onset frame is centred, in seconds. */
export const onsetTime = (frame: number): number =>
  (frame * ONSET_HOP + ONSET_FRAME / 2) / ANALYSIS_RATE
