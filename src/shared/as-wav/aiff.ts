/**
 * AIFF, which is most of what comes out of a DAW.
 *
 * An uncompressed one *is* a WAV with a different header and, usually, the bytes of
 * its samples the other way round.
 */
import { nameAt, viewOf } from './random-access'
import type { RandomAccess } from './random-access'
import type { PcmFormat, PcmSource } from './wav'


/** AIFF-C compression types that are not compression at all. */
const PCM_CODECS: Readonly<Record<string, Codec>> = {
  NONE: { bigEndian: true, floatingPoint: false },
  twos: { bigEndian: true, floatingPoint: false },
  sowt: { bigEndian: false, floatingPoint: false },
  fl32: { bigEndian: true, floatingPoint: true },
  FL32: { bigEndian: true, floatingPoint: true },
}

interface Codec {
  readonly bigEndian:     boolean
  readonly floatingPoint: boolean
}

/** A named piece of the file, without its header. */
export interface Chunk {
  readonly name:   string
  readonly start:  number
  readonly length: number
}

interface Layout {
  readonly format: PcmFormat & Codec

  /** Where the samples are. */
  readonly start: number
  readonly size:  number
}

/** The 80-bit float AIFF writes its sample rate in. */
function readExtended (view: DataView, offset: number): number {
  const exponent = (view.getUint16(offset) & 0x7fff) - 16383
  return Number(view.getBigUint64(offset + 2)) * 2 ** (exponent - 63)
}

/** Everything an AIFF file is made of, in order. Nothing, for any other file. */
export async function* chunksOf (file: RandomAccess): AsyncGenerator<Chunk> {
  if (file.size < 12 || nameAt(await viewOf(file, 0, 4), 0) !== 'FORM')
    return

  for (let position = 12; position + 8 <= file.size;) {
    const header = await viewOf(file, position, 8)
    const length = header.getUint32(4)
    yield { name: nameAt(header, 0), start: position + 8, length }

    // Chunks are padded to an even length.
    position += 8 + length + length % 2
  }
}

/** Looks through the chunks for the format and the samples. */
async function readLayout (file: RandomAccess): Promise<Layout | null> {
  let format: Layout['format'] | null                = null
  let samples: Pick<Layout, 'start' | 'size'> | null = null

  for await (const { name, start, length } of chunksOf(file)) {
    if (name === 'COMM') {
      const common = await viewOf(file, start, Math.min(length, 22))
      const codec  = PCM_CODECS[length >= 22 ? nameAt(common, 18) : 'NONE']
      if (!codec)
        return null

      format = {
        ...codec,
        channels:      common.getUint16(0),
        bitsPerSample: common.getUint16(6),
        sampleRate:    readExtended(common, 8),
      }
    }

    if (name === 'SSND') {
      const first = start + 8 + (await viewOf(file, start, 8)).getUint32(0)
      samples     = { start: first, size: Math.min(start + length, file.size) - first }
    }

    if (format && samples)
      return { format, ...samples }
  }

  return null
}

/** Turn big-endian samples around, in place. */
function swapSamples (bytes: Uint8Array, sampleSize: number): void {
  for (let start = 0; start + sampleSize <= bytes.length; start += sampleSize)
    for (let a = start, b = start + sampleSize - 1; a < b; a++, b--) {
      const byte = bytes[a]!
      bytes[a]   = bytes[b]!
      bytes[b]   = byte
    }
}

/** `null` for anything but uncompressed samples. */
export async function openAiff (file: RandomAccess): Promise<PcmSource | null> {
  const layout = await readLayout(file)
  if (!layout)
    return null

  const { format, start, size } = layout
  const sampleSize              = Math.ceil(format.bitsPerSample / 8)

  return {
    ...format,
    size,
    read: async (position, length) => {
      const bytes = await file.read(start + position, length)

      // 8-bit AIFF is signed and 8-bit WAV is not; every other width only swaps.
      if (sampleSize === 1)
        for (let i = 0; i < bytes.length; i++)
          bytes[i]! ^= 0x80
      else if (format.bigEndian)
        swapSamples(bytes, sampleSize)
      return bytes
    },
  }
}
