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
import { useOutputDevices } from '../hooks/useOutputDevices'
import { notify } from '../services/notices'
import { Bookmarks } from '../services/playback/bookmarks'
import { PlaybackEngine } from '../services/playback/engine'
import type { PlaybackState } from '../services/playback/state'
import { DEFAULT_SETTINGS } from '../services/settings'
import { noop } from '../utils/noop'
import { formatTime } from '../utils/time'
import { useOptionalSettings } from './SettingsContext'


const EngineContext = createContext<PlaybackEngine | null>(null)
const AudioContext  = createContext<AudioContextValue | null>(null)

/** Long enough to think better of where a track goes on from. */
const OFFER_LASTS_MS = 10_000

/** The engine's transport, passed through as it is. */
type Transport = Pick<
  PlaybackEngine,
  'play' | 'playQueue' | 'jumpTo' | 'pause' | 'resume' | 'toggle' | 'stop' | 'seek' | 'seekBy' | 'next' | 'previous' |
  'enqueue' | 'enqueueNext' | 'removeFromQueue' | 'moveInQueue' | 'clearQueue' | 'reductionOf' |
  'setRate' | 'markLoop' | 'setSleep'
>

/** Playback state plus the transport actions exposed to the UI. */
interface AudioContextValue extends PlaybackState, Transport {}

interface AudioProviderProps {
  readonly children: ReactNode
}

/** Settles once another track is on, or this one has been for a while. */
function untilLeft (engine: PlaybackEngine, trackId: string): Promise<void> {
  return new Promise(resolve => {
    const done = () => {
      stop()
      clearTimeout(timer)
      resolve()
    }
    const stop = engine.subscribe(() => {
      if (engine.getState().currentTrack?.id !== trackId)
        done()
    })
    const timer = setTimeout(done, OFFER_LASTS_MS)
  })
}

function useEngine (): PlaybackEngine {
  const data        = useData()
  const { carryOn } = useOptionalSettings() ?? DEFAULT_SETTINGS

  const [ bookmarks ] = useState(() =>
    new Bookmarks())
  const [ engine ] = useState(() =>
    new PlaybackEngine({
      bookmarks,
      openMedia: trackId =>
        data.openMedia(trackId),
      onFailure: (track, reason) =>
        notify({ tone: 'error', message: `Could not play “${track.title}” — ${reason}` }),
      onGiveUp: failures =>
        notify({ tone: 'error', message: `Stopped after ${failures} tracks in a row that would not play` }),
      onCarryOn: ({ id, title }, position) =>
        notify({
          // Of this track, so not to be offered over any other.
          until:   untilLeft(engine, id),
          message: `“${title}” goes on at ${formatTime(position)}, where you left it`,
          action:  { label:    'Start over',
            onSelect: () =>
              engine.seek(0) },
        }),
    }))

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Hands a preference to something the engine asks, outside of any render.
  useEffect(() => {
    bookmarks.isOn = carryOn
  }, [ bookmarks, carryOn ])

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

/**
 * Plays through the device that was chosen for as long as it is there, and through the
 * system's own otherwise — but not on its own accord: whoever pulls out their headphones
 * does not want the rest of the room to hear.
 */
function useOutput (engine: PlaybackEngine, isPlaying: boolean): void {
  const { output } = useOptionalSettings() ?? DEFAULT_SETTINGS
  const devices    = useOutputDevices({ active: output !== null, watching: isPlaying })
  const isGone     = output !== null && devices !== null && !devices.some(({ id }) =>
    id === output.id)
  const deviceId = output && !isGone ? output.id : ''

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Pauses a live engine when a device has gone, and only as it goes.
  useEffect(() => {
    if (!isGone || !engine.getState().isPlaying)
      return

    engine.pause()
    notify({ message: `“${output?.name}” is not connected any more. Press play to go on through the system's own output` })
  }, [ engine, isGone, output?.name ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Tells a live audio graph where to play.
  useEffect(() =>
    engine.setOutput(deviceId), [ engine, deviceId ])
}

export function AudioProvider ({ children }: AudioProviderProps) {
  const engine = useEngine()
  const state  = useSyncExternalStore(engine.subscribe, engine.getState)

  usePlaybackSettings(engine)
  useOutput(engine, state.isPlaying)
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
      setSleep:        engine.setSleep,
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
