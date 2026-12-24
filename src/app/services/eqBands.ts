/** What the equaliser is made of. */

/**
 * The sixteen bands, low to high.
 *
 * The fourteen peaking centres are the ISO 1/3-octave preferred series taken
 * every other step, so they are the numbers printed on real hardware rather
 * than ones we invented — 2/3 of an octave apart.
 *
 * **The two shelves are cornered at the band edge, not at a centre.** A shelf's
 * `frequency` is the middle of its transition, so a lowshelf cornered at 20 Hz
 * only reaches full gain somewhere below 15 Hz and its fader does nothing you
 * can hear. Cornering it at √(20 × 31.5) ≈ 25 Hz puts the whole shelf under the
 * first peaking band, which is the range it is meant to own. Likewise
 * √(12500 × 20000) ≈ 15.8 kHz at the top, but that one is cornered a little lower
 * still: so close to the end of what a sample rate can hold there is not much slope
 * left for it to be drawn on.
 */
export const EQ_BANDS: readonly EqBand[] = [
  { label: '25', hz: 25, type: 'lowshelf', settled: 14 },
  { label: '31', hz: 31.5, type: 'peaking' },
  { label: '50', hz: 50, type: 'peaking' },
  { label: '80', hz: 80, type: 'peaking' },
  { label: '125', hz: 125, type: 'peaking' },
  { label: '200', hz: 200, type: 'peaking' },
  { label: '315', hz: 315, type: 'peaking' },
  { label: '500', hz: 500, type: 'peaking' },
  { label: '800', hz: 800, type: 'peaking' },
  { label: '1.2k', hz: 1250, type: 'peaking' },
  { label: '2k', hz: 2000, type: 'peaking' },
  { label: '3.1k', hz: 3150, type: 'peaking' },
  { label: '5k', hz: 5000, type: 'peaking' },
  { label: '8k', hz: 8000, type: 'peaking' },
  { label: '12k', hz: 12500, type: 'peaking' },
  { label: '16k', hz: 15800, type: 'highshelf', corner: 14_500, settled: 20_000 },
]

/**
 * Filter width, shared by every peaking band. Ignored on the two shelves — the
 * spec does not use `Q` for `lowshelf`/`highshelf`, so setting it there would
 * only suggest it did something.
 *
 * The width-matched value for a 2/3-octave band is `√(2^N)/(2^N−1)` ≈ 2.15, but
 * that is the right Q for a band working alone, and leaves a dip between two that
 * were moved together. 1 overlaps on purpose, so that a line of faders is a line one
 * hears; what neighbours then add to each other is taken off by `filterGainsFor`.
 */
export const BAND_Q = 1

/**
 * How close to Nyquist a band centre may sit.
 *
 * 15.8 kHz is comfortable at 44.1 kHz, but a device that opens at 22.05 kHz
 * would make it plainly invalid. The *label* never changes — only the
 * coefficient is clamped.
 */
const NYQUIST_MARGIN = 0.45

/** One band: what the fader says, what the node gets, and how it filters. */
export interface EqBand {
  readonly label: string
  readonly hz:    number
  readonly type:  BiquadFilterType

  /** Where the filter is, if not at `hz`, which is where it is on the graph. */
  readonly corner?: number

  /** Where it is as high as it was set. Halfway up is what a shelf is at its corner. */
  readonly settled?: number
}

/** Where a band's filter really is, at a given rate. */
export const centreOf = ({ hz, corner = hz }: EqBand, sampleRate: number): number =>
  Math.min(corner, sampleRate * NYQUIST_MARGIN)
