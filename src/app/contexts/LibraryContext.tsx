/**
 * LibraryContext — the library as React sees it.
 *
 * The tracks and folders come from {@link LibraryStore}, which listens to the
 * data source; playlists and the search query live here. Snapshots are taken
 * in a transition, so a scan streaming in never competes with a click.
 */
import type { ReactNode } from 'react'
import {
  createContext, startTransition, useCallback, useContext, useDeferredValue, useEffect, useMemo, useState,
} from 'react'
import { useData } from '../data'
import { useSavedSearches } from '../hooks/useSavedSearches'
import type { SearchActions } from '../hooks/useSavedSearches'
import { useStoredState } from '../hooks/useStoredState'
import { LibraryStore } from '../services/libraryStore'
import type { LibrarySnapshot } from '../services/libraryStore'
import { notify } from '../services/notices'
import {
  addFolder, addPlaylist, addTracks, moveFolder, moveTracks, normalizePlaylists,
  patchFolder, patchPlaylist, removeFolder, removePlaylist, removeTracks, undoRemoval,
} from '../services/playlists'
import type { NewPlaylistOptions, PlaylistChange, PlaylistStore } from '../services/playlists'
import type { SavedSearch } from '../services/savedSearches'
import type { Playlist, PlaylistFolder, PlaylistIcon, Track, TrackPatch } from '../services/types'
import { generateId } from '../utils/generateId'
import { useSearched } from '../hooks/useSearched'
import { noop } from '../utils/noop'
import { runInSlices } from '../utils/schedule'
import { indexSteps } from '../utils/search'
import { useSettings } from './SettingsContext'


export type { FolderNode, Playlist, PlaylistFolder, PlaylistIcon, Track } from '../services/types'

const PLAYLIST_KEY = 'desktop-audio-playlists'

const LibraryContext = createContext<LibraryContextValue | null>(null)

/** Every change that can be made to playlists and their folders. */
interface PlaylistActions {

  /** Creates a playlist and returns its id, so a caller can select it. */
  readonly addPlaylist:              (name: string, options?: NewPlaylistOptions) => string
  readonly removePlaylist:           (id: string) => void
  readonly renamePlaylist:           (id: string, name: string) => void
  readonly setPlaylistIcon:          (id: string, icon: PlaylistIcon) => void
  readonly movePlaylist:             (id: string, folderId: string | null) => void
  readonly addTracksToPlaylist:      (id: string, trackIds: readonly string[]) => void
  readonly removeTracksFromPlaylist: (id: string, trackIds: readonly string[]) => void

  /** Move entries to sit before `beforeId`, or last for `null`. */
  readonly moveTracksInPlaylist: (id: string, trackIds: readonly string[], beforeId: string | null) => void

  readonly addPlaylistFolder:    (name: string, parentId?: string | null) => string
  readonly removePlaylistFolder: (id: string) => void
  readonly renamePlaylistFolder: (id: string, name: string) => void
  readonly movePlaylistFolder:   (id: string, parentId: string | null) => void
  readonly togglePlaylistFolder: (id: string) => void
}

interface LibraryContextValue extends LibrarySnapshot, PlaylistActions, SearchActions {
  readonly searchQuery:    string
  readonly setSearchQuery: (query: string) => void

  /** The library, narrowed to the current search. */
  readonly filteredTracks: readonly Track[]

  /** The searches that were kept. */
  readonly searches: readonly SavedSearch[]

  readonly toggleFolder: (path: string) => void
  readonly revealFolder: (path: string) => void

  /** Look at every library folder again, now. */
  readonly rescan: () => void

  /** Edit tags; rejects if the edit could not be written down. */
  readonly updateTracks: (trackIds: readonly string[], patch: TrackPatch, toFile?: boolean) => Promise<void>
  readonly setArtwork:   (trackIds: readonly string[], image: Blob | null, toFile?: boolean) => Promise<void>

  /** Playlists with their membership resolved against the library. */
  readonly playlists:       readonly Playlist[]
  readonly playlistFolders: readonly PlaylistFolder[]
}

interface LibraryProviderProps {
  readonly children: ReactNode
}

/** The store for the provider's lifetime, and its latest snapshot. */
function useLibraryStore (): readonly [ LibraryStore, LibrarySnapshot ] {
  const data                    = useData()
  const { libraryPaths, ready } = useSettings()

  const [ store ] = useState(() =>
    new LibraryStore(data, {
      onError: message =>
        notify({ tone: 'error', message: `Library: ${message}` }),
      onDriveReplaced: ({ folder, missing }, release) =>
        notify({
          message: `${missing} of the songs that were on the drive at ${folder} are not in that folder. They are kept in case it comes back`,
          action:  { label: 'Forget them', onSelect: release },
          until:   new Promise(noop),
        }),
    }))
  const [ snapshot, setSnapshot ] = useState(store.getSnapshot)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Subscribes to a store outside React. Not `useSyncExternalStore`, whose updates cannot be transitions — and a scan's have to be.
  useEffect(() =>
    store.subscribe(() =>
      startTransition(() =>
        setSnapshot(store.getSnapshot()))), [ store ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Tells the store which folders to load and scan once settings are final.
  useEffect(() => {
    if (ready)
      store.setRoots(libraryPaths)
  }, [ store, ready, libraryPaths ])

  return [ store, snapshot ]
}

function usePlaylists (trackById: ReadonlyMap<string, Track>) {
  const [ stored, change ] = useStoredState(PLAYLIST_KEY, normalizePlaylists)

  const actions = useMemo<PlaylistActions>(() => {
    // Take something out, with a way to think better of it.
    const remove = (removal: PlaylistChange, name: (store: PlaylistStore) => string | undefined) =>
      change(before => {
        const after = removal(before)

        notify({
          message: `Deleted “${name(before) ?? ''}”`,
          action:  { label:    'Undo',
            onSelect: () =>
              change(undoRemoval(before, after)) },
        })
        return after
      })

    return {
      addPlaylist: (name, options) => {
        const id = generateId()
        change(addPlaylist(id, name, options))
        return id
      },
      removePlaylist: id =>
        remove(removePlaylist(id), ({ playlists }) =>
          playlists.find(playlist =>
            playlist.id === id)?.name),
      renamePlaylist: (id, name) =>
        change(patchPlaylist(id, playlist =>
          ({ ...playlist, name }))),
      setPlaylistIcon: (id, icon) =>
        change(patchPlaylist(id, playlist =>
          ({ ...playlist, icon }))),
      movePlaylist: (id, folderId) =>
        change(patchPlaylist(id, playlist =>
          ({ ...playlist, folderId }))),
      addTracksToPlaylist: (id, trackIds) =>
        change(addTracks(id, trackIds)),
      removeTracksFromPlaylist: (id, trackIds) =>
        change(removeTracks(id, trackIds)),
      moveTracksInPlaylist: (id, trackIds, beforeId) =>
        change(moveTracks(id, trackIds, beforeId)),

      addPlaylistFolder: (name, parentId = null) => {
        const id = generateId()
        change(addFolder(id, name, parentId))
        return id
      },
      removePlaylistFolder: id =>
        remove(removeFolder(id), ({ folders }) =>
          folders.find(folder =>
            folder.id === id)?.name),
      renamePlaylistFolder: (id, name) =>
        change(patchFolder(id, folder =>
          ({ ...folder, name }))),
      movePlaylistFolder: (id, parentId) =>
        change(moveFolder(id, parentId)),
      togglePlaylistFolder: id =>
        change(patchFolder(id, folder =>
          ({ ...folder, expanded: !folder.expanded }))),
    }
  }, [ change ])

  /** Resolved in stored order; ids with no file behind them stay stored but unshown. */
  const playlists = useMemo(() =>
    stored.playlists.map(playlist =>
      ({
        ...playlist,
        tracks: playlist.trackIds
          .map(id =>
            trackById.get(id))
          .filter(track =>
            track !== undefined),
      })), [ stored.playlists, trackById ])

  return { playlists, playlistFolders: stored.folders, actions }
}

export function LibraryProvider ({ children }: LibraryProviderProps) {
  const [ store, snapshot ]                     = useLibraryStore()
  const [ searchQuery, setSearchQuery ]         = useState('')
  const { playlists, playlistFolders, actions } = usePlaylists(snapshot.trackById)
  const [ searches, searchActions ]             = useSavedSearches()

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Time-sliced work ahead of a need, with nothing to render.
  useEffect(() => {
    const controller = new AbortController()
    runInSlices(indexSteps(snapshot.tracks), controller.signal).catch(noop)
    return () =>
      controller.abort()
  }, [ snapshot.tracks ])

  const filteredTracks = useSearched('library', snapshot.tracks, searchQuery)

  const value = useMemo<LibraryContextValue>(() =>
    ({
      ...snapshot,
      ...actions,
      ...searchActions,
      searches,
      playlists,
      playlistFolders,
      searchQuery,
      setSearchQuery,
      filteredTracks,
      rescan:       store.rescan,
      updateTracks: store.updateTracks,
      setArtwork:   store.setArtwork,
      toggleFolder: store.toggleFolder,
      revealFolder: store.revealFolder,
    }), [ snapshot, actions, searches, searchActions, playlists, playlistFolders, searchQuery, filteredTracks, store ])

  return <LibraryContext.Provider value={ value }>{children}</LibraryContext.Provider>
}

/** Access the library. Throws if used outside {@link LibraryProvider}. */
export function useLibrary () {
  const context = useContext(LibraryContext)
  if (!context)
    throw new Error('useLibrary must be used within LibraryProvider')
  return context
}
