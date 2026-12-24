/**
 * The OS's own media controls — Now Playing on macOS, SMTC on Windows, MPRIS on
 * Linux — and the hardware keys that go with them.
 *
 * All of it is one web API. Chromium publishes `navigator.mediaSession` to
 * whichever of those the platform has and routes the keys back, but only while
 * this app actually holds the audio: unlike a global shortcut, it does not take
 * the play key away from every other player on the machine.
 */
import { useEffect } from 'react'
import { useData } from '../data'
import type { DataSource } from '../data'
import type { PlaybackEngine, PlaybackState } from '../services/playback/engine'
import type { Track } from '../services/types'
import { releaseLater } from '../utils/files'
import { noop } from '../utils/noop'


/** Seconds a skip-forward/back button moves by when the OS does not say. */
const DEFAULT_SKIP_S = 10

const session = (): MediaSession | undefined =>
  typeof navigator === 'undefined' ? undefined : navigator.mediaSession

function actionHandlers (engine: PlaybackEngine): Partial<Record<MediaSessionAction, MediaSessionActionHandler>> {
  const skip = (direction: 1 | -1) =>
    ({ seekOffset }: MediaSessionActionDetails) =>
      engine.seekBy(direction * (seekOffset ?? DEFAULT_SKIP_S))

  return {
    play:          engine.resume,
    pause:         engine.pause,
    stop:          engine.stop,
    previoustrack: engine.previous,
    nexttrack:     engine.next,
    seekforward:   skip(1),
    seekbackward:  skip(-1),
    seekto:        ({ seekTime }) =>
      engine.seek(seekTime ?? 0),
  }
}

/**
 * The cover as a `blob:` URL. The OS panel is drawn by the browser process,
 * which will only fetch `http`, `data` and `blob` artwork — not `media://`.
 */
async function coverBlobUrl (data: DataSource, artId: string): Promise<string | null> {
  const url = await data.artworkUrl(artId)
  return url && URL.createObjectURL(await (await fetch(url)).blob())
}

function describe (track: Track, artwork: string | null): MediaMetadata {
  return new MediaMetadata({
    title:   track.title,
    artist:  track.artist,
    album:   track.album,
    artwork: artwork ? [{ src: artwork }] : [],
  })
}

export function useMediaSession (engine: PlaybackEngine, { currentTrack, isPlaying, duration, rate }: PlaybackState): void {
  const data = useData()

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Registers handlers on `navigator.mediaSession`, an object the browser owns.
  useEffect(() => {
    const target   = session()
    const handlers = Object.entries(actionHandlers(engine)) as [MediaSessionAction, MediaSessionActionHandler][]

    for (const [ action, handler ] of handlers)
      target?.setActionHandler(action, handler)
    return () => {
      for (const [ action ] of handlers)
        target?.setActionHandler(action, null)
    }
  }, [ engine ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Writes `navigator.mediaSession.metadata`, then again once the cover has loaded.
  useEffect(() => {
    const target = session()
    if (!target)
      return

    target.metadata = currentTrack && describe(currentTrack, null)
    if (!currentTrack?.artId)
      return

    let live    = true
    const cover = coverBlobUrl(data, currentTrack.artId)

    cover
      .then(url => {
        if (live)
          target.metadata = describe(currentTrack, url)
      })
      .catch(noop) // The panel simply has no picture.

    return () => {
      live = false
      cover
        .then(url =>
          url && releaseLater(url))
        .catch(noop)
    }
  }, [ data, currentTrack ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Mirrors play state and position onto `navigator.mediaSession`.
  useEffect(() => {
    const target = session()
    if (!target)
      return

    target.playbackState = currentTrack ? isPlaying ? 'playing' : 'paused' : 'none'

    // The OS extrapolates from here, so it only needs telling when something
    // other than the passage of time has moved the position.
    const report = () => {
      if (duration > 0)
        target.setPositionState({ duration, position: Math.min(engine.getTime(), duration), playbackRate: rate })
    }

    report()
    return engine.subscribeSeek(report)
  }, [ engine, currentTrack, isPlaying, duration, rate ])
}
