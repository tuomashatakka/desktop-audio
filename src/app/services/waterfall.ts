/**
 * The spectrum waterfall's data and its geometry — everything about it except
 * the drawing.
 *
 * Frequency runs across, and time comes towards the viewer: the newest slice stands at
 * the back, and each older one lies wider and lower in front of it. Positions are in a
 * fixed {@link VIEW_W} × {@link VIEW_H} space for whoever draws it to scale.
 */

/** Frequency bands across the X axis. */
export const BANDS = 40

/** Time slices along the Z axis; slice 0 is the newest. */
export const HISTORY = 28

export const VIEW_W = 1200
export const VIEW_H = 560

/** The oldest slice is this much wider than the newest, and its peaks as much taller. */
const PERSPECTIVE = 0.8

/** How far a band at full level rises above its slice's baseline. */
const MAX_RISE = 150

/** Room above the newest slice for its peaks to rise into. */
const BACK_MARGIN = MAX_RISE

/** The mesh spans half the view at the back, and most of it at the front. */
const BACK_WIDTH = VIEW_W / 2

/** How much of the previous slice survives — smooths the FFT's jitter. */
const SMOOTHING = 0.55

/** A level that would not move a line by a visible amount. */
const SILENCE = 0.002

/**
 * The band edges are spaced logarithmically between these.
 *
 * Pitch is logarithmic — every octave doubles — so a linear axis is the wrong
 * shape for music: on one, everything from E2 to C7 lands in the leftmost tenth
 * and the rest is inaudible air.
 */
const MIN_HZ = 30
const MAX_HZ = 16_000
const SPAN   = Math.log2(MAX_HZ / MIN_HZ)

export interface Point {
  readonly x: number
  readonly y: number
}

export class Waterfall {
  // One flat buffer; `head` rotates through it instead of anything shifting.
  private readonly levels = new Float32Array(HISTORY * BANDS)
  private readonly edges: Uint16Array
  private head = 0

  /** @param binHz Width of one FFT bin. */
  constructor (binHz: number, binCount: number) {
    this.edges = bandEdges(binHz, binCount)
  }

  private indexOf (age: number, band: number): number {
    return (this.head + age) % HISTORY * BANDS + band
  }

  level (age: number, band: number): number {
    return this.levels[this.indexOf(age, band)] ?? 0
  }

  /** Add a slice at the back; the oldest one falls off the front. */
  push (bins: Uint8Array): void {
    this.head = (this.head + HISTORY - 1) % HISTORY

    for (let band = 0; band < BANDS; band++) {
      const start = this.edges[band] ?? 0
      // Low bands can be narrower than one bin; never read an empty range.
      const end   = Math.max(start + 1, this.edges[band + 1] ?? 0)

      // The loudest bin, not the mean: an average buries a lone strong partial
      // in the dead bins beside it, and the partials are the point.
      let peak = 0
      for (let bin = start; bin < end; bin++)
        peak = Math.max(peak, bins[bin] ?? 0)

      this.levels[this.indexOf(0, band)] = this.level(1, band) * SMOOTHING + peak / 255 * (1 - SMOOTHING)
    }
  }

  /** Whether every slice has died away, so another frame would look the same. */
  get quiet (): boolean {
    return this.levels.every(level =>
      level < SILENCE)
  }
}

const scaleOf = (age: number) =>
  1 + age / HISTORY * PERSPECTIVE

/** Older slices lie lower: towards the viewer is down. */
const baselineOf = (age: number) =>
  BACK_MARGIN + age / HISTORY * (VIEW_H - BACK_MARGIN)

/** Where `level` (0–1) of `band` is drawn in the slice of `age` steps ago. */
export function project (age: number, band: number, level: number): Point {
  const scale = scaleOf(age)

  return {
    x: VIEW_W / 2 + (band / (BANDS - 1) - 0.5) * BACK_WIDTH * scale,
    y: baselineOf(age) - level * MAX_RISE * scale,
  }
}

/** The band `hz` falls into; outside the axis is the nearest end of it. */
export function bandOf (hz: number): number {
  const position = Math.log2(hz / MIN_HZ) / SPAN
  return Math.max(0, Math.min(BANDS - 1, Math.floor(position * BANDS)))
}

/** The FFT bin each band starts at, and one more for where the last one ends. */
function bandEdges (binHz: number, binCount: number): Uint16Array {
  return Uint16Array.from({ length: BANDS + 1 }, (_, band) =>
    Math.min(binCount - 1, Math.round(MIN_HZ * 2 ** (SPAN * band / BANDS) / binHz)))
}
