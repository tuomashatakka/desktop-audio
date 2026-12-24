/** Waveform bars for a track: stored ones if there are any, else freshly drawn. */
import { useEffect, useState } from 'react'
import { useData } from '../data'
import type { DataSource } from '../data'
import type { Track } from '../services/types'
import { createTaskClient } from '../workers/task'
import type { WaveformRequest } from '../workers/waveform.worker'


/** Enough that a bar is about a pixel wide in the full player. */
export const WAVEFORM_BAR_COUNT = 400

const measureWaveform = createTaskClient<WaveformRequest, Float32Array, Float32Array>(() =>
  new Worker(new URL('../workers/waveform.worker.ts', import.meta.url), { type: 'module' }))

interface Waveform {
  readonly trackId: string
  readonly bars:    Float32Array
}

async function loadWaveform (
  data: DataSource,
  trackId: string,
  signal: AbortSignal,
  show: (bars: Float32Array) => void
): Promise<void> {
  const stored = await data.readWaveform(trackId)
  signal.throwIfAborted()
  if (stored) {
    show(stored)
    return
  }

  const media = await data.openMedia(trackId)
  try {
    const bars = await measureWaveform({ url: media.url, barCount: WAVEFORM_BAR_COUNT }, { signal, onProgress: show })
    show(bars)
    await data.saveWaveform(trackId, bars)
  }
  finally {
    media.dispose()
  }
}

export function useWaveform (track: Track | null): Float32Array | null {
  const data                      = useData()
  const [ waveform, setWaveform ] = useState<Waveform | null>(null)
  const trackId                   = track?.id

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Loads or computes the waveform asynchronously, and cancels the work when the track changes.
  useEffect(() => {
    if (!trackId)
      return

    const controller = new AbortController()

    loadWaveform(data, trackId, controller.signal, bars => {
      if (!controller.signal.aborted)
        setWaveform({ trackId, bars })
    }).catch(() => {
      // Undecodable or superseded: the seek bar keeps its plain line.
    })

    return () =>
      controller.abort()
  }, [ data, trackId ])

  return waveform !== null && waveform.trackId === trackId ? waveform.bars : null
}
