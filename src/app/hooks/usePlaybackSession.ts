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
import { readStored, readStoredJson, store } from '../utils/storage'


/** Where playback is: a few words, written often. */
const SESSION_KEY = 'desktop-audio-session'

/** What it is walking through: as long as the library, and written when it changes. */
const QUEUE_KEY = 'desktop-audio-session-queue'

/** Between two ids. A path may hold about anything but this. */
const SEPARATOR = '\0'

/** How often the position is noted while playing, for an exit nobody announced. */
const SAVE_INTERVAL_MS = 5000

interface StoredSession {
  readonly current:  string
  readonly position: number
  readonly history:  readonly string[]

  /** Where the queue used to be. */
  readonly queue?: readonly string[]
}

const idOf = ({ id }: Track) =>
  id

/** Both are serialised when they are written, so they describe that moment. */
function saveSession (engine: PlaybackEngine): void {
  store(SESSION_KEY, () => {
    const { history, currentTrack } = engine.getState()

    return JSON.stringify({
      history:  history.map(idOf),
      current:  currentTrack?.id ?? '',
      position: engine.getTime(),
    } satisfies StoredSession)
  })
}

function saveQueue (engine: PlaybackEngine): void {
  store(QUEUE_KEY, () =>
    engine.getState().queue.map(idOf)
      .join(SEPARATOR))
}

function restoreSession (engine: PlaybackEngine, library: ReadonlyMap<string, Track>): void {
  const { queue = [], history = [], current, position = 0 } = (readStoredJson(SESSION_KEY) ?? {}) as Partial<StoredSession>

  const resolve = (trackIds: readonly string[]) =>
    trackIds.map(id =>
      library.get(id)).filter(track =>
      track !== undefined)

  const tracks = resolve(readStored(QUEUE_KEY)?.split(SEPARATOR) ?? queue)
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

    // One kept the old way, inside the session, has yet to be written here.
    let queue     = readStored(QUEUE_KEY) === null ? null : engine.getState().queue
    const save    = () => {
      saveSession(engine)
      if (queue !== engine.getState().queue)
        saveQueue(engine)
      queue = engine.getState().queue
    }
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
