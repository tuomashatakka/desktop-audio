/**
 * The analyzer against music whose answers are known, because it is written
 * here: a chord progression with a drum on every beat, synthesised sample by
 * sample.
 */
import { describe, expect, it } from 'vitest'
import { analyzeFeatures, FeatureExtractor } from '../../../src/app/services/harmony'
import { createSpectra } from '../../../src/app/services/harmony/fft'
import { Resampler } from '../../../src/app/services/harmony/signal'
import type { TrackAnalysis } from '../../../src/app/services/types'


const C4 = 261.6256

/** Semitones above C for each chord's notes, root first. */
const CHORDS: Record<string, readonly number[]> = {
  C:  [ 0, 4, 7 ],
  G:  [ 7, 11, 14 ],
  Am: [ 9, 12, 16 ],
  F:  [ 5, 9, 12 ],
  Dm: [ 2, 5, 9 ],
  E7: [ 4, 8, 11, 14 ],
}

interface Song {
  readonly bpm:          number
  readonly progression:  readonly string[]
  readonly bars:         number
  readonly sampleRate?:  number
  readonly transpose?:   number
  readonly beatsPerBar?: number
}

/** One chord per bar: three harmonics a note, a bass on the root, and a kick. */
function synthesise ({ bpm, progression, bars, sampleRate = 44100, transpose = 0, beatsPerBar = 4 }: Song): Float32Array {
  const beatLength = 60 / bpm
  const length     = Math.floor(bars * beatsPerBar * beatLength * sampleRate)
  let noise        = 1

  return Float32Array.from({ length }, (_, i) => {
    const time     = i / sampleRate
    const beat     = time / beatLength
    const bar      = Math.floor(beat / beatsPerBar)
    const intoBeat = beat % 1 * beatLength
    const intoBar  = beat % beatsPerBar * beatLength
    const notes    = CHORDS[progression[bar % progression.length]!]!
    const tone     = (semitones: number, octave: number) =>
      2 * Math.PI * C4 * 2 ** ((semitones + transpose) / 12 + octave) * time

    let sample = 0.25 * Math.sin(tone(notes[0]!, -2)) * Math.exp(-intoBar)
    for (const note of notes)
      for (const harmonic of [ 1, 2, 3 ])
        sample += 0.12 / harmonic ** 1.5 * Math.sin(tone(note, 0) * harmonic) * Math.exp(-intoBar * 0.6)

    noise = noise * 16807 % 2147483647

    const isDownbeat = beat % beatsPerBar < 1
    const kick       = Math.sin(2 * Math.PI * 60 * intoBeat) * Math.exp(-intoBeat * 30) * (isDownbeat ? 0.9 : 0.45)
    const snare      = (noise / 1073741823.5 - 1) * Math.exp(-intoBeat * 60) * 0.12
    return sample + kick + snare
  })
}

function analyze (song: Song): TrackAnalysis {
  const sampleRate = song.sampleRate ?? 44100
  const samples    = synthesise(song)
  const extractor  = new FeatureExtractor(sampleRate)

  // In blocks, as a decoder would hand it over.
  for (let i = 0; i < samples.length; i += 1152)
    extractor.push(samples.subarray(i, i + 1152))

  return analyzeFeatures(extractor.finish(), samples.length / sampleRate, performance.now())
}

/** The chord sounding in the middle of each bar. */
function chordPerBar ({ chords }: TrackAnalysis, { bpm, bars, beatsPerBar = 4 }: Song): string[] {
  const barLength = 60 / bpm * beatsPerBar

  return Array.from({ length: bars }, (_, bar) => {
    const time = (bar + 0.5) * barLength
    return chords.find(chord =>
      time >= chord.start && time < chord.end)?.label ?? '—'
  })
}

describe('spectra', () => {
  it('finds a tone in the right bin of each of the two frames', () => {
    const { transform } = createSpectra(1024)
    const tone          = (cycles: number) =>
      Float32Array.from({ length: 1024 }, (_, i) =>
        Math.sin(2 * Math.PI * cycles * i / 1024))
    const peakOf = (spectrum: Float32Array) =>
      spectrum.indexOf(Math.max(...spectrum))

    const [ first, second ] = transform(tone(40), tone(170))
    expect(peakOf(first)).toBe(40)
    expect(peakOf(second)).toBe(170)
  })
})

describe('Resampler', () => {
  it('keeps a tone at its pitch across a fractional ratio, in blocks', () => {
    const resampler = new Resampler(48000, 11025)
    const source    = Float32Array.from({ length: 48000 }, (_, i) =>
      Math.sin(2 * Math.PI * 440 * i / 48000))

    const out: number[] = []
    for (let i = 0; i < source.length; i += 1000)
      out.push(...resampler.push(source.subarray(i, i + 1000)))

    const crossings = out.filter((value, i) =>
      i > 0 && value >= 0 && out[i - 1]! < 0).length

    expect(out.length).toBeGreaterThan(10_950)
    expect(crossings).toBeGreaterThan(434)
    expect(crossings).toBeLessThan(442)
  })
})

describe('the built-in analyzer', () => {
  const pop: Song = { bpm: 120, progression: [ 'C', 'G', 'Am', 'F' ], bars: 16 }

  it('hears a pop progression: chords, key, tempo and bars', () => {
    const result = analyze(pop)

    expect(result.tempo.bpm).toBeGreaterThan(118.5)
    expect(result.tempo.bpm).toBeLessThan(121.5)
    expect(result.key.label).toBe('C major')
    expect(chordPerBar(result, pop).slice(1, -1)).toEqual(
      Array.from({ length: 16 }, (_, i) =>
        pop.progression[i % 4]).slice(1, -1))

    // Downbeats land where the bars start, give or take a frame's width.
    const downbeats = result.beats.filter(beat =>
      beat.downbeat)
    expect(downbeats.length).toBeGreaterThan(12)
    for (const { time } of downbeats.slice(1, -1))
      expect(Math.abs(time / 2 - Math.round(time / 2)) * 2).toBeLessThan(0.08)
  })

  it('names a minor key, and spells its chords with flats where they belong', () => {
    const song: Song = { bpm: 92, progression: [ 'Am', 'F', 'Dm', 'E7' ], bars: 16, transpose: 3 }
    const result     = analyze(song)

    expect(result.key.label).toBe('C minor')
    expect(chordPerBar(result, song).slice(4, 8)).toEqual([ 'Cm', 'A♭', 'Fm', 'G7' ])
    expect(result.tempo.bpm).toBeGreaterThan(90)
    expect(result.tempo.bpm).toBeLessThan(94)
  })

  it('is not thrown by the sample rate, or a recording a quarter-tone flat', () => {
    const song: Song = { ...pop, sampleRate: 48000, transpose: -0.3 }
    const result     = analyze(song)

    expect(result.key.label).toBe('C major')
    expect(chordPerBar(result, song).slice(4, 8)).toEqual([ 'C', 'G', 'Am', 'F' ])
  })

  it('counts a waltz in three', () => {
    const result = analyze({ ...pop, bpm: 132, beatsPerBar: 3, bars: 24 })

    expect(Math.max(...result.beats.map(beat =>
      beat.beat))).toBe(2)
  })

  it('has nothing to say about silence', () => {
    const extractor = new FeatureExtractor(44100)
    extractor.push(new Float32Array(44100 * 5))

    const result = analyzeFeatures(extractor.finish(), 5, performance.now())

    expect(result.chords).toEqual([])
    expect(result.beats).toEqual([])
    expect(result.key.scale).toBe('unknown')
  })
})
