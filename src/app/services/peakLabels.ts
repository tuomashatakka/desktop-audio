/**
 * Which notes to name over the spectrum, and where to put the names.
 *
 * A label outlives the tick that found it. Showing whatever was loudest at this
 * instant meant a note dropping out of the top three vanished at once and the
 * readout flickered; held for a couple of seconds and fading, the row reads as
 * what has been sounding.
 */
import { findPeaks, formatHz, frequencyToPitch } from '../utils/pitch'
import { bandOf, project, VIEW_W } from './waterfall'


/** Peaks named at once. More than this and the readout is a wall of chips. */
const PEAK_LIMIT = 3

/** Labels held at once; the least recently heard are dropped first. */
const LABEL_LIMIT = 5

/** How long a name stays after it was last heard, fading the whole while. */
const LIFETIME_MS = 2400

/** Closer together than this, in view units, and two names would touch. */
const MIN_GAP = 110

export interface PeakLabel {
  readonly note: string
  readonly hz:   string

  /** Position along the view, 0–{@link VIEW_W}. */
  readonly x: number

  /** `1` when just heard, `0` when about to go. */
  readonly fade: number
}

interface Heard extends Omit<PeakLabel, 'fade'> {
  readonly at: number
}

export class PeakLabels {
  private readonly heard = new Map<string, Heard>()

  constructor (private readonly sampleRate: number, private readonly fftSize: number) {}

  /** Take in a spectrum and return the names to show, left to right. */
  update (bins: Uint8Array, now: number): readonly PeakLabel[] {
    for (const { hz } of findPeaks(bins, this.sampleRate, this.fftSize, PEAK_LIMIT)) {
      const note = frequencyToPitch(hz)?.label ?? formatHz(hz)
      // On the ridge the note belongs to, or the name would drift off it.
      this.heard.set(note, { note, hz: formatHz(hz), x: project(0, bandOf(hz), 0).x, at: now })
    }

    for (const [ note, { at }] of this.heard)
      if (now - at > LIFETIME_MS)
        this.heard.delete(note)

    return spread([ ...this.heard.values() ]
      .toSorted((a, b) =>
        b.at - a.at)
      .slice(0, LABEL_LIMIT)
      .map(({ at, ...label }) =>
        ({ ...label, fade: 1 - (now - at) / LIFETIME_MS })))
  }
}

/**
 * Nudge names apart along the row, left to right, then pull the tail back
 * inside the right edge. Never up or down: height already means age here.
 */
function spread (labels: readonly PeakLabel[]): readonly PeakLabel[] {
  let previous = -Infinity
  let ceiling  = VIEW_W

  return labels
    .toSorted((a, b) =>
      a.x - b.x)
    .map(label => {
      previous = Math.max(label.x, previous + MIN_GAP)
      return { ...label, x: previous }
    })
    .toReversed()
    .map(label => {
      const x = Math.min(label.x, ceiling)
      ceiling = x - MIN_GAP
      return { ...label, x }
    })
    .toReversed()
}
