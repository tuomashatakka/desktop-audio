/**
 * Decoded audio, streamed.
 *
 * `decodeAudioData` wants a whole file in memory and hands back every sample of
 * it at once — well over a gigabyte for an hour of stereo. Decoding packet by
 * packet inside a worker keeps the footprint at a few kilobytes whatever the
 * length, and nothing ever touches the page's thread.
 */
import { ALL_FORMATS, AudioSampleSink, Input, UrlSource } from 'mediabunny'
import type { AudioSample } from 'mediabunny'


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

/** Copies the channels of `sample` into `planes`, and their average into `mix`. */
function unpack (sample: AudioSample, mix: Float32Array, planes: readonly Float32Array[]): void {
  mix.fill(0)

  for (const [ planeIndex, plane ] of planes.entries()) {
    sample.copyTo(plane, { planeIndex, format: 'f32-planar' })
    for (let i = 0; i < mix.length; i++)
      mix[i]! += plane[i]! / planes.length
  }
}

/** Open the audio at `url`; rejects when nothing here can decode it. */
export async function openAudio (url: string): Promise<AudioReader> {
  const input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS })
  const track = await input.getPrimaryAudioTrack()

  if (!track || !await track.canDecode()) {
    input.dispose()
    throw new Error('this file\'s audio could not be decoded')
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

        unpack(sample, mix, planes)

        const block = { time: timestamp, sampleRate, planes, samples: mix }
        sample.close()
        yield block
      }
    },

    dispose: () =>
      input.dispose(),
  }
}
