/**
 * What can be done with some tracks, as menu entries.
 *
 * One vocabulary for every place a track can be right-clicked — a row, a
 * selection of rows, a card, an album — so the same thing is always in the same
 * place in the menu. Entries that only make sense for a single file are simply
 * absent when there is more than one.
 */
import { useCallback } from 'react'
import { messageOf } from '../../shared/errors'
import type { MenuEntry } from '../components/composite/ContextMenu'
import { useAudio, useLibrary, useSettings, useUI } from '../contexts'
import type { Track } from '../contexts'
import { useHost } from '../data'
import { notify } from '../services/notices'
import { bucketKey } from '../utils/grouping'


const RATINGS = [ 5, 4, 3, 2, 1 ] as const

interface TrackMenuOptions {

  /** Start a new playlist from these tracks; asking for its name is the caller's. */
  readonly onNewPlaylist: (tracks: readonly Track[]) => void

  /** Takes tracks out of the list being shown, named for the menu. */
  readonly removal?: {
    readonly label:    string
    readonly onRemove: (trackIds: readonly string[]) => void
  }
}

const starsText = (stars: number) =>
  stars === 1 ? '1 star' : `${stars} stars`

const describe = (tracks: readonly Track[]) =>
  tracks.length === 1 ? `“${tracks[0]?.title}”` : `${tracks.length} tracks`

export function useTrackMenu ({ onNewPlaylist, removal }: TrackMenuOptions): (tracks: readonly Track[]) => readonly MenuEntry[] {
  const { playQueue, enqueue, enqueueNext }                         = useAudio()
  const { playlists, addTracksToPlaylist, trackById, updateTracks } = useLibrary()
  const { selectFolder, selectGroup, editTracks }                   = useUI()
  const { writeTagsToFiles }                                        = useSettings()
  const { revealFile }                                              = useHost()

  return useCallback(tracks => {
    const ids = tracks.map(track =>
      track.id)
    const only = tracks.length === 1 ? tracks[0] : undefined

    // One that was opened from elsewhere can only be played.
    const isFiled = ids.every(id =>
      trackById.has(id))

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
    ]

    const removing: readonly MenuEntry[] = removal
      ? [{ label:    removal.label,
        icon:     'close',
        onSelect: () =>
          removal.onRemove(ids) }]
      : []

    const places: readonly MenuEntry[] = only
      ? [
        { label:    'Go to album',
          icon:     'disc',
          onSelect: () =>
            goTo('album', only.album) },
        { label:    'Go to artist',
          icon:     'microphone',
          onSelect: () =>
            goTo('artist', bucketKey(only, 'artist')) },
      ]
      : []

    const reveal: readonly MenuEntry[] = only && revealFile
      ? [{ label:    'Show in folder',
        icon:     'folder',
        onSelect: () =>
          revealFile(only.path) }]
      : []

    const rate = async (rating: number | undefined) => {
      try {
        await updateTracks(ids, { rating }, writeTagsToFiles)
      }
      catch (error) {
        notify({ tone: 'error', message: `Rating: ${messageOf(error)}` })
      }
    }

    const editing: readonly MenuEntry[] = [
      { label: only?.rating ? `Rating: ${starsText(only.rating)}` : 'Rate',
        icon:  'star',
        items: [
          ...RATINGS.map(stars =>
            ({
              label:    starsText(stars),
              onSelect: () =>
                void rate(stars),
            })),
          null,
          { label:    'No rating',
            onSelect: () =>
              void rate(undefined) },
        ]},
      { label:    only ? 'Edit tags' : `Edit tags of ${tracks.length} tracks`,
        icon:     'edit',
        onSelect: () =>
          editTracks(ids) },
    ]

    const sections = isFiled
      ? [ queueing, [ ...filing, ...removing ], [ ...places, ...reveal ], editing ]
      : [ queueing, removing, reveal ]

    return sections.filter(section =>
      section.length > 0).flatMap((section, i) =>
      i > 0 ? [ null, ...section ] : section)
  }, [
    playQueue, enqueue, enqueueNext, playlists, addTracksToPlaylist, trackById, selectFolder, selectGroup,
    editTracks, revealFile, onNewPlaylist, removal, updateTracks, writeTagsToFiles,
  ])
}
