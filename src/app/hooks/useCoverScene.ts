import { useEffect, useState } from 'react'
import type { Track } from '../contexts'
import { readCover } from '../services/coverScene'
import { flatPalette } from '../utils/palette'
import type { ArtPalette } from '../utils/palette'
import { useArtwork } from './useArtwork'


/** The last backdrop is still fading out when the next one takes over. */
const RELEASE_AFTER_MS = 2000

const EMPTY: Scene = { palette: null, backdrop: null }

/** Everything around the current track's cover; empty with nothing playing. */
export interface Scene {
  readonly palette:  ArtPalette | null
  readonly backdrop: string | null
}

/**
 * The palette and the backdrop of the current track's cover.
 *
 * A track without one is tinted with the colour its title hashes to, rather
 * than snapping back to the default wash in the middle of listening. Until a new
 * cover has been read, the last scene stays.
 */
export function useCoverScene (track: Track | null): Scene {
  const art                 = useArtwork(track?.artId)
  const hasArt              = track?.artId !== undefined
  const fallback            = track?.coverColor
  const [ scene, setScene ] = useState<Scene>(EMPTY)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Reads the cover asynchronously, and owns the object URL that comes of it.
  useEffect(() => {
    const flat: Scene = { palette: fallback ? flatPalette(fallback) : null, backdrop: null }

    if (!art) {
      // One that has a cover is only waiting for it.
      if (!hasArt)
        setScene(flat)
      return
    }

    let live    = true
    const cover = readCover(art)

    cover
      .then(({ palette, backdrop }) => {
        if (live)
          setScene({ palette: palette ?? flat.palette, backdrop })
      })
      .catch(() => {
        if (live)
          setScene(flat)
      })

    return () => {
      live = false
      cover
        .then(({ backdrop }) =>
          setTimeout(URL.revokeObjectURL, RELEASE_AFTER_MS, backdrop))
        .catch(() => {
          // There was nothing to let go of.
        })
    }
  }, [ art, hasArt, fallback ])

  return scene
}
