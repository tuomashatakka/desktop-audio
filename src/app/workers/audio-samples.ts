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


/** One decoded block: every channel mixed down to one, and where it belongs. */
export interface MonoBlock {
  readonly time:       number
  readonly sampleRate: number

  /** Reused between blocks — copy anything that has to outlive the iteration. */
  readonly samples: Float32Array
}

export interface AudioReader {
  readonly duration: number

  /** Every block between two times, in order. */
  readonly blocks:  (start?: number, end?: number) => AsyncIterable<MonoBlock>
  readonly dispose: () => void
}

/** Averages the channels of `sample` into `mix`, by way of `plane`. */
function mixDown (sample: AudioSample, mix: Float32Array, plane: Float32Array): void {
  mix.fill(0)

  for (let channel = 0; channel < sample.numberOfChannels; channel++) {
    sample.copyTo(plane, { planeIndex: channel, format: 'f32-planar' })
    for (let i = 0; i < mix.length; i++)
      mix[i]! += plane[i]! / sample.numberOfChannels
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
  let mix   = new Float32Array()
  let plane = new Float32Array()

  return {
    duration: await track.computeDuration(),

    blocks: async function* (start, end) {
      for await (const sample of sink.samples(start, end)) {
        if (mix.length !== sample.numberOfFrames) {
          mix   = new Float32Array(sample.numberOfFrames)
          plane = new Float32Array(sample.numberOfFrames)
        }

        mixDown(sample, mix, plane)

        const block = { time: sample.timestamp, sampleRate: sample.sampleRate, samples: mix }
        sample.close()
        yield block
      }
    },

    dispose: () =>
      input.dispose(),
  }
}
