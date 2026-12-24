/**
 * NowPlayingContext — everything that is looked up *about* the current track.
 *
 * The player is mounted twice and both copies render the same thing, so the
 * backdrop, the waveform, the harmony and the lyrics are each fetched here once rather than
 * in the component that draws them.
 */
import { createContext, useContext, useMemo } from 'react'
import type { ReactNode } from 'react'
import { useCoverScene } from '../hooks/useCoverScene'
import type { Scene } from '../hooks/useCoverScene'
import { useLyrics } from '../hooks/useLyrics'
import { useTrackAnalysis } from '../hooks/useTrackAnalysis'
import type { TrackAnalysisState } from '../hooks/useTrackAnalysis'
import { useWaveform } from '../hooks/useWaveform'
import type { Lyrics } from '../utils/lyrics'
import { useAudio, usePlaybackEngine } from './AudioContext'
import { useSettings } from './SettingsContext'
import { useUI } from './UIContext'


const NowPlayingContext = createContext<NowPlaying | null>(null)

interface NowPlaying {

  /** The cover's colours, and the backdrop made of it. */
  readonly scene:    Scene
  readonly waveform: Float32Array | null
  readonly analysis: TrackAnalysisState

  /** `undefined` while they are still being read. */
  readonly lyrics: Lyrics | null | undefined
}

interface NowPlayingProviderProps {
  readonly children: ReactNode
}

export function NowPlayingProvider ({ children }: NowPlayingProviderProps) {
  const { currentTrack, queue, queueIndex } = useAudio()
  const { learnGain }                       = usePlaybackEngine()
  const { showBeatMarkers }                 = useSettings()
  const { playerMode }                      = useUI()

  const scene    = useCoverScene(currentTrack)
  const waveform = useWaveform(currentTrack, queue[queueIndex + 1], learnGain)
  const lyrics   = useLyrics(currentTrack)
  const analysis = useTrackAnalysis(currentTrack, showBeatMarkers || playerMode === 'analysis')

  const value = useMemo(() =>
    ({ scene, waveform, lyrics, analysis }), [ scene, waveform, lyrics, analysis ])

  return <NowPlayingContext.Provider value={ value }>{children}</NowPlayingContext.Provider>
}

/** What is known about the current track. Throws outside {@link NowPlayingProvider}. */
export function useNowPlaying (): NowPlaying {
  const context = useContext(NowPlayingContext)
  if (!context)
    throw new Error('useNowPlaying must be used within NowPlayingProvider')
  return context
}
