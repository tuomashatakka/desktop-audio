/* eslint-disable react-strict/no-style-prop -- The cover colour is per-track data, not a presentation choice a stylesheet could know. */
import { useArtwork } from '../../hooks/useArtwork'


/** Square and cropped by `.album-art` (views.css); the caller's class sizes it. */
interface AlbumArtProps {
  readonly artId?:     string
  readonly color?:     string
  readonly className?: string
}

/**
 * A cover, or the track's own colour standing in for one.
 *
 * The colour sits *behind* the image rather than being swapped for it, so a
 * cover that is still loading shows the colour and one that never arrives
 * simply leaves it. `decoding='async'` keeps the decode off the frame that
 * scrolled the row into view.
 */
export function AlbumArt ({ artId, color, className = '' }: AlbumArtProps) {
  const src = useArtwork(artId)

  return <span className={ `album-art ${className}`.trim() } style={{ backgroundColor: color }}>
    {src && <img src={ src } alt='' decoding='async' loading='lazy' draggable={ false } />}
  </span>
}
