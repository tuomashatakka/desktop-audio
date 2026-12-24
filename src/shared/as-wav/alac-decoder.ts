/**
 * Apple Lossless, which Chromium has no decoder for.
 *
 * After Apple's own description of the format (`ALACMagicCookieDescription.txt` and the
 * reference decoder beside it). A packet holds one to eight channels in *elements* of
 * one or two. Each channel is a prediction from the samples before it, whose weights
 * adapt as they go, and the errors that prediction makes, written with as few bits as
 * the errors around them suggest.
 *
 * All arithmetic is in 32-bit integers that wrap, as the encoder's was: this either is
 * the same to the last bit or it is noise.
 */
import { BitReader } from './bits'
import type { PcmFormat } from './wav'


/** What an element can be, as far as there is something to do about it. */
const ELEMENT = { single: 0, pair: 1, lowFrequency: 3, data: 4, fill: 6, end: 7 } as const

/** Where a packet's channels go in the order WAV has them, for each number of them. */
const CHANNEL_ORDER: readonly (readonly number[])[] = [
  [ 0 ],
  [ 0, 1 ],
  [ 2, 0, 1 ],
  [ 2, 0, 1, 3 ],
  [ 2, 0, 1, 3, 4 ],
  [ 2, 0, 1, 4, 5, 3 ],
  [ 2, 0, 1, 4, 5, 6, 3 ],
  [ 2, 6, 7, 0, 1, 4, 5, 3 ],
]

/** This many ones in a row announce a number that is written out in full. */
const ESCAPE = 9

/** Errors past this size do not make the ones to come look any larger. */
const LARGEST_MEAN = 0xffff

/** Below this, runs of nothing are expected. */
const QUIET_MEAN = 128

/** This order means the sample before, and no weights at all. */
const DELTA_ORDER = 31

interface Prediction {
  readonly mode:    number
  readonly shift:   number
  readonly factor:  number
  readonly weights: Int32Array
}

/** How fast the errors' mean is learnt, where it starts, and how many bits it may ask for. */
interface Tuning {
  readonly pace:  number
  readonly start: number
  readonly limit: number
}

/** Which bytes of a frame a channel has, and how far on the next frame's are. */
interface Slot {
  readonly from: number
  readonly step: number
}

export class AlacDecoder {
  private readonly tuning: Tuning

  /** How many bits a sample had before it was encoded. */
  private readonly depth: number

  private readonly buffers: readonly [ Int32Array, Int32Array ]

  /** The bits of each sample that were too much like noise to predict. */
  private readonly lowBits: readonly [ Uint32Array, Uint32Array ]

  readonly format: PcmFormat

  /** Samples per channel in every packet but perhaps the last. */
  readonly frameLength: number

  /** @param config The `ALACSpecificConfig` in a file's sample description. */
  constructor (config: DataView) {
    this.frameLength = config.getUint32(0)
    this.depth       = config.getUint8(5)
    this.tuning      = { pace: config.getUint8(6), start: config.getUint8(7), limit: config.getUint8(8) }
    this.format      = {
      channels:      config.getUint8(9),
      bitsPerSample: Math.ceil(this.depth / 8) * 8,
      sampleRate:    config.getUint32(20),
    }

    if (!CHANNEL_ORDER[this.format.channels - 1] || this.depth < 16 || this.depth > 32 || this.frameLength === 0)
      throw new Error('not a kind of Apple Lossless there is')

    this.buffers = [ new Int32Array(this.frameLength), new Int32Array(this.frameLength) ]
    this.lowBits = [ new Uint32Array(this.frameLength), new Uint32Array(this.frameLength) ]
  }

  private skipFill (bits: BitReader): void {
    const count = bits.read(4)
    bits.skip(8 * (count === 15 ? count + bits.read(8) - 1 : count))
  }

  private skipData (bits: BitReader): void {
    bits.skip(4)

    const isAligned = bits.read(1) === 1
    const count     = bits.read(8)
    const size      = count === 255 ? count + bits.read(8) : count
    if (isAligned)
      bits.align()
    bits.skip(size * 8)
  }

  /** Decodes one or two channels into the buffers, and says how many samples they have. */
  private decodeElement (bits: BitReader, channels: number): number {
    bits.skip(4 + 12)

    const hasCount     = bits.read(1) === 1
    const lowSize      = bits.read(2) * 8
    const isCompressed = bits.read(1) === 0
    const count        = hasCount ? Math.min(bits.read(32), this.frameLength) : this.frameLength

    if (isCompressed)
      this.decompress(bits, channels, count, lowSize)
    else
      for (let i = 0; i < count; i++)
        for (let channel = 0; channel < channels; channel++)
          this.buffers[channel]![i] = bits.readSigned(this.depth)

    return count
  }

  private decompress (bits: BitReader, channels: number, count: number, lowSize: number): void {
    // The difference between two channels takes a bit more than either of them.
    const size = this.depth - lowSize + channels - 1
    if (size > 32)
      throw new Error('more bits than there is room for')

    const mixShift    = bits.read(8)
    const mixWeight   = bits.readSigned(8)
    const predictions = Array.from({ length: channels }, () =>
      this.readPrediction(bits))

    if (lowSize > 0)
      for (let i = 0; i < count; i++)
        for (let channel = 0; channel < channels; channel++)
          this.lowBits[channel]![i] = bits.read(lowSize)

    for (const [ channel, prediction ] of predictions.entries()) {
      const samples = this.buffers[channel]!
      this.readErrors(bits, samples, count, size, prediction.factor)

      if (prediction.mode > 0)
        predict(samples, count, size, { ...prediction, weights: new Int32Array(DELTA_ORDER) })
      predict(samples, count, size, prediction)
    }

    if (channels === 2 && mixWeight !== 0)
      this.unmix(count, mixShift, mixWeight)

    if (lowSize > 0)
      for (let channel = 0; channel < channels; channel++) {
        const samples = this.buffers[channel]!
        const low     = this.lowBits[channel]!
        for (let i = 0; i < count; i++)
          samples[i] = samples[i]! << lowSize | low[i]!
      }
  }

  private readPrediction (bits: BitReader): Prediction {
    const mode    = bits.read(4)
    const shift   = bits.read(4)
    const factor  = bits.read(3)
    const weights = new Int32Array(bits.read(5))

    for (let i = weights.length - 1; i >= 0; i--)
      weights[i] = bits.readSigned(16)
    return { mode, shift, factor, weights }
  }

  /** What the prediction was wrong by, sample by sample. */
  private readErrors (bits: BitReader, errors: Int32Array, count: number, size: number, factor: number): void {
    const { start, limit } = this.tuning

    const pace   = this.tuning.pace * factor >> 2
    let mean     = start
    let isNotNil = 0

    for (let i = 0; i < count; i++) {
      const k     = Math.min(limit, log2((mean >> 9) + 3))
      const value = readNumber(bits, k, size) + isNotNil
      isNotNil    = 0
      errors[i]   = value >>> 1 ^ -(value & 1)
      mean        = value > LARGEST_MEAN ? LARGEST_MEAN : mean + value * pace - (mean * pace >> 9)

      if (mean < QUIET_MEAN && i + 1 < count) {
        const runK = Math.min(limit, 7 - log2(mean) + (mean + 16 >> 6))
        const run  = Math.min(readNumber(bits, runK, 16), count - i - 1)
        errors.fill(0, i + 1, i + 1 + run)
        i        += run
        mean      = 0
        // The run ended because something came, so that is not written down again.
        isNotNil  = run < LARGEST_MEAN ? 1 : 0
      }
    }
  }

  /** From a mix of the two channels and their difference, back to left and right. */
  private unmix (count: number, shift: number, weight: number): void {
    const [ left, right ] = this.buffers

    for (let i = 0; i < count; i++) {
      const difference = right[i]!
      const second     = left[i]! - (Math.imul(difference, weight) >> shift) | 0
      right[i]         = second
      left[i]          = second + difference | 0
    }
  }

  private write (samples: Int32Array, count: number, output: Uint8Array, { from, step }: Slot): void {
    const { bitsPerSample } = this.format

    const sampleSize = bitsPerSample / 8
    const padding    = bitsPerSample - this.depth

    for (let i = 0, at = from; i < count; i++, at += step) {
      let sample = samples[i]! << padding
      for (let byte = 0; byte < sampleSize; byte++, sample >>= 8)
        output[at + byte] = sample
    }
  }

  /** The samples of one packet, as WAV has them. A channel that is missing is silent. */
  decode (packet: Uint8Array): Uint8Array {
    const { channels, bitsPerSample } = this.format

    const bits       = new BitReader(packet)
    const sampleSize = bitsPerSample / 8
    const output     = new Uint8Array(this.frameLength * channels * sampleSize)
    const order      = CHANNEL_ORDER[channels - 1]!

    let count = 0
    for (let channel = 0; channel < channels && !bits.ended;) {
      const kind = bits.read(3)

      if (kind === ELEMENT.end)
        break
      else if (kind === ELEMENT.fill)
        this.skipFill(bits)
      else if (kind === ELEMENT.data)
        this.skipData(bits)
      else if (kind === ELEMENT.single || kind === ELEMENT.lowFrequency || kind === ELEMENT.pair) {
        const width = kind === ELEMENT.pair ? 2 : 1
        count       = this.decodeElement(bits, width)

        for (let i = 0; i < width && channel < channels; i++, channel++)
          this.write(this.buffers[i]!, count, output, { from: order[channel]! * sampleSize, step: channels * sampleSize })
      }
      else
        throw new Error('not a packet of Apple Lossless')
    }

    return output.subarray(0, count * channels * sampleSize)
  }
}

/** Position of the highest bit that is set. */
const log2 = (value: number): number =>
  31 - Math.clz32(value | 1)

/** Keep the lowest `bits` of `value`, the topmost of which is its sign. */
const wrap = (value: number, bits: number): number =>
  value << 32 - bits >> 32 - bits

/** One number: how many times `2^k - 1` it is, in ones, and what is left over in `k` bits. */
function readNumber (bits: BitReader, k: number, fullSize: number): number {
  const ones = bits.readOnes(ESCAPE)
  if (ones === ESCAPE)
    return bits.read(fullSize)
  if (k === 1)
    return ones

  // One bit less is enough to tell that nothing is left over.
  const rest = bits.peek(k)
  bits.skip(rest > 1 ? k : k - 1)
  return ones * ((1 << k) - 1) + Math.max(0, rest - 1)
}

/** Undo the prediction: `errors` in, samples out, in the same place. */
function predict (samples: Int32Array, count: number, size: number, { shift, weights }: Prediction): void {
  const order = weights.length
  if (order === 0)
    return

  const warmUp = order === DELTA_ORDER ? count : Math.min(count, order + 1)
  for (let i = 1; i < warmUp; i++)
    samples[i] = wrap(samples[i]! + samples[i - 1]!, size)

  const half = shift > 0 ? 1 << shift - 1 : 0

  for (let i = warmUp; i < count; i++) {
    const base  = samples[i - order - 1]!
    const first = i - order

    let error = samples[i]!
    let sum   = 0
    for (let j = 0; j < order; j++)
      sum = sum + Math.imul(samples[first + j]! - base, weights[j]!) | 0

    samples[i] = wrap((sum + half >> shift) + base + error, size)

    // Nudge the weights towards what would have been right, until that is made up for.
    const direction = Math.sign(error)
    for (let j = 0; j < order && error * direction > 0; j++) {
      const distance = base - samples[first + j]!
      const nudge    = Math.sign(distance) * direction
      weights[j]!   -= nudge
      error          = error - Math.imul(Math.imul(distance, nudge) >> shift, j + 1) | 0
    }
  }
}
