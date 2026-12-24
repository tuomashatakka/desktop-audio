/**
 * Decoded audio, streamed.
 *
 * `decodeAudioData` wants a whole file in memory and hands back every sample of
 * it at once — well over a gigabyte for an hour of stereo. Decoding packet by
 * packet inside a worker keeps the footprint at a few kilobytes whatever the
 * length, and nothing ever touches the page's thread.
 */
import { ALL_FORMATS, AudioSampleSink, Input, UrlSource } from 'mediabunny'
import { noop } from '../utils/noop'


/** Samples per block of audio that arrives decoded. */
const BLOCK_FRAMES = 8192

export interface DecodedAudio {
  readonly sampleRate: number

  /** Every channel by itself. */
  readonly planes: readonly Float32Array<ArrayBuffer>[]
}

/** What to listen to. */
export interface AudioRequest {
  readonly url: string

  /** The same, decoded, when a worker cannot do that itself; see `audio-task`. */
  readonly decoded?: DecodedAudio
}

/** One decoded block, and where it belongs. Its arrays are reused between blocks. */
export interface AudioBlock {
  readonly time:       number
  readonly sampleRate: number

  /** Every channel by itself. */
  readonly planes: readonly Float32Array[]

  /** All of them mixed down to one. */
  readonly samples: Float32Array
}

export interface AudioReader {
  readonly duration: number

  /** Every block between two times, in order. */
  readonly blocks:  (start?: number, end?: number) => AsyncIterable<AudioBlock>
  readonly dispose: () => void
}

/** Averages `planes` into `mix`. */
function mixDown (planes: readonly Float32Array[], mix: Float32Array): void {
  mix.fill(0)

  for (const plane of planes)
    for (let i = 0; i < mix.length; i++)
      mix[i]! += plane[i]! / planes.length
}

/** The same thing, from samples that are there already. */
function readDecoded ({ sampleRate, planes }: DecodedAudio): AudioReader {
  const frames = planes[0]?.length ?? 0

  return {
    duration: frames / sampleRate,

    blocks: async function* (start = 0, end = Infinity) {
      const mix  = new Float32Array(BLOCK_FRAMES)
      const last = Math.min(frames, Math.ceil(end * sampleRate))

      for (let from = Math.floor(start * sampleRate); from < last; from += BLOCK_FRAMES) {
        const block   = planes.map(plane =>
          plane.subarray(from, Math.min(from + BLOCK_FRAMES, last)))
        const samples = mix.subarray(0, block[0]?.length)
        mixDown(block, samples)
        yield { time: from / sampleRate, sampleRate, planes: block, samples }
      }
    },

    dispose: noop,
  }
}

/** Rejects with a `NotSupportedError` when nothing here can decode it. */
export async function openAudio ({ url, decoded }: AudioRequest): Promise<AudioReader> {
  if (decoded)
    return readDecoded(decoded)

  const input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS })
  const track = await input.getPrimaryAudioTrack()

  if (!track || !await track.canDecode()) {
    input.dispose()
    throw new DOMException('this file\'s audio could not be decoded', 'NotSupportedError')
  }

  const sink = new AudioSampleSink(track)
  let mix                    = new Float32Array()
  let planes: Float32Array[] = []

  return {
    duration: await track.computeDuration(),

    blocks: async function* (start, end) {
      for await (const sample of sink.samples(start, end)) {
        const { numberOfFrames, numberOfChannels, timestamp, sampleRate } = sample
        if (mix.length !== numberOfFrames || planes.length !== numberOfChannels) {
          mix    = new Float32Array(numberOfFrames)
          planes = Array.from({ length: numberOfChannels }, () =>
            new Float32Array(numberOfFrames))
        }

        for (const [ planeIndex, plane ] of planes.entries())
          sample.copyTo(plane, { planeIndex, format: 'f32-planar' })
        sample.close()
        mixDown(planes, mix)

        yield { time: timestamp, sampleRate, planes, samples: mix }
      }
    },

    dispose: () =>
      input.dispose(),
  }
}
