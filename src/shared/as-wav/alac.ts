import { AlacDecoder } from './alac-decoder'
import { findAlacPackets } from './mp4'
import type { RandomAccess } from './random-access'
import { bytesPerFrame } from './wav'
import type { PcmSource } from './wav'


/** A damaged packet is a tenth of a second of silence, not the end of the song. */
function decodeOrSkip (decoder: AlacDecoder, packet: Uint8Array): Uint8Array {
  try {
    return decoder.decode(packet)
  }
  catch {
    return new Uint8Array()
  }
}

/** Apple Lossless, decoded where it is read. `null` when there is none in the file. */
export async function openAlac (file: RandomAccess): Promise<PcmSource | null> {
  const packets = await findAlacPackets(file)
  if (!packets)
    return null

  const { config, offsets, sizes, frames } = packets

  const decoder    = new AlacDecoder(config)
  const frameSize  = bytesPerFrame(decoder.format)
  const packetSize = decoder.frameLength * frameSize

  /** Reads seldom end where a packet does, so the next one starts with this one again. */
  let last: { readonly index: number; readonly samples: Uint8Array } | null = null

  const samplesOf = async (index: number): Promise<Uint8Array> => {
    if (last?.index === index)
      return last.samples

    const packet  = await file.read(offsets[index]!, sizes[index]!)
    const samples = decodeOrSkip(decoder, packet)
    last          = { index, samples }
    return samples
  }

  return {
    ...decoder.format,
    size: Math.min(frames, offsets.length * decoder.frameLength) * frameSize,

    read: async (position, length) => {
      const output = new Uint8Array(length)

      for (let index = Math.floor(position / packetSize); index * packetSize < position + length; index++) {
        const offset  = index * packetSize - position
        const samples = await samplesOf(index)
        output.set(samples.subarray(Math.max(0, -offset), length - offset), Math.max(0, offset))
      }
      return output
    },
  }
}
