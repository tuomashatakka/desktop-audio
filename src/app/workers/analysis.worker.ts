/** Runs the built-in harmony analyzer over a file, off the main thread. */
import { analyzeFeatures, FeatureExtractor } from '../services/harmony'
import type { TrackAnalysis } from '../services/types'
import { openAudio } from './audio-samples'
import { serveTask } from './task'


/** Longer than this and a track is a set, not a song: no one key or tempo to find. */
const MAX_DURATION_S = 90 * 60

const PROGRESS_INTERVAL_MS = 250

export interface AnalysisRequest {
  readonly url: string
}

serveTask<AnalysisRequest, TrackAnalysis, number>(async ({ url }, { signal, progress }) => {
  const startedAt = performance.now()
  const audio     = await openAudio(url)

  try {
    if (audio.duration > MAX_DURATION_S)
      throw new Error(`the track is ${Math.round(audio.duration / 60)} minutes long, which is past what this can make sense of`)

    let extractor: FeatureExtractor | null = null
    let reported                           = startedAt

    for await (const { time, sampleRate, samples } of audio.blocks()) {
      signal.throwIfAborted()
      extractor ??= new FeatureExtractor(sampleRate)
      extractor.push(samples)

      if (performance.now() - reported > PROGRESS_INTERVAL_MS) {
        reported = performance.now()
        progress(Math.min(1, time / audio.duration))
      }
    }

    if (!extractor)
      throw new Error('the decoded audio is empty')
    return analyzeFeatures(extractor.finish(), audio.duration, startedAt)
  }
  finally {
    audio.dispose()
  }
})
