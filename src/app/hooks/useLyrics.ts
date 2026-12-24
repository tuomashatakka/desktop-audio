/** One track's lyrics, read with its full row — list rows do not carry them. */
import { useEffect, useState } from 'react'
import { useData } from '../data'
import type { Track } from '../services/types'
import { parseLyrics } from '../utils/lyrics'
import type { Lyrics } from '../utils/lyrics'


interface LoadedLyrics {
  readonly trackId: string
  readonly text:    string | undefined
  readonly lyrics:  Lyrics | null
}

/** What has been read already is kept, for whoever is in the middle of reading it. */
const loadedOf = (trackId: string, text: string | undefined) =>
  (current: LoadedLyrics | null): LoadedLyrics =>
    current?.trackId === trackId && current.text === text
      ? current
      : { trackId, text, lyrics: text ? parseLyrics(text) : null }

/** `undefined` while they are being read, `null` once there turn out to be none. */
export function useLyrics (track: Track | null): Lyrics | null | undefined {
  const data                  = useData()
  const [ loaded, setLoaded ] = useState<LoadedLyrics | null>(null)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Reads the full row asynchronously. Keyed on the track object, so saving an edit reads it again.
  useEffect(() => {
    if (!track)
      return

    let live = true

    data.readTrack(track.id)
      .then(row => {
        if (live)
          setLoaded(loadedOf(track.id, (row ?? track).lyrics))
      })
      .catch(() => {
        // Not to be had just now, which takes nothing away from what is being read.
        if (live)
          setLoaded(current =>
            current?.trackId === track.id ? current : loadedOf(track.id, undefined)(current))
      })

    return () => {
      live = false
    }
  }, [ data, track ])

  return loaded?.trackId === track?.id ? loaded?.lyrics : undefined
}
