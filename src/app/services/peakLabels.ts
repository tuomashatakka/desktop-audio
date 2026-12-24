/**
 * Which notes to name over the spectrum, and where to put the names.
 *
 * A label outlives the tick that found it. Showing whatever was loudest at this
 * instant meant a note dropping out of the top three vanished at once and the
 * readout flickered; held for a couple of seconds and fading, the names read as
 * what has been sounding.
 */
import { findPeaks, formatHz, frequencyToPitch } from '../utils/pitch'
import { bandOf, project } from './waterfall'


/** Peaks named at once. More than this and the readout is a wall of chips. */
const PEAK_LIMIT = 3

/** How long a name stays after it was last heard, fading the whole while. */
const LIFETIME_MS = 2400

/** Closer together than this, in view units, and two names would touch. */
const MIN_GAP = 110

export interface PeakLabel {
  readonly note: string
  readonly hz:   string

  /** The top of the ridge it names, in the waterfall's own space. */
  readonly x: number
  readonly y: number

  /** How many names are below this one already, where several would be in one place. */
  readonly lane: number

  /** `1` when just heard, `0` when about to go. */
  readonly fade: number
}

interface Heard extends Pick<PeakLabel, 'note' | 'hz'> {
  readonly band: number
  readonly at:   number
}

export class PeakLabels {
  private readonly heard = new Map<string, Heard>()

  constructor (private readonly sampleRate: number, private readonly fftSize: number) {}

  /**
   * Take in a spectrum and return the names to show, left to right.
   *
   * @param levelOf How high the newest slice is drawn at a band, 0–1.
   */
  update (bins: Uint8Array, now: number, levelOf: (band: number) => number = () => 0): readonly PeakLabel[] {
    for (const { hz } of findPeaks(bins, this.sampleRate, this.fftSize, PEAK_LIMIT)) {
      const note = frequencyToPitch(hz)?.label ?? formatHz(hz)
      this.heard.set(note, { note, hz: formatHz(hz), band: bandOf(hz), at: now })
    }

    for (const [ note, { at }] of this.heard)
      if (now - at > LIFETIME_MS)
        this.heard.delete(note)

    return stack([ ...this.heard.values() ]
      .toSorted((a, b) =>
        b.at - a.at)
      .slice(0, PEAK_LIMIT)
      .map(({ at, band, ...name }) =>
        ({ ...name, ...project(0, band, levelOf(band)), fade: 1 - (now - at) / LIFETIME_MS })))
  }
}

/** Names that would touch go one above the other, each in the lowest lane it has room in. */
function stack (labels: readonly Omit<PeakLabel, 'lane'>[]): readonly PeakLabel[] {
  const taken: number[] = []

  return labels
    .toSorted((a, b) =>
      a.x - b.x)
    .map(label => {
      const free  = taken.findIndex(x =>
        label.x - x >= MIN_GAP)
      const lane  = free === -1 ? taken.length : free
      taken[lane] = label.x
      return { ...label, lane }
    })
}
