/**
 * The track's resolved harmony, read as type under its own title: the chord that is
 * sounding, the two that follow it, and then the key and the tempo.
 *
 * Always mounted, shown by `data-open` — `display` is what animates it in and
 * out (`allow-discrete` + `@starting-style`, as everywhere else here), and an
 * unmounted element has nothing to animate.
 */
import { useEffect, useState } from 'react'
import type { TrackAnalysis, ChordSegment, BeatMarker } from '../../services/types'
import { useAudio, usePlaybackTime } from '../../contexts'
import type { TrackAnalysisState } from '../../hooks/useTrackAnalysis'


/** How many of the chords to come are shown. */
const COMING = 2

/** Between two of them, or before the first. */
const NO_CHORD = { start: -1, label: '—' }

/** How often the elapsed readout refreshes. A readout, not an animation. */
const PROGRESS_TICK_MS = 500

/** The bar never claims to be done before the result is actually in. */
const PROGRESS_CEILING = 0.95

interface ChordStripProps {
  readonly chords: readonly ChordSegment[]

  /** False in the footer bar's copy, which never shows this. */
  readonly animate: boolean
}

interface KeyTempoProps {
  readonly analysis: TrackAnalysis
}

interface AnalysisProgressProps extends Pick<TrackAnalysisState, 'progress' | 'startedAt' | 'estimateMs'> {

  /** False in the footer bar's copy, which never shows this. */
  readonly animate: boolean
}

interface AnalysisBodyProps {
  readonly state:     TrackAnalysisState
  readonly showChord: boolean
  readonly showKey:   boolean

  /**
   * Whether this copy of the readout is the one on screen.
   *
   * A *value*, not a branch: every element below is rendered either way, so
   * the `display` transition still has something to animate and the two copies
   * of the player still render identical markup. All it decides is which of
   * them owns the timers.
   */
  readonly animate: boolean
}

interface AnalysisReadoutProps extends Omit<AnalysisBodyProps, 'animate'> {

  /** True in the analysis view; the block is mounted either way. */
  readonly open: boolean
}

/** The index of the chord sounding at `time`, or `-1` between or before them. */
export function chordAt (chords: readonly ChordSegment[], time: number): number {
  return chords.findIndex(chord =>
    time >= chord.start && time < chord.end)
}

/**
 * The index of the first chord that has not started yet, or `-1`.
 *
 * Only used before the first chord and in the gaps between segments — once one
 * is sounding, the queue simply starts after it.
 */
export function firstAfter (chords: readonly ChordSegment[], time: number): number {
  return chords.findIndex(chord =>
    chord.start > time)
}

/**
 * Beats per bar, from the highest beat index the analyser reported.
 *
 * The resolver already numbers every beat within its bar (`BeatMarker.beat`),
 * so the meter is the maximum of that plus one — no second pass over the audio
 * and no guess. `null` when there is not enough to be sure: a handful of beats
 * is a failed detection rather than a short song, and a meter outside 2–12 is
 * the resolver having lost the downbeat. The caption simply drops the pair.
 */
export function meterOf (beats: readonly BeatMarker[]): number | null {
  if (beats.length < 8)
    return null

  const meter = beats.reduce((highest, marker) =>
    Math.max(highest, marker.beat), 0) + 1

  return meter >= 2 && meter <= 12 ? meter : null
}

/**
 * The chord that is sounding, and the ghosts of the next two.
 *
 * They are keyed by when they start, so that a chord that has come to be the current one
 * is that element still, and gives its new place away by changing colour in it.
 */
function ChordStrip ({ chords, animate }: ChordStripProps) {
  const time  = usePlaybackTime(animate)
  const index = chordAt(chords, time)
  const from  = index >= 0 ? index + 1 : firstAfter(chords, time)
  const strip = [ chords[index] ?? NO_CHORD, ...from < 0 ? [] : chords.slice(from, from + COMING) ]

  return <figure className='chord-strip'>
    <figcaption className='readout-label'>Chord</figcaption>
    {/* Said when it changes. The list itself only ever moves up by one. */}
    <p className='sr-only' role='status'>{strip[0]?.label}</p>

    <ol>
      {strip.map(({ start, label }, i) =>
        <li key={ start } className='chord' aria-current={ i === 0 || undefined }>{label}</li>
      )}
    </ol>
  </figure>
}

/**
 * `Key B minor`, `Tempo 87.5 bpm`, `Meter 4/4`, a line each.
 *
 * The tempo is the one being heard: slow the music down and it goes with it.
 *
 * The meter comes off the beat grid the resolver already produced. A clip too
 * short to have a beat has neither a tempo nor a meter, and a row nothing can be
 * said in is simply absent — see {@link meterOf}.
 */
function KeyTempo ({ analysis }: KeyTempoProps) {
  const { rate } = useAudio()
  const meter    = meterOf(analysis.beats)

  return <dl className='track-meta'>
    <div>
      <dt className='readout-label'>Key</dt>
      <dd>{analysis.key.label}</dd>
    </div>

    {analysis.tempo.bpm > 0 &&
      <div>
        <dt className='readout-label'>Tempo</dt>

        <dd>
          {(analysis.tempo.bpm * rate).toFixed(1)}
          {' '}
          <abbr title='beats per minute'>bpm</abbr>
        </dd>
      </div>
    }

    {meter !== null &&
      <div>
        <dt className='readout-label'>Meter</dt>
        <dd>{meter}/4</dd>
      </div>
    }
  </dl>
}

/** Seconds left, phrased for someone waiting rather than for a log. */
function remainingLabel (remainingMs: number | null): string {
  if (remainingMs === null)
    return 'Resolving chords, key and tempo…'

  return remainingMs > 0
    ? `Resolving chords, key and tempo — about ${Math.ceil(remainingMs / 1000)}s left`
    : 'Resolving chords, key and tempo — almost there'
}

/**
 * What the analyzer is doing, and roughly how much longer.
 *
 * A native `<progress>`, which gives both states for free: with a `value` it is
 * a bar, and without one it is the platform's own indeterminate spinner. The
 * built-in analyzer reports how far it has got; an external one says nothing
 * until it is done, so its bar runs on an estimate learned from past runs.
 *
 * It is deliberately not a live region. The bar reports itself to assistive
 * technology already, and a countdown that announced twice a second would be
 * unusable; the error state below is the one worth speaking.
 */
function AnalysisProgress ({ progress, startedAt, estimateMs, animate }: AnalysisProgressProps) {
  const [ elapsed, setElapsed ] = useState(0)
  const estimating              = animate && progress === null && startedAt !== null

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Owns an interval for as long as an analysis is running. Elapsed time is not derivable from a render.
  useEffect(() => {
    if (!estimating)
      return

    const read = () =>
      setElapsed(Date.now() - startedAt)

    read()

    const tick = setInterval(read, PROGRESS_TICK_MS)
    return () =>
      clearInterval(tick)
  }, [ startedAt, estimating ])

  const estimated = estimateMs ? Math.min(PROGRESS_CEILING, elapsed / estimateMs) : null
  const remaining = progress === null && estimateMs ? Math.max(0, estimateMs - elapsed) : null

  return <p className='analysis-status'>
    <progress
      className='analysis-progress'
      aria-label='Analysing audio'
      value={ progress ?? estimated ?? undefined }
      max={ 1 } />

    <span>{remainingLabel(remaining)}</span>
  </p>
}

function AnalysisBody ({ state, showChord, showKey, animate }: AnalysisBodyProps) {
  const { analysis, status, error } = state

  // The failure is shown, never swallowed. It arrives already phrased for a
  // reader, and a file no decoder can open is a fact about the file rather than
  // something that went wrong here, so it is stated plainly.
  if (status === 'error')
    return <p className='analysis-status' role='status'>
      No analysis: {error}
    </p>

  if (!analysis)
    return <AnalysisProgress
      progress={ state.progress }
      startedAt={ state.startedAt }
      estimateMs={ state.estimateMs }
      animate={ animate } />

  return <>
    {showChord && analysis.chords.length > 0 &&
      <ChordStrip chords={ analysis.chords } animate={ animate } />}

    {showKey && <KeyTempo analysis={ analysis } />}
  </>
}

export function AnalysisReadout ({ open, ...body }: AnalysisReadoutProps) {
  return <section
    className='analysis-readout'
    data-open={ open || undefined }
    aria-label='Audio analysis'
    aria-hidden={ open ? undefined : true }>
    {/* `open` is what decides who owns the timers, too — this block is mounted
        in the footer bar as well, where none of it is ever visible. */}
    <AnalysisBody animate={ open } { ...body } />
  </section>
}
