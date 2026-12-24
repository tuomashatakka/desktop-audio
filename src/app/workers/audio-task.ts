/**
 * Tasks that listen to a whole file: its waveform, its chords.
 *
 * A worker decodes as it goes, through WebCodecs, which knows fewer formats than
 * the `<audio>` element does — Apple Lossless and FLAC inside Ogg are not among
 * them. For those the browser's other decoder is asked, which wants the file whole
 * and only exists on the page. It works on a thread of its own, and what it makes is
 * handed over rather than copied, so the page never waits for either.
 */
import { isNamed } from '../utils/errors'
import type { AudioRequest, DecodedAudio } from './audio-samples'
import { createTaskClient } from './task'
import type { TaskClient } from './task'


/** Decoded, this is several times the size, and all of it is in memory at once. */
const MAX_BYTES = 128 * 1024 ** 2

/** What everything is decoded to. */
const SAMPLE_RATE = 48_000

/** `null` for a file that is too big to be held whole. */
async function decode (url: string, signal?: AbortSignal): Promise<DecodedAudio | null> {
  const response = await fetch(url, { signal })
  if (Number(response.headers.get('Content-Length')) > MAX_BYTES) {
    await response.body?.cancel()
    return null
  }

  const context = new OfflineAudioContext(1, 1, SAMPLE_RATE)
  const audio   = await context.decodeAudioData(await response.arrayBuffer())
  signal?.throwIfAborted()

  return {
    sampleRate: audio.sampleRate,
    planes:     Array.from({ length: audio.numberOfChannels }, (_, channel) =>
      audio.getChannelData(channel)),
  }
}

export function createAudioTask<Input extends AudioRequest, Output, Progress = never> (
  spawn: () => Worker
): TaskClient<Input, Output, Progress> {
  const run = createTaskClient<Input, Output, Progress>(spawn)

  return async (input, options) => {
    try {
      return await run(input, options)
    }
    catch (error) {
      const decoded = isNamed(error, 'NotSupportedError')
        ? await decode(input.url, options?.signal)
        : null
      if (!decoded)
        throw error

      return await run({ ...input, decoded }, {
        ...options,
        transfer: decoded.planes.map(({ buffer }) =>
          buffer),
      })
    }
  }
}
