/**
 * Opens Now Playing when playback *starts* on a different track.
 *
 * Pressing play on something new is a decision to look at it; pressing play on
 * what was already loaded is a decision to carry on listening, and the queue
 * moving to the next track on its own is not a decision at all. Only the first
 * of the three opens the overlay — and only for someone who wants it to.
 *
 * The rule is therefore two edges at once, which is why this needs refs rather
 * than a derivation: playback has to go from stopped to playing *and* the track
 * has to differ from the last one this opened for. `isPlaying` alone would fire
 * on every resume; the track id alone would fire on every auto-advance.
 */
import { useEffect, useRef } from 'react'
import { useAudio, useSettings, useUI } from '../contexts'


export function useAutoNowPlaying (): void {
  const { currentTrack, isPlaying } = useAudio()
  const { openPlayerOnPlay }        = useSettings()
  const { openOverlay }             = useUI()

  /** The track the overlay was last opened for. */
  const openedFor = useRef<string | null>(null)

  /** `isPlaying` as it was on the previous run, to catch the rising edge. */
  const wasPlaying = useRef(false)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Opens an overlay from a transition between two renders; a rising edge is not a value any render can read.
  useEffect(() => {
    const id = currentTrack?.id ?? null

    if (id && isPlaying) {
      if (openPlayerOnPlay && !wasPlaying.current && id !== openedFor.current)
        openOverlay('player')
      openedFor.current = id
    }
    // A restored session is a track that was already being listened to.
    else if (id && openedFor.current === null)
      openedFor.current = id

    wasPlaying.current = isPlaying
  }, [ currentTrack?.id, isPlaying, openPlayerOnPlay, openOverlay ])
}
