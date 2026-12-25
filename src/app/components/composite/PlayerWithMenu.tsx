import type { MouseEvent } from 'react'
import { useAudio } from '../../contexts'
import { useHeightTier } from '../../hooks/useHeightTier'
import { afterPointerRelease } from '../../utils/events'
import { Player } from './Player'
import type { PlayerProps } from './Player'
import { useTrackMenuHost } from './TrackMenuHost'


/**
 * The player, and what can be done with the track that is in it.
 *
 * The menu is out here because the player renders the same in both of its places.
 */
export function PlayerWithMenu ({ expanded }: Pick<PlayerProps, 'expanded'>) {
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
    <Player expanded={ expanded } onContextMenu={ onContextMenu } />
    {host}
  </>
}
