/** One track's lyrics, read with its full row — list rows do not carry them. */
import { useEffect, useState } from 'react'
import { useData } from '../data'
import type { Track } from '../services/types'
import { parseLyrics } from '../utils/lyrics'
import type { Lyrics } from '../utils/lyrics'


interface LoadedLyrics {
  readonly track:  Track
  readonly lyrics: Lyrics | null
}

const parseLyricsOf = ({ lyrics }: Pick<Track, 'lyrics'>): Lyrics | null =>
  lyrics ? parseLyrics(lyrics) : null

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
          setLoaded({ track, lyrics: parseLyricsOf(row ?? track) })
      })
      .catch(() => {
        if (live)
          setLoaded({ track, lyrics: null })
      })

    return () => {
      live = false
    }
  }, [ data, track ])

  return loaded !== null && loaded.track === track ? loaded.lyrics : undefined
}
