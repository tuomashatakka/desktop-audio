/**
 * AudioContext — the playback engine, wired into React.
 *
 * `useAudio` is everything about playback that changes when *something
 * happens*. Where in the track it is changes four times a second and has its
 * own hook, {@link usePlaybackTime}: read it in the smallest component that
 * draws it, because everything that subscribes re-renders at that rate.
 */
import type { ReactNode } from 'react'
import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useData } from '../data'
import { useMediaSession } from '../hooks/useMediaSession'
import { notify } from '../services/notices'
import { PlaybackEngine } from '../services/playback/engine'
import type { PlaybackState } from '../services/playback/engine'
import { DEFAULT_SETTINGS } from '../services/settings'
import { noop } from '../utils/noop'
import { useOptionalSettings } from './SettingsContext'


const EngineContext = createContext<PlaybackEngine | null>(null)
const AudioContext  = createContext<AudioContextValue | null>(null)

/** The engine's transport, passed through as it is. */
type Transport = Pick<
  PlaybackEngine,
  'play' | 'playQueue' | 'jumpTo' | 'pause' | 'resume' | 'toggle' | 'stop' | 'seek' | 'seekBy' | 'next' | 'previous' |
  'enqueue' | 'enqueueNext' | 'removeFromQueue' | 'moveInQueue' | 'clearQueue' | 'reductionOf' |
  'setRate' | 'markLoop'
>

/** Playback state plus the transport actions exposed to the UI. */
interface AudioContextValue extends PlaybackState, Transport {}

interface AudioProviderProps {
  readonly children: ReactNode
}

function useEngine (): PlaybackEngine {
  const data       = useData()
  const [ engine ] = useState(() =>
    new PlaybackEngine({
      openMedia: trackId =>
        data.openMedia(trackId),
      onFailure: (track, reason) =>
        notify({ tone: 'error', message: `Could not play “${track.title}” — ${reason}` }),
      onGiveUp: failures =>
        notify({ tone: 'error', message: `Stopped after ${failures} tracks in a row that would not play. Is the drive they are on connected?` }),
    }))

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Unmount teardown for media elements and an audio graph, neither of which React owns.
  useEffect(() =>
    () =>
      engine.dispose(), [ engine ])

  return engine
}

/** Preferences are read from settings and pushed onto the engine, never the reverse. */
function usePlaybackSettings (engine: PlaybackEngine): void {
  const { volume, muted, repeatMode, shuffle, crossfade, dsp, evenVolume } = useOptionalSettings() ?? DEFAULT_SETTINGS

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Writes to live audio nodes, which no render can reach.
  useEffect(() =>
    engine.setVolume(muted ? 0 : volume), [ engine, volume, muted ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- As above, for the DSP chain; it diffs, so a knob drag stays cheap.
  useEffect(() =>
    engine.setDsp(dsp), [ engine, dsp ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Hands the engine how to walk its queue.
  useEffect(() => {
    engine.setRepeat(repeatMode)
    engine.setShuffle(shuffle)
    engine.setCrossfade(crossfade)
    engine.setEvenVolume(evenVolume)
  }, [ engine, repeatMode, shuffle, crossfade, evenVolume ])
}

export function AudioProvider ({ children }: AudioProviderProps) {
  const engine = useEngine()
  const state  = useSyncExternalStore(engine.subscribe, engine.getState)

  usePlaybackSettings(engine)
  useMediaSession(engine, state)

  const value = useMemo<AudioContextValue>(() =>
    ({
      ...state,
      play:            engine.play,
      playQueue:       engine.playQueue,
      jumpTo:          engine.jumpTo,
      pause:           engine.pause,
      resume:          engine.resume,
      toggle:          engine.toggle,
      stop:            engine.stop,
      seek:            engine.seek,
      seekBy:          engine.seekBy,
      next:            engine.next,
      previous:        engine.previous,
      enqueue:         engine.enqueue,
      enqueueNext:     engine.enqueueNext,
      removeFromQueue: engine.removeFromQueue,
      moveInQueue:     engine.moveInQueue,
      clearQueue:      engine.clearQueue,
      reductionOf:     engine.reductionOf,
      setRate:         engine.setRate,
      markLoop:        engine.markLoop,
    }), [ state, engine ])

  return <EngineContext.Provider value={ engine }>
    <AudioContext.Provider value={ value }>{children}</AudioContext.Provider>
  </EngineContext.Provider>
}

/** Access playback state + transport. Throws if used outside {@link AudioProvider}. */
export function useAudio () {
  const context = useContext(AudioContext)
  if (!context)
    throw new Error('useAudio must be used within AudioProvider')
  return context
}

/** The engine itself, for the few hooks that wire it to something else. */
export function usePlaybackEngine (): PlaybackEngine {
  const engine = useContext(EngineContext)
  if (!engine)
    throw new Error('usePlaybackEngine must be used within AudioProvider')
  return engine
}

const never = () =>
  noop
const zero = () =>
  0

/**
 * Seconds into the current track. Re-renders its caller several times a second.
 *
 * @param active Pass `false` from something that is mounted but not showing —
 *   the player's other copy, a closed layer — and it costs nothing at all.
 */
export function usePlaybackTime (active = true): number {
  const engine = usePlaybackEngine()
  return useSyncExternalStore(active ? engine.subscribeTime : never, active ? engine.getTime : zero)
}
