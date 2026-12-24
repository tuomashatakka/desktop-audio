/**
 * The URL of a cover, from the `artId` a track names it by.
 *
 * Under Electron that is derivable on the spot, so the image is there on the
 * first render and the browser's own cache does the rest — twenty rows of one
 * album are one URL, fetched and decoded once. The browser build has to look
 * its covers up, and gets them a render later.
 */
import { useEffect, useState } from 'react'
import { useOptionalData } from '../data'


interface ResolvedArtwork {
  readonly artId: string
  readonly url:   string | null
}

export function useArtwork (artId: string | undefined): string | undefined {
  // Optional: a cover is decoration, so a row still renders without a data
  // source above it — which is also what keeps `TrackTable` testable alone.
  const data                      = useOptionalData()
  const [ resolved, setResolved ] = useState<ResolvedArtwork | null>(null)

  const source = artId && data ? data.artworkUrl(artId) : undefined

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Awaits a lookup, for the data source that needs one.
  useEffect(() => {
    if (!artId || !data)
      return

    const pending = data.artworkUrl(artId)
    if (typeof pending === 'string')
      return

    let live = true
    pending
      .then(url => {
        if (live)
          setResolved({ artId, url })
      })
      .catch(() => {
        // No cover, then.
      })

    return () => {
      live = false
    }
  }, [ data, artId ])

  if (typeof source === 'string')
    return source
  return resolved !== null && resolved.artId === artId ? resolved.url ?? undefined : undefined
}
