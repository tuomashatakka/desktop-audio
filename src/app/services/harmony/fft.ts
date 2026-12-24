/**
 * An in-place radix-2 FFT, with its tables built once per size.
 *
 * Music is real-valued and a complex transform is not, so half of every
 * transform would be redundant. {@link createSpectra} uses the other half: two
 * frames go in as one complex signal and come out as two spectra.
 */

/** Magnitudes of two real frames, transformed together. */
export interface Spectra {
  readonly size: number

  /**
   * Transform `first` and `second`, both windowed here. The arrays handed back
   * are reused by the next call.
   */
  readonly transform: (first: Float32Array, second: Float32Array) => readonly [ Float32Array, Float32Array ]
}

/** Bit-reversed index for every position of a power-of-two transform. */
function reversedIndices (size: number): Uint32Array {
  const bits = Math.log2(size)

  return Uint32Array.from({ length: size }, (_, i) => {
    let reversed = 0
    for (let bit = 0; bit < bits; bit++)
      reversed = reversed << 1 | i >> bit & 1
    return reversed
  })
}

export function createSpectra (size: number): Spectra {
  const half     = size / 2
  const reversed = reversedIndices(size)
  const cos      = Float64Array.from({ length: half }, (_, i) =>
    Math.cos(2 * Math.PI * i / size))
  const sin = Float64Array.from({ length: half }, (_, i) =>
    Math.sin(2 * Math.PI * i / size))

  /** Hann: the usual trade between a narrow peak and quiet skirts. */
  const window = Float64Array.from({ length: size }, (_, i) =>
    0.5 - 0.5 * Math.cos(2 * Math.PI * i / size))

  const re     = new Float64Array(size)
  const im     = new Float64Array(size)
  const first  = new Float32Array(half)
  const second = new Float32Array(half)

  const run = () => {
    for (let length = 2; length <= size; length *= 2) {
      const reach  = length / 2
      const stride = size / length

      for (let start = 0; start < size; start += length)
        for (let i = 0; i < reach; i++) {
          const a   = start + i
          const b   = a + reach
          const c   = cos[i * stride]!
          const s   = sin[i * stride]!
          const re2 = re[b]! * c + im[b]! * s
          const im2 = im[b]! * c - re[b]! * s

          re[b] = re[a]! - re2
          im[b] = im[a]! - im2
          re[a]! += re2
          im[a]! += im2
        }
    }
  }

  return {
    size,
    transform: (a, b) => {
      for (let i = 0; i < size; i++) {
        const target = reversed[i]!
        re[target]   = a[i]! * window[i]!
        im[target]   = b[i]! * window[i]!
      }

      run()

      // The spectrum of a real signal is conjugate-symmetric, which is what
      // lets the two that were summed be told apart again.
      for (let k = 0; k < half; k++) {
        const mirror = (size - k) % size
        const reSum  = re[k]! + re[mirror]!
        const reDiff = re[k]! - re[mirror]!
        const imSum  = im[k]! + im[mirror]!
        const imDiff = im[k]! - im[mirror]!

        first[k]  = Math.hypot(reSum, imDiff) / 2
        second[k] = Math.hypot(imSum, reDiff) / 2
      }
      return [ first, second ]
    },
  }
}
