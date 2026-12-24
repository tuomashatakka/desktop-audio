/**
 * Bars for the seek bar's waveform, and how far from the common level it is.
 *
 * Bars are reported as they firm up, so the picture draws itself in rather than
 * arriving all at once. Past a certain length each bar is measured from its
 * opening second instead of from all of itself: at that scale a bar is tens of
 * seconds wide and nobody can see the difference, but it is the difference
 * between a two-hour mix taking a moment and taking a minute.
 */
import { openAudio } from './audio-samples'
import type { AudioBlock, AudioRequest } from './audio-samples'
import { LoudnessMeter } from '../services/loudness'
import type { Waveform } from '../data/DataSource'
import { serveTask } from './task'


/** Longest track that is measured in full. */
const FULL_SCAN_LIMIT_S = 12 * 60

/** How much of each bar a longer one is judged by. */
const PROBE_S = 1

/** Quiet passages stay visible, and a silent bar still shows where it is. */
const FLOOR = 0.07

const PROGRESS_INTERVAL_MS = 200

export interface WaveformRequest extends AudioRequest {
  readonly barCount: number
}

class BarMeter {
  private readonly energy: Float64Array
  private readonly count:  Uint32Array

  constructor (private readonly barCount: number, private readonly barSeconds: number) {
    this.energy = new Float64Array(barCount)
    this.count  = new Uint32Array(barCount)
  }

  add ({ time, sampleRate, samples }: AudioBlock): void {
    const barSamples = this.barSeconds * sampleRate
    const offset     = time * sampleRate

    for (let i = 0; i < samples.length; i++) {
      const bar = Math.floor((offset + i) / barSamples)
      if (bar < 0 || bar >= this.barCount)
        continue

      this.energy[bar]! += samples[i]! ** 2
      this.count[bar]!++
    }
  }

  /** RMS per bar, scaled so the loudest one reaches the top. */
  read (): Float32Array {
    const levels = Float32Array.from(this.energy, (energy, bar) =>
      Math.sqrt(energy / Math.max(1, this.count[bar]!)))
    const peak = levels.reduce((a, b) =>
      Math.max(a, b), 1e-4)

    return levels.map(level =>
      Math.max(FLOOR, level / peak))
  }
}

serveTask<WaveformRequest, Waveform, Float32Array>(async ({ barCount, ...request }, { signal, progress }) => {
  const audio = await openAudio(request)

  try {
    const barSeconds = audio.duration / barCount
    const meter      = new BarMeter(barCount, barSeconds)
    const loudness   = new LoudnessMeter()
    let reported     = performance.now()

    const measure = async (start: number, end: number) => {
      for await (const block of audio.blocks(start, end)) {
        signal.throwIfAborted()
        meter.add(block)
        loudness.add(block.planes, block.sampleRate)

        if (performance.now() - reported > PROGRESS_INTERVAL_MS) {
          reported = performance.now()
          progress(meter.read())
        }
      }
    }

    if (audio.duration <= FULL_SCAN_LIMIT_S)
      await measure(0, audio.duration)
    else
      for (let bar = 0; bar < barCount; bar++)
        await measure(bar * barSeconds, bar * barSeconds + PROBE_S)

    return { bars: meter.read(), gain: loudness.gain() }
  }
  finally {
    audio.dispose()
  }
})
