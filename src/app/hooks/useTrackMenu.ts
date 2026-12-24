/**
 * What can be done with some tracks, as menu entries.
 *
 * One vocabulary for every place a track can be right-clicked — a row, a
 * selection of rows, a card, an album — so the same thing is always in the same
 * place in the menu. Entries that only make sense for a single file are simply
 * absent when there is more than one.
 */
import { useCallback } from 'react'
import type { MenuEntry } from '../components/composite/ContextMenu'
import { useAudio, useLibrary, useUI } from '../contexts'
import type { Track } from '../contexts'
import { useHost } from '../data'
import { notify } from '../services/notices'
import { bucketKey } from '../utils/grouping'


interface TrackMenuOptions {

  /** Start a new playlist from these tracks; asking for its name is the caller's. */
  readonly onNewPlaylist: (tracks: readonly Track[]) => void

  /** Takes tracks out of the list being shown, named for the menu. */
  readonly removal?: {
    readonly label:    string
    readonly onRemove: (trackIds: readonly string[]) => void
  }
}

const describe = (tracks: readonly Track[]) =>
  tracks.length === 1 ? `“${tracks[0]?.title}”` : `${tracks.length} tracks`

export function useTrackMenu ({ onNewPlaylist, removal }: TrackMenuOptions): (tracks: readonly Track[]) => readonly MenuEntry[] {
  const { playQueue, enqueue, enqueueNext }       = useAudio()
  const { playlists, addTracksToPlaylist }        = useLibrary()
  const { selectFolder, selectGroup, editTracks } = useUI()
  const { revealFile }                            = useHost()

  return useCallback(tracks => {
    const ids = tracks.map(track =>
      track.id)
    const only = tracks.length === 1 ? tracks[0] : undefined

    const goTo = (grouping: 'album' | 'artist', label: string) => {
      if (!only)
        return
      selectFolder(null)
      selectGroup({ grouping, key: bucketKey(only, grouping), label })
    }

    const queueing: readonly MenuEntry[] = [
      { label:    'Play',
        icon:     'play',
        onSelect: () =>
          playQueue(tracks) },
      { label:    'Play next',
        icon:     'next',
        onSelect: () => {
          enqueueNext(tracks)
          notify({ message: `${describe(tracks)} will play next` })
        } },
      { label:    'Add to queue',
        icon:     'queue',
        onSelect: () => {
          enqueue(tracks)
          notify({ message: `Added ${describe(tracks)} to the queue` })
        } },
    ]

    const filing: readonly MenuEntry[] = [
      { label: 'Add to playlist',
        icon:  'music',
        items: [
          { label:    'New playlist…',
            icon:     'add',
            onSelect: () =>
              onNewPlaylist(tracks) },
          ...playlists.length > 0 ? [ null ] : [],
          ...playlists.map(playlist =>
            ({
              label:    playlist.name,
              icon:     playlist.icon,
              onSelect: () => {
                addTracksToPlaylist(playlist.id, ids)
                notify({ message: `Added ${describe(tracks)} to ${playlist.name}` })
              },
            })),
        ]},
      ...removal
        ? [{ label:    removal.label,
          icon:     'close' as const,
          onSelect: () =>
            removal.onRemove(ids) }]
        : [],
    ]

    const places: readonly MenuEntry[] = only
      ? [
        null,
        { label:    'Go to album',
          icon:     'disc',
          onSelect: () =>
            goTo('album', only.album) },
        { label:    'Go to artist',
          icon:     'microphone',
          onSelect: () =>
            goTo('artist', bucketKey(only, 'artist')) },
        ...revealFile
          ? [{ label:    'Show in folder',
            icon:     'folder' as const,
            onSelect: () =>
              revealFile(only.path) }]
          : [],
      ]
      : []

    return [
      ...queueing,
      null,
      ...filing,
      ...places,
      null,
      { label:    only ? 'Edit tags' : `Edit tags of ${tracks.length} tracks`,
        icon:     'edit',
        onSelect: () =>
          editTracks(ids) },
    ]
  }, [
    playQueue, enqueue, enqueueNext, playlists, addTracksToPlaylist, selectFolder, selectGroup,
    editTracks, revealFile, onNewPlaylist, removal,
  ])
}
