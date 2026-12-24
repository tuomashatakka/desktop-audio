/**
 * Chords, key and tempo for the current track.
 *
 * Three places to get them, best first: what was stored last time, the host's
 * own analyzer if one is installed, and the one that ships with the app. Only
 * the last can say how far along it is — an external process reports nothing
 * until it is done — so progress is measured where it can be and estimated from
 * past runs where it cannot.
 */
import { useEffect, useState } from 'react'
import { useData } from '../data'
import type { DataSource } from '../data'
import type { Track, TrackAnalysis } from '../services/types'
import type { AnalysisRequest } from '../workers/analysis.worker'
import { createTaskClient } from '../workers/task'


const IDLE: TrackAnalysisState = {
  analysis:   null,
  status:     'idle',
  error:      null,
  progress:   null,
  startedAt:  null,
  estimateMs: null,
}

/**
 * How long a track has to stay current before it is analysed unasked. Skipping
 * through a list would otherwise start and abandon one analysis per skip.
 */
const SETTLE_MS = 3000

/**
 * Seconds of compute per second of audio, learned as results come back. Every
 * result carries the wall-clock time it took beside the audio duration it took
 * it for; the seed is only ever used before the first result of a session.
 */
const SEED_RATE   = 0.5
const RATE_WEIGHT = 0.3

let observedRate = SEED_RATE

const analyzeInWorker = createTaskClient<AnalysisRequest, TrackAnalysis, number>(() =>
  new Worker(new URL('../workers/analysis.worker.ts', import.meta.url), { type: 'module' }))

export type AnalysisStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface TrackAnalysisState {
  readonly analysis: TrackAnalysis | null
  readonly status:   AnalysisStatus
  readonly error:    string | null

  /** 0–1 where it is known; `null` while only an estimate is possible. */
  readonly progress: number | null

  /** When the running analysis began, for the progress readout. */
  readonly startedAt: number | null

  /** How long it is expected to take, or `null` with nothing to go on. */
  readonly estimateMs: number | null
}

/** Fold one completed analysis into the running rate. Exported for tests. */
export function learnRate (analysis: TrackAnalysis): number {
  const seconds = analysis.engine?.analysisSeconds

  if (seconds && seconds > 0 && analysis.duration > 0)
    observedRate = observedRate * (1 - RATE_WEIGHT) + seconds / analysis.duration * RATE_WEIGHT

  return observedRate
}

/** What one analysis of `durationSeconds` of audio should take, in ms. */
export function estimateAnalysisMs (durationSeconds: number | undefined): number | null {
  return durationSeconds && durationSeconds > 0
    ? Math.round(durationSeconds * observedRate * 1000)
    : null
}

async function analyze (
  data: DataSource,
  trackId: string,
  signal: AbortSignal,
  onProgress: (progress: number) => void
): Promise<TrackAnalysis> {
  const hosted = await data.analyzeTrack(trackId)
  signal.throwIfAborted()
  if (hosted) {
    learnRate(hosted)
    return hosted
  }

  const media = await data.openMedia(trackId)
  try {
    const analysis = await analyzeInWorker({ url: media.url }, { signal, onProgress })
    await data.saveAnalysis(trackId, analysis)
    return analysis
  }
  finally {
    media.dispose()
  }
}

/**
 * The renderer reports the error's own sentence and nothing else: everything
 * that can fail here phrases its failure for a reader.
 */
function messageOf (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Whether `trackId` has been current long enough to be worth working on. */
function useSettled (trackId: string | undefined, urgent: boolean): boolean {
  const [ settledId, setSettledId ] = useState<string | undefined>(undefined)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Owns a timer. Settling is latched, so an analysis already under way is not thrown away when what asked for it closes.
  useEffect(() => {
    const timer = setTimeout(setSettledId, urgent ? 0 : SETTLE_MS, trackId)
    return () =>
      clearTimeout(timer)
  }, [ trackId, urgent ])

  return trackId !== undefined && settledId === trackId
}

/**
 * @param urgent Something on screen is waiting for the result, so start now
 *   rather than once the track has settled.
 */
export function useTrackAnalysis (track: Track | null, urgent: boolean): TrackAnalysisState {
  const data                = useData()
  const [ state, setState ] = useState<TrackAnalysisState & { readonly trackId?: string }>(IDLE)

  const trackId  = track?.id
  const duration = track?.duration
  const settled  = useSettled(trackId, urgent)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Starts a cancellable background job for the current track.
  useEffect(() => {
    if (!trackId || !settled)
      return

    const controller = new AbortController()
    const running    = {
      status:     'loading',
      startedAt:  Date.now(),
      estimateMs: estimateAnalysisMs(duration),
    } as const

    const report = (change: Partial<TrackAnalysisState>) => {
      if (!controller.signal.aborted)
        setState({ ...IDLE, ...change, trackId })
    }

    report(running)
    analyze(data, trackId, controller.signal, progress =>
      report({ ...running, progress }))
      .then(analysis =>
        report({ status: 'ready', analysis }))
      .catch((error: unknown) =>
        report({ status: 'error', error: messageOf(error) }))

    return () =>
      controller.abort()
  }, [ data, trackId, duration, settled ])

  return state.trackId === trackId ? state : IDLE
}
