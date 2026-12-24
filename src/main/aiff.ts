/**
 * AIFF played as WAV.
 *
 * Chromium has no AIFF demuxer, so every `.aif` in a library used to fail
 * silently — which, for anyone whose samples come out of a DAW, is most of it.
 * But an uncompressed AIFF *is* a WAV with a different header and its bytes the
 * other way round. This presents one as the other on the fly: a synthetic
 * 44-byte header, then the sample data byte-swapped as it is read, addressable
 * at any offset so seeking still works.
 */
import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'


const WAV_HEADER_SIZE = 44

/** AIFF-C compression types that are not compression at all. */
const PCM_CODECS: Readonly<Record<string, Pick<AiffLayout, 'bigEndian' | 'floatingPoint'>>> = {
  NONE: { bigEndian: true, floatingPoint: false },
  twos: { bigEndian: true, floatingPoint: false },
  sowt: { bigEndian: false, floatingPoint: false },
  fl32: { bigEndian: true, floatingPoint: true },
  FL32: { bigEndian: true, floatingPoint: true },
}

/** Something `media://` can serve a range of. */
export interface ByteSource {
  readonly size:  number
  readonly read:  (position: number, length: number) => Promise<Uint8Array>
  readonly close: () => Promise<void>
}

interface AiffLayout {
  readonly channels:      number
  readonly bitsPerSample: number
  readonly sampleRate:    number
  readonly dataStart:     number
  readonly dataSize:      number
  readonly bigEndian:     boolean
  readonly floatingPoint: boolean
}

export function isAiff (filePath: string): boolean {
  return (/\.aiff?$/i).test(path.extname(filePath))
}

/** The 80-bit float AIFF writes its sample rate in. */
function readExtended (view: DataView, offset: number): number {
  const exponent = (view.getUint16(offset) & 0x7fff) - 16383
  return Number(view.getBigUint64(offset + 2)) * 2 ** (exponent - 63)
}

async function readChunk (handle: FileHandle, position: number, length: number): Promise<DataView> {
  const buffer = Buffer.alloc(length)
  await handle.read(buffer, 0, length, position)
  return new DataView(buffer.buffer, buffer.byteOffset, length)
}

function fourCC (view: DataView, offset: number): string {
  return String.fromCharCode(...Array.from({ length: 4 }, (_, i) =>
    view.getUint8(offset + i)))
}

/** Walks the IFF chunks for the format and where its samples are. */
async function readLayout (handle: FileHandle): Promise<AiffLayout> {
  const { size } = await handle.stat()

  let format: Omit<AiffLayout, 'dataStart' | 'dataSize'> | null = null
  let data: Pick<AiffLayout, 'dataStart' | 'dataSize'> | null   = null

  for (let position = 12; position + 8 <= size && !(format && data);) {
    const header = await readChunk(handle, position, 8)
    const length = header.getUint32(4)

    if (fourCC(header, 0) === 'COMM') {
      const comm  = await readChunk(handle, position + 8, Math.min(length, 22))
      const codec = PCM_CODECS[length >= 22 ? fourCC(comm, 18) : 'NONE']
      if (!codec)
        throw new Error('compressed AIFF')

      format = {
        ...codec,
        channels:      comm.getUint16(0),
        bitsPerSample: comm.getUint16(6),
        sampleRate:    readExtended(comm, 8),
      }
    }

    if (fourCC(header, 0) === 'SSND') {
      const skip = (await readChunk(handle, position + 8, 8)).getUint32(0)
      data       = {
        dataStart: position + 16 + skip,
        dataSize:  Math.min(length - 8 - skip, size - position - 16 - skip),
      }
    }

    // Chunks are padded to an even length.
    position += 8 + length + length % 2
  }

  if (!format || !data)
    throw new Error('not a readable AIFF')
  return { ...format, ...data }
}

function wavHeader (layout: AiffLayout): Uint8Array {
  const { channels, bitsPerSample, sampleRate, dataSize, floatingPoint } = layout

  const header    = Buffer.alloc(WAV_HEADER_SIZE)
  const frameSize = channels * Math.ceil(bitsPerSample / 8)

  header.write('RIFF', 0)
  header.writeUInt32LE(dataSize + WAV_HEADER_SIZE - 8, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(floatingPoint ? 3 : 1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * frameSize, 28)
  header.writeUInt16LE(frameSize, 32)
  header.writeUInt16LE(bitsPerSample, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataSize, 40)
  return header
}

/** Reverse the bytes of every sample in place. */
function swapSamples (bytes: Uint8Array, sampleSize: number): void {
  for (let i = 0; i + sampleSize <= bytes.length; i += sampleSize)
    bytes.subarray(i, i + sampleSize).reverse()
}

export async function openAiffAsWav (filePath: string): Promise<ByteSource> {
  const handle = await open(filePath)

  try {
    const layout     = await readLayout(handle)
    const header     = wavHeader(layout)
    const sampleSize = Math.ceil(layout.bitsPerSample / 8)

    /** 8-bit AIFF is signed and 8-bit WAV is not; every other width only swaps. */
    const convert = (bytes: Uint8Array) => {
      if (sampleSize === 1)
        for (let i = 0; i < bytes.length; i++)
          bytes[i] ^= 0x80
      else if (layout.bigEndian)
        swapSamples(bytes, sampleSize)
    }

    return {
      size: WAV_HEADER_SIZE + layout.dataSize,

      read: async (position, length) => {
        if (position < WAV_HEADER_SIZE)
          return header.subarray(position, position + length)

        // Reads are widened to whole samples, so a range that starts in the
        // middle of one still swaps the right bytes with each other.
        const offset  = position - WAV_HEADER_SIZE
        const aligned = offset - offset % sampleSize
        const wanted  = Math.min(length + sampleSize * 2, layout.dataSize - aligned)
        if (wanted <= 0)
          return new Uint8Array()

        const { buffer, bytesRead } = await handle.read(
          new Uint8Array(wanted - wanted % sampleSize), 0, wanted - wanted % sampleSize, layout.dataStart + aligned
        )
        const bytes = buffer.subarray(0, bytesRead)

        convert(bytes)
        return bytes.subarray(offset - aligned, offset - aligned + length)
      },

      close: async () =>
        await handle.close(),
    }
  }
  catch (error) {
    await handle.close()
    throw error
  }
}
