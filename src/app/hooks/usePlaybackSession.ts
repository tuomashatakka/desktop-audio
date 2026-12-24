/**
 * Picks the queue up where the last session left it, and keeps the player's
 * copies of tracks in step with the library.
 *
 * Only ids are stored, like playlists: what comes back is the library's current
 * version of each track, and a file that has gone missing simply is not there.
 */
import { useEffect, useRef, useState } from 'react'
import { useLibrary, usePlaybackEngine } from '../contexts'
import type { Track } from '../contexts'
import type { PlaybackEngine } from '../services/playback/engine'
import { readLong, storeLong } from '../utils/longStorage'
import { runInSlices, STEP } from '../utils/schedule'
import type { Steps } from '../utils/schedule'
import { readStoredJson, store } from '../utils/storage'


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
  storeLong(QUEUE_KEY, () =>
    engine.getState().queue.map(idOf)
      .join(SEPARATOR))
}

function* resolveSteps (trackIds: readonly string[], library: ReadonlyMap<string, Track>): Steps<readonly Track[]> {
  const tracks: Track[] = []

  for (const [ i, id ] of trackIds.entries()) {
    const track = library.get(id)
    if (track)
      tracks.push(track)
    if (i % STEP === 0)
      yield
  }
  return tracks
}

/**
 * Gives way to whatever has been started in the meantime.
 *
 * @returns The queue as it is stored, if that is what is in the engine now.
 */
async function restoreSession (engine: PlaybackEngine, library: ReadonlyMap<string, Track>): Promise<readonly Track[] | null> {
  const { queue = [], history = [], current, position = 0 } = (readStoredJson(SESSION_KEY) ?? {}) as Partial<StoredSession>

  const resolve = async (trackIds: readonly string[]) =>
    await runInSlices(resolveSteps(trackIds, library))

  const stored = await readLong(QUEUE_KEY)
  const tracks = await resolve(stored?.split(SEPARATOR) ?? queue)
  const index  = tracks.findIndex(track =>
    track.id === current)

  // Heard is heard, whatever has become of the queue, or is playing by now.
  engine.recall(await resolve(history))
  if (index >= 0)
    engine.restore({ tracks, index, position })
  return stored !== null && engine.getState().queue === tracks ? tracks : null
}

export function usePlaybackSession (): void {
  const engine                  = usePlaybackEngine()
  const { hydrated, trackById } = useLibrary()
  const isRestoring             = useRef(false)

  /** Until then nothing is saved, or leaving in that moment would forget last session for good. */
  const [ restored, setRestored ] = useState<{ readonly queue: readonly Track[] | null } | null>(null)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Reads last session's queue, once there is a library to find its tracks in.
  useEffect(() => {
    if (!hydrated || isRestoring.current)
      return

    isRestoring.current = true
    void restoreSession(engine, trackById).then(queue =>
      setRestored({ queue }))
  }, [ engine, hydrated, trackById ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Hands the engine, which is not React's, the library's current tracks.
  useEffect(() => {
    if (restored)
      engine.refreshTracks(trackById)
  }, [ engine, restored, trackById ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Work ahead of a need, for when the browser has nothing else to do.
  useEffect(() => {
    if (!restored || typeof requestIdleCallback !== 'function')
      return

    const request = requestIdleCallback(() =>
      void engine.prepare())
    return () =>
      cancelIdleCallback(request)
  }, [ engine, restored ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Saves on every change of state, and on a clock for the position in between.
  useEffect(() => {
    if (!restored)
      return

    let { queue } = restored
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

    // Something was started before there was anyone listening.
    if (engine.getState().currentTrack && queue !== engine.getState().queue)
      save()

    // Requested once up front, so closing the window always has one to flush.
    window.addEventListener('beforeunload', save)
    return () => {
      clearInterval(timer)
      unsubscribe()
      window.removeEventListener('beforeunload', save)
    }
  }, [ engine, restored ])
}
