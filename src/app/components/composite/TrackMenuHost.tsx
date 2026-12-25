import { useCallback, useState } from 'react'
import { useLibrary, useUI } from '../../contexts'
import type { Track } from '../../contexts'
import { useTrackMenu } from '../../hooks/useTrackMenu'
import type { TrackMenuOptions } from '../../hooks/useTrackMenu'
import { PromptDialog } from '../atomic/PromptDialog'
import type { PopoverPoint } from '../atomic/Popover'
import { ContextMenu } from './ContextMenu'
import type { MenuState } from './ContextMenu'


/**
 * The menu for tracks, and the one question it can end in: what the playlist they are to
 * go into is called. For whoever has tracks to be right-clicked.
 *
 * @returns How to open it, and what has to be rendered somewhere for it to open.
 */
export function useTrackMenuHost (removal?: TrackMenuOptions['removal']) {
  const { addPlaylist }    = useLibrary()
  const { selectPlaylist } = useUI()

  /** The tracks "New playlist…" was chosen for, held while the prompt is up. */
  const [ playlistFor, setPlaylistFor ] = useState<readonly Track[] | null>(null)
  const [ menu, setMenu ]               = useState<MenuState | null>(null)
  const itemsFor                        = useTrackMenu({ onNewPlaylist: setPlaylistFor, removal })

  const openMenu = useCallback((targets: readonly Track[], point: PopoverPoint) =>
    setMenu({ items: itemsFor(targets), point }), [ itemsFor ])
  const closeMenu = useCallback(() =>
    setMenu(null), [])

  const host = <>
    <ContextMenu menu={ menu } onClose={ closeMenu } />

    {/* The new playlist starts with the tracks the menu was opened on, so what
        was asked for is what is there when it opens. */}
    <PromptDialog
      open={ playlistFor !== null }
      title='New Playlist'
      placeholder='Playlist name...'
      onConfirm={ name =>
        selectPlaylist(addPlaylist(name, { trackIds: playlistFor?.map(track =>
          track.id) })) }
      onClose={ () =>
        setPlaylistFor(null) } />
  </>

  return { openMenu, host }
}
