import type { MouseEvent } from 'react'
import { useAudio } from '../contexts'
import { Player } from '../components/composite/Player'
import { useTrackMenuHost } from '../components/composite/TrackMenuHost'
import { useHeightTier } from '../hooks/useHeightTier'
import { afterPointerRelease } from '../utils/events'


/**
 * The player at the foot of the window, and what can be done with the track that is in it.
 *
 * The menu is out here because the player renders the same in both of its places.
 */
export function PlayerBar () {
  const { currentTrack }   = useAudio()
  const { openMenu, host } = useTrackMenuHost()
  const tier               = useHeightTier()

  const onContextMenu = (event: MouseEvent) => {
    // A window as low as that has no room for one.
    if (!currentTrack || tier === 'mini')
      return

    event.preventDefault()

    const point = { x: event.clientX, y: event.clientY }
    afterPointerRelease(event.buttons, () =>
      openMenu([ currentTrack ], point))
  }

  return <>
    <div className='player-bar' onContextMenu={ onContextMenu }>
      <Player />
    </div>

    {host}
  </>
}
