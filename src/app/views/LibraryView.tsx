import { useCallback, useDeferredValue, useMemo, useState } from 'react'
import { useUI, useLibrary, useAudio, useSettings, isGridDensity } from '../contexts'
import type { GroupScope, Playlist, Scope, Track } from '../contexts'
import { useSearched } from '../hooks/useSearched'
import { useSmartList } from '../hooks/useSmartList'
import { useTrackMenu } from '../hooks/useTrackMenu'
import { Button, PromptDialog } from '../components/atomic'
import type { PopoverPoint } from '../components/atomic/Popover'
import { ContextMenu } from '../components/composite/ContextMenu'
import type { MenuState } from '../components/composite/ContextMenu'
import { TrackTable } from '../components/composite/TrackTable'
import { LibraryGrid } from '../components/composite/LibraryGrid'
import { subfolderRows } from '../services/folderTree'
import { isSmartList, OWN_LISTS } from '../services/ownLists'
import type { OwnList } from '../services/ownLists'
import { bucketKey } from '../utils/grouping'
import { isWithin } from '../utils/paths'
import { LibraryToolbar } from './LibraryToolbar'


const NONE: readonly Track[] = []

/** The last place looked at in each list, which is the one to be gone back to. */
const lastPlace = new WeakMap<readonly Track[], { readonly name: string; readonly tracks: readonly Track[] }>()

/** What of a list is in a folder and a group — the very same one, if that is asked for again. */
function placeIn (tracks: readonly Track[], folder: string | null, group: GroupScope | null): readonly Track[] {
  const name  = JSON.stringify([ folder, group?.grouping, group?.key ])
  const known = lastPlace.get(tracks)
  if (known?.name === name)
    return known.tracks

  const inside = tracks.filter(track =>
    (!folder || isWithin(track.path, folder)) &&
    (!group || bucketKey(track, group.grouping) === group.key))
  lastPlace.set(tracks, { name, tracks: inside })
  return inside
}

/** Why the list in front of the user is empty, in its own words. */
function emptyHint (searching: boolean, { selectedList: list, selectedGroup, selectedFolderPath }: Scope, playlist: Playlist | undefined): string {
  if (searching)
    return 'Nothing here matches that search'
  if (selectedGroup)
    return `Nothing is filed under “${selectedGroup.label}” any more`
  if (selectedFolderPath)
    return 'There is no music in this folder'
  if (list)
    return OWN_LISTS[list].empty
  return playlist
    ? 'This playlist is empty — drag tracks onto it from the library'
    : 'No music was found in your library folders'
}

/**
 * The tracks the view is showing, and what can be done to the list they are in.
 *
 * A playlist and a playback list are each their own list. Otherwise the folder
 * and the drilled-into group are *both* applied — a card counted inside a
 * folder has to open the same set it advertised.
 */
function useShownList () {
  const { selectedFolderPath, selectedPlaylistId, selectedList, selectedGroup }                                     = useUI()
  const { filteredTracks, playlists, removeTracksFromPlaylist, moveTracksInPlaylist, searchQuery, tracks: library } = useLibrary()
  const { queue, history, removeFromQueue, moveInQueue }                                                            = useAudio()

  const playlist = playlists.find(candidate =>
    candidate.id === selectedPlaylistId)

  const smart        = useSmartList(selectedList, library)
  const naturalOrder = selectedList ?? (playlist ? `playlist:${playlist.id}` : null)

  /** The list that was picked, if that is what is showing; `null` while it is being put together. */
  const own = selectedList === null
    ? playlist?.tracks
    : isSmartList(selectedList) ? smart : { queue, history }[selectedList]
  const ownFound = useSearched(naturalOrder ?? '', own ?? NONE, searchQuery)

  const tracks = useMemo(() => {
    if (own !== undefined)
      return ownFound
    if (!selectedFolderPath && !selectedGroup)
      return filteredTracks

    return placeIn(filteredTracks, selectedFolderPath, selectedGroup)
  }, [ own, ownFound, selectedGroup, selectedFolderPath, filteredTracks ])

  /** Moving rows about in a filtered list would move them somewhere unseen. */
  const whole = searchQuery.trim() === ''

  const editing = useMemo(() => {
    if (selectedList === 'queue')
      return {
        removal:   { label: 'Remove from queue', onRemove: removeFromQueue },
        onReorder: moveInQueue,
      }

    if (playlist)
      return {
        removal: {
          label:    'Remove from playlist',
          onRemove: (trackIds: readonly string[]) =>
            removeTracksFromPlaylist(playlist.id, trackIds),
        },
        onReorder: (trackIds: readonly string[], beforeId: string | null) =>
          moveTracksInPlaylist(playlist.id, trackIds, beforeId),
      }

    return {}
  }, [ selectedList, playlist, removeFromQueue, moveInQueue, removeTracksFromPlaylist, moveTracksInPlaylist ])

  return {
    tracks,
    playlist,
    removal:   editing.removal,
    onReorder: whole ? editing.onReorder : undefined,
    isPending: own === null,
    naturalOrder,
  }
}

/** The folders to list above the tracks, while the table is showing a folder. */
function useFolderRows (isOwnList: boolean) {
  const { selectedFolderPath, selectedGroup, grouping } = useUI()
  const { folders, searchQuery }                        = useLibrary()
  const { showSubfolders }                              = useSettings()

  // Grouping by album or artist reorders the list around something a folder is
  // not part of, a playlist or a playback list has no location at all, and what a
  // search found should not start below every folder it was found in.
  const browsing = showSubfolders && searchQuery.trim() === '' && !isOwnList && !selectedGroup && (grouping === 'none' || grouping === 'path')

  return useMemo(() =>
    browsing ? subfolderRows(folders, selectedFolderPath) : [], [ browsing, folders, selectedFolderPath ])
}

/**
 * The library: its toolbar, and the collection as either a list or a grid.
 *
 * Which one is a function of density — the two `grid-*` values *are* the grid
 * — except that a drilled-into scope always renders as a list, since drilling
 * in is how you ask to see the tracks. Density is deliberately left alone
 * while that is true, so backing out restores the card size you chose.
 */
export function LibraryView () {
  const {
    trail, visitId, selectedList, selectedGroup, selectFolder, selectGroup, selectPlaylist,
    density, grouping, openOverlay,
  }                                                      = useUI()
  const { addPlaylist, hydrated, scanning, searchQuery } = useLibrary()
  const { playQueue, jumpTo, currentTrack, isPlaying }   = useAudio()
  const { libraryPaths, ready }                          = useSettings()

  const { tracks, playlist, removal, onReorder, naturalOrder, isPending } = useShownList()
  const folders                                                           = useFolderRows(naturalOrder !== null)

  /** The tracks "New playlist…" was chosen for, held while the prompt is up. */
  const [ playlistFor, setPlaylistFor ] = useState<readonly Track[] | null>(null)
  const [ menu, setMenu ]               = useState<MenuState | null>(null)
  const itemsFor                        = useTrackMenu({ onNewPlaylist: setPlaylistFor, removal })

  const openMenu = useCallback((targets: readonly Track[], point: PopoverPoint) =>
    setMenu({ items: itemsFor(targets), point }), [ itemsFor ])
  const closeMenu = useCallback(() =>
    setMenu(null), [])

  const handlePlay = useCallback((list: readonly Track[], index: number) => {
    const track = list[index]

    // Picking something out of the queue moves within it; playing the queue as
    // a new list would drop the shuffle order it is being walked in.
    if (selectedList === 'queue' && track)
      jumpTo(track.id)
    else
      playQueue(list, index)
  }, [ selectedList, jumpTo, playQueue ])

  const goToLibrarySettings = () => {
    openOverlay('settings')
    location.hash = '#settings-library'
  }

  const isLoading = !ready || !hydrated || scanning
  const scoped    = naturalOrder !== null || selectedGroup !== null

  const collection = isGridDensity(density) && !scoped
    ? <LibraryGrid
      key={ visitId }
      visit={ visitId }
      tracks={ tracks }
      query={ searchQuery }
      grouping={ grouping }
      density={ density }
      onOpen={ selectGroup }
      onPlay={ handlePlay }
      onContextMenu={ openMenu } />
    : <TrackTable
      key={ visitId }
      visit={ visitId }
      tracks={ tracks }
      query={ searchQuery }
      isLoading={ isLoading || isPending }
      currentTrack={ currentTrack }
      isPlaying={ isPlaying }
      roots={ libraryPaths }
      density={ density }
      grouping={ grouping }
      folders={ folders }
      naturalOrder={ naturalOrder }
      onPlay={ handlePlay }
      onContextMenu={ openMenu }
      onNavigate={ selectFolder }
      onRemove={ removal?.onRemove }
      onReorder={ onReorder } />

  const body = () => {
    if (ready && libraryPaths.length === 0 && naturalOrder === null)
      return <div className='library-empty'>
        <article className='library-empty-card'>
          <h2>No library folder yet</h2>
          <p>Add a folder in Settings to start scanning for music, or drop one on this window.</p>

          <Button type='button' variant='secondary' onClick={ goToLibrarySettings }>
            Open Settings
          </Button>
        </article>
      </div>

    if (tracks.length === 0 && folders.length === 0 && !isPending && !(isLoading && naturalOrder === null))
      return <p className='status-message'>
        No tracks found
        <small>{emptyHint(searchQuery.trim() !== '', trail.here.place, playlist)}</small>
      </p>

    return collection
  }

  // The button that was pressed answers at once, and what it asks for is put together
  // while the page goes on listening. All of a piece: what it is given goes with it.
  const shown = useDeferredValue(body())

  return <section className='library' aria-label='Library'>
    <LibraryToolbar tracks={ tracks } />
    {shown}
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
  </section>
}
