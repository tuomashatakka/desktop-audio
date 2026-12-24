import type { RandomAccess } from './random-access'


const HEADER_SIZE = 44

/** Little-endian samples, the channels taking turns. */
export interface PcmFormat {
  readonly channels:       number
  readonly bitsPerSample:  number
  readonly sampleRate:     number
  readonly floatingPoint?: boolean
}

export interface PcmSource extends PcmFormat {

  /** In bytes, all channels together. */
  readonly size: number

  /** Samples from anywhere, as long as it is where a frame begins and whole ones are asked for. */
  readonly read: RandomAccess['read']
}

export const bytesPerFrame = ({ channels, bitsPerSample }: PcmFormat): number =>
  channels * Math.ceil(bitsPerSample / 8)

function makeHeader (pcm: PcmSource): Uint8Array<ArrayBuffer> {
  const { channels, bitsPerSample, sampleRate, floatingPoint, size } = pcm

  const header    = new Uint8Array(HEADER_SIZE)
  const view      = new DataView(header.buffer)
  const frameSize = bytesPerFrame(pcm)

  const name = (offset: number, text: string) =>
    header.set([ ...text ].map(letter =>
      letter.charCodeAt(0)), offset)

  name(0, 'RIFF')
  view.setUint32(4, size + HEADER_SIZE - 8, true)
  name(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, floatingPoint ? 3 : 1, true)
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * frameSize, true)
  view.setUint16(32, frameSize, true)
  view.setUint16(34, bitsPerSample, true)
  name(36, 'data')
  view.setUint32(40, size, true)
  return header
}

/** Samples, as the WAV file they would be. */
export function wavOf (pcm: PcmSource): RandomAccess {
  const header    = makeHeader(pcm)
  const frameSize = bytesPerFrame(pcm)

  return {
    size: HEADER_SIZE + pcm.size,

    read: async (position, length) => {
      if (position < HEADER_SIZE)
        return header.slice(position, position + length)

      // A range may start and end in the middle of a sample.
      const offset  = position - HEADER_SIZE
      const skipped = offset % frameSize
      const start   = offset - skipped
      const wanted  = Math.min(Math.ceil((skipped + length) / frameSize) * frameSize, pcm.size - start)

      return wanted > 0
        ? (await pcm.read(start, wanted)).subarray(skipped, skipped + length)
        : new Uint8Array()
    },
  }
}
