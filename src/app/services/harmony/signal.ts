/** Getting decoded audio into the shape the analysis wants, as it streams in. */

/** Taps each side of centre; enough to keep what folds back well below the music. */
const HALF_TAPS = 24

/** Sub-sample positions the filter is tabulated at. */
const PHASES = 64

/** Cut a little below the new Nyquist, so the filter's slope ends before it. */
const CUTOFF = 0.9

/**
 * Converts a stream to a fixed lower rate, whatever rate it arrives in.
 *
 * Every rate a file can have ends up as the same few kilohertz, so nothing
 * downstream has to know about sample rates — and a transform of the part of
 * the spectrum that carries harmony costs a quarter of what it would.
 */
export class Resampler {
  private readonly kernel: Float32Array
  private readonly ratio:  number
  private pending = new Float32Array(HALF_TAPS)
  private position = HALF_TAPS

  constructor (from: number, to: number) {
    this.ratio  = from / to
    this.kernel = new Float32Array(PHASES * HALF_TAPS * 2)

    const cutoff = CUTOFF * Math.min(1, to / from)

    for (let phase = 0; phase < PHASES; phase++)
      for (let tap = 0; tap < HALF_TAPS * 2; tap++) {
        const x      = tap - HALF_TAPS + 1 - phase / PHASES
        const sinc   = x === 0 ? 1 : Math.sin(Math.PI * x * cutoff) / (Math.PI * x * cutoff)
        const window = 0.5 + 0.5 * Math.cos(Math.PI * x / HALF_TAPS)

        this.kernel[phase * HALF_TAPS * 2 + tap] = Math.abs(x) < HALF_TAPS ? sinc * window * cutoff : 0
      }
  }

  /** Feed one block; get back whatever output it completes. */
  push (block: Float32Array): Float32Array {
    const input = new Float32Array(this.pending.length + block.length)
    input.set(this.pending)
    input.set(block, this.pending.length)

    const count  = Math.max(0, Math.ceil((input.length - HALF_TAPS - this.position) / this.ratio))
    const output = new Float32Array(count)

    for (let i = 0; i < count; i++) {
      const at     = this.position + i * this.ratio
      const centre = Math.floor(at)
      const row    = Math.floor((at - centre) * PHASES) * HALF_TAPS * 2

      let sum = 0
      for (let tap = 0; tap < HALF_TAPS * 2; tap++)
        sum += this.kernel[row + tap]! * input[centre - HALF_TAPS + 1 + tap]!
      output[i] = sum
    }

    // Keep the tail the next block's first outputs still reach back into.
    const next    = this.position + count * this.ratio
    const discard = Math.max(0, Math.min(input.length, Math.floor(next) - HALF_TAPS))
    this.pending  = input.slice(discard)
    this.position = next - discard
    return output
  }
}

/** Cuts a stream into overlapping frames, handed over two at a time. */
export class Framer {
  private buffer: Float32Array
  private filled = 0

  constructor (
    private readonly size: number,
    private readonly hop: number,
    private readonly onPair: (first: Float32Array, second: Float32Array) => void
  ) {
    this.buffer = new Float32Array(size * 4)
  }

  push (samples: Float32Array): void {
    if (this.filled + samples.length > this.buffer.length) {
      const larger = new Float32Array((this.filled + samples.length) * 2)
      larger.set(this.buffer.subarray(0, this.filled))
      this.buffer = larger
    }
    this.buffer.set(samples, this.filled)
    this.filled += samples.length

    let start = 0
    for (; start + this.hop + this.size <= this.filled; start += this.hop * 2)
      this.onPair(
        this.buffer.subarray(start, start + this.size),
        this.buffer.subarray(start + this.hop, start + this.hop + this.size)
      )

    this.buffer.copyWithin(0, start, this.filled)
    this.filled -= start
  }
}
