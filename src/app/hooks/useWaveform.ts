/**
 * What decoding a track finds out about it: the bars of its waveform, and the
 * gain that evens it out with the rest.
 */
import { useEffect, useState } from 'react'
import { useData } from '../data'
import type { DataSource, Waveform } from '../data'
import type { Track } from '../services/types'
import { createAudioTask } from '../workers/audio-task'
import type { WaveformRequest } from '../workers/waveform.worker'


/** Enough that a bar is about a pixel wide in the full player. */
const WAVEFORM_BAR_COUNT = 400

const measure = createAudioTask<WaveformRequest, Waveform, Float32Array>(() =>
  new Worker(new URL('../workers/waveform.worker.ts', import.meta.url), { type: 'module' }))

/** What there is to show of a track; without a gain it is still being measured. */
interface Measured {
  readonly trackId: string
  readonly bars:    Float32Array
  readonly gain:    number | null
}

type OnMeasured = (trackId: string, gain: number) => void

/** The stored measurement if there is a whole one, else a fresh one. */
async function loadWaveform (
  data: DataSource,
  trackId: string,
  signal: AbortSignal,
  show: (bars: Float32Array) => void
): Promise<Waveform> {
  const stored = await data.readWaveform(trackId)
  signal.throwIfAborted()

  if (stored && stored.gain !== null)
    return { bars: stored.bars, gain: stored.gain }
  if (stored)
    show(stored.bars)

  const media = await data.openMedia(trackId)
  try {
    // Bars that are already showing do not need to draw themselves in again.
    const waveform = await measure(
      { url: media.url, barCount: WAVEFORM_BAR_COUNT },
      { signal, onProgress: stored ? undefined : show }
    )
    await data.saveWaveform(trackId, waveform)
    return waveform
  }
  finally {
    media.dispose()
  }
}

function useMeasured (trackId: string | undefined, onMeasured: OnMeasured): Measured | null {
  const data                      = useData()
  const [ measured, setMeasured ] = useState<Measured | null>(null)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Loads or computes the waveform asynchronously, and cancels the work when the track changes.
  useEffect(() => {
    if (!trackId)
      return

    const controller = new AbortController()
    const { signal } = controller

    loadWaveform(data, trackId, signal, bars => {
      if (!signal.aborted)
        setMeasured({ trackId, bars, gain: null })
    })
      .then(({ bars, gain }) => {
        onMeasured(trackId, gain)
        if (!signal.aborted)
          setMeasured({ trackId, bars, gain })
      })
      .catch(() => {
        // Undecodable or superseded: the seek bar keeps its plain line.
      })

    return () =>
      controller.abort()
  }, [ data, trackId, onMeasured ])

  return measured?.trackId === trackId ? measured : null
}

/**
 * The current track's bars.
 *
 * The one coming up is looked at as well, once this one is done: it then starts
 * at the right level, with its waveform already there.
 *
 * @param onMeasured Told the gain of each of the two. Has to be stable.
 */
export function useWaveform (track: Track | null, next: Track | undefined, onMeasured: OnMeasured): Float32Array | null {
  const current = useMeasured(track?.id, onMeasured)

  useMeasured(current && current.gain !== null ? next?.id : undefined, onMeasured)
  return current?.bars ?? null
}
