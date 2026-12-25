import { act, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  AnalysisReadout, chordAt, firstAfter, meterOf,
} from '../../../src/app/components/composite/AnalysisReadout'
import { usePlaybackEngine } from '../../../src/app/contexts'
import type { TrackAnalysisState } from '../../../src/app/hooks/useTrackAnalysis'
import type { PlaybackEngine } from '../../../src/app/services/playback/engine'
import type { BeatMarker, ChordSegment, TrackAnalysis } from '../../../src/app/services/types'
import { renderWithProviders } from '../../helpers/renderWithProviders'


const chords: readonly ChordSegment[] = [
  { start: 0, end: 5, label: 'Am', confidence: 0.8, notes: [ 57, 60, 64 ]},
  { start: 5, end: 10, label: 'F', confidence: 0.8, notes: [ 53, 57, 60 ]},
  { start: 10, end: 20, label: 'C', confidence: 0.8, notes: [ 48, 52, 55 ]},
]

const analysis: TrackAnalysis = {
  version:  1,
  duration: 20,
  tempo:    { bpm: 119.99, confidence: 0.9 },
  key:      { tonic: 'A', scale: 'minor', label: 'A minor', confidence: 0.8 },
  beats:    [],
  chords,
  warnings: [],
}

const READY: TrackAnalysisState = {
  analysis,
  status:     'ready',
  error:      null,
  progress:   null,
  startedAt:  null,
  estimateMs: null,
}

interface Options {
  readonly open?:  boolean
  readonly at?:    number
  readonly state?: Partial<TrackAnalysisState>
}

/** `count` beats in `meter`-beat bars, as the resolver reports them. */
function beatGrid (count: number, meter: number): BeatMarker[] {
  return Array.from({ length: count }, (_, i) => ({
    time:     i * 0.5,
    strength: 1,
    source:   'beat' as const,
    downbeat: i % meter === 0,
    bar:      Math.floor(i / meter),
    beat:     i % meter,
  }))
}

function renderReadout ({ open = true, at = 6, state }: Options = {}) {
  let engine: PlaybackEngine | null = null

  function Probe () {
    engine = usePlaybackEngine()
    return null
  }

  const view = renderWithProviders(
    <>
      <Probe />
      <AnalysisReadout showChord showKey open={ open } state={{ ...READY, ...state }} />
    </>
  )
  const seek = (time: number) =>
    act(() =>
      engine?.seek(time))

  seek(at)
  return { ...view, seek }
}

const textsOf = (container: Element, selector: string) =>
  Array.from(container.querySelectorAll(selector), element =>
    element.textContent)

describe('chordAt', () => {
  it('finds the chord sounding at a moment', () => {
    expect(chordAt(chords, 6)).toBe(1)
  })

  it('is exclusive at the upper bound, so a boundary belongs to one chord', () => {
    expect(chordAt(chords, 5)).toBe(1)
    expect(chordAt(chords, 4.999)).toBe(0)
  })

  it('reports no chord before the first and past the last', () => {
    expect(chordAt([{ ...chords[0]!, start: 2, end: 5 }], 0)).toBe(-1)
    expect(chordAt(chords, 25)).toBe(-1)
  })
})

describe('firstAfter', () => {
  it('finds what is coming when nothing is sounding yet', () => {
    expect(firstAfter([{ ...chords[0]!, start: 2, end: 5 }], 0)).toBe(0)
  })

  it('reports none once every chord has started', () => {
    expect(firstAfter(chords, 25)).toBe(-1)
  })
})

describe('meterOf', () => {
  it('reads the meter off the beat numbering', () => {
    expect(meterOf(beatGrid(16, 4))).toBe(4)
    expect(meterOf(beatGrid(12, 3))).toBe(3)
    expect(meterOf(beatGrid(14, 7))).toBe(7)
  })

  // Too few beats is a failed detection, not a short song.
  it('refuses a grid too short to be sure about', () => {
    expect(meterOf(beatGrid(4, 4))).toBeNull()
    expect(meterOf([])).toBeNull()
  })

  // A meter outside 2-12 is the resolver having lost the downbeat.
  it('refuses an implausible meter', () => {
    expect(meterOf(beatGrid(40, 20))).toBeNull()
    expect(meterOf(beatGrid(16, 1))).toBeNull()
  })
})

describe('AnalysisReadout', () => {
  it('stays out of the accessibility tree until the analysis view is open', () => {
    renderReadout({ open: false })
    expect(screen.queryByRole('region', { name: 'Audio analysis' })).toBeNull()
  })

  it('reads out the key, the tempo, and the meter when the beats carry one', () => {
    const { container, unmount } = renderReadout()
    expect(textsOf(container, '.readout-label')).toEqual([ 'Chord', 'Key', 'Tempo' ])
    expect(screen.getByText('A minor')).toBeInTheDocument()
    expect(screen.getByText(/120\.0/)).toBeInTheDocument()
    unmount()

    const metered = renderReadout({ state: { analysis: { ...analysis, beats: beatGrid(16, 4) }}})
    expect(textsOf(metered.container, '.track-meta .readout-label')).toEqual([ 'Key', 'Tempo', 'Meter' ])
    expect(metered.container.querySelector('.track-meta')).toHaveTextContent('4/4')
  })

  it('leaves out a tempo there is none of', () => {
    const { container } = renderReadout({ state: { analysis: { ...analysis, tempo: { bpm: 0, confidence: 0 }}}})
    expect(textsOf(container, '.track-meta .readout-label')).toEqual([ 'Key' ])
  })

  it('has the sounding chord first, and no more than two that follow', () => {
    const more                = [ ...chords, { ...chords[0]!, start: 20, end: 30, label: 'G' }]
    const { container, seek } = renderReadout({ at: 1, state: { analysis: { ...analysis, chords: more }}})
    expect(textsOf(container, '.chord')).toEqual([ 'Am', 'F', 'C' ])
    expect(container.querySelector('[aria-current]')).toHaveTextContent('Am')

    // The one that is next becomes the current one, rather than another in its place.
    const next = container.querySelectorAll('.chord')[1]
    seek(6)
    expect(container.querySelector('[aria-current]')).toBe(next)
    expect(textsOf(container, '.chord')).toEqual([ 'F', 'C', 'G' ])

    seek(25)
    expect(textsOf(container, '.chord')).toEqual([ 'G' ])
  })

  it('shows what is coming before the first of them', () => {
    const later         = chords.slice(1)
    const { container } = renderReadout({ at: 1, state: { analysis: { ...analysis, chords: later }}})
    expect(textsOf(container, '.chord')).toEqual([ '—', 'F', 'C' ])
  })

  it('shows how far along it is', () => {
    renderReadout({ state: { analysis: null, status: 'loading', progress: 0.4, startedAt: Date.now() }})
    expect(screen.getByRole('progressbar', { name: 'Analysing audio' })).toHaveAttribute('value', '0.4')
  })

  it('says so when the analysis could not be resolved', () => {
    renderReadout({ state: { analysis: null, status: 'error', error: 'the audio is empty' }})
    expect(screen.getByRole('status')).toHaveTextContent(/the audio is empty/)
  })

  it('says which chord is sounding, and not which are coming', () => {
    const { seek } = renderReadout({ at: 1 })
    expect(screen.getByRole('status')).toHaveTextContent(/^Am$/)
    seek(6)
    expect(screen.getByRole('status')).toHaveTextContent(/^F$/)
  })
})
