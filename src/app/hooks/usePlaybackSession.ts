/**
 * Picks the queue up where the last session left it, and keeps the player's
 * copies of tracks in step with the library.
 *
 * Only ids are stored, like playlists: what comes back is the library's current
 * version of each track, and a file that has gone missing simply is not there.
 */
import { useEffect, useRef } from 'react'
import { useLibrary, usePlaybackEngine } from '../contexts'
import type { Track } from '../contexts'
import type { PlaybackEngine } from '../services/playback/engine'
import { readStoredJson, store } from '../utils/storage'


const STORAGE_KEY = 'desktop-audio-session'

/** How often the position is noted while playing, for an exit nobody announced. */
const SAVE_INTERVAL_MS = 5000

interface StoredSession {
  readonly queue:    readonly string[]
  readonly current:  string
  readonly position: number
  readonly history:  readonly string[]
}

const ids = (tracks: readonly Track[]) =>
  tracks.map(track =>
    track.id)

function saveSession (engine: PlaybackEngine): void {
  // Serialised when it is written, so it describes that moment and not this one.
  store(STORAGE_KEY, () => {
    const { queue, history, currentTrack } = engine.getState()

    return JSON.stringify({
      queue:    ids(queue),
      history:  ids(history),
      current:  currentTrack?.id ?? '',
      position: engine.getTime(),
    } satisfies StoredSession)
  })
}

function restoreSession (engine: PlaybackEngine, library: ReadonlyMap<string, Track>): void {
  const { queue = [], history = [], current, position = 0 } = (readStoredJson(STORAGE_KEY) ?? {}) as Partial<StoredSession>

  const resolve = (trackIds: readonly string[]) =>
    trackIds.map(id =>
      library.get(id)).filter(track =>
      track !== undefined)

  const tracks = resolve(queue)
  const index  = tracks.findIndex(track =>
    track.id === current)

  if (index >= 0)
    engine.restore({ tracks, index, position, history: resolve(history) })
}

export function usePlaybackSession (): void {
  const engine                  = usePlaybackEngine()
  const { hydrated, trackById } = useLibrary()
  const restored                = useRef(false)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Hands the engine, which is not React's, the library's current tracks — and, once, last session's queue.
  useEffect(() => {
    if (!hydrated)
      return

    if (!restored.current) {
      restored.current = true
      restoreSession(engine, trackById)
    }
    engine.refreshTracks(trackById)
  }, [ engine, hydrated, trackById ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Saves on every change of state, and on a clock for the position in between.
  useEffect(() => {
    if (!hydrated)
      return

    const save = () =>
      saveSession(engine)
    const timer = setInterval(() => {
      if (engine.getState().isPlaying)
        save()
    }, SAVE_INTERVAL_MS)
    const unsubscribe = engine.subscribe(save)

    // Requested once up front, so closing the window always has one to flush.
    window.addEventListener('beforeunload', save)
    return () => {
      clearInterval(timer)
      unsubscribe()
      window.removeEventListener('beforeunload', save)
    }
  }, [ engine, hydrated ])
}
