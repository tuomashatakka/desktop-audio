/**
 * Playlists and the folders they are filed in — as values, and every change to
 * them as a function from one store to the next.
 *
 * Membership is **ids only**. A track's id is its path, so it survives a
 * rescan, a playlist can never hold a stale copy of a tag the user has since
 * edited, and an entry whose file has gone missing simply does not resolve
 * until the file comes back.
 */
import { generateId } from '../utils/generateId'
import { moveBefore } from '../utils/list'
import { DEFAULT_PLAYLIST_ICON } from './types'
import type { PlaylistFolder, PlaylistIcon, StoredPlaylist } from './types'


/** What is persisted between sessions. */
export interface PlaylistStore {
  readonly playlists: readonly StoredPlaylist[]
  readonly folders:   readonly PlaylistFolder[]
}

export type PlaylistChange = (store: PlaylistStore) => PlaylistStore

/** Everything a new playlist can be given up front; all of it optional. */
export interface NewPlaylistOptions {
  readonly icon?:     PlaylistIcon
  readonly folderId?: string | null
  readonly trackIds?: readonly string[]
}

const list = (value: unknown): readonly Record<string, unknown>[] =>
  Array.isArray(value) ? value as Record<string, unknown>[] : []

/**
 * A stored playlist can predate any field below — the icon and the folder both
 * arrived after playlists did, and a build that predates them stored neither.
 */
export function normalizePlaylists (stored: unknown): PlaylistStore {
  const { playlists, folders } = (stored ?? {}) as Partial<Record<keyof PlaylistStore, unknown>>

  return {
    playlists: list(playlists).map(playlist =>
      ({
        id:       String(playlist.id ?? generateId()),
        name:     String(playlist.name ?? 'Playlist'),
        icon:     (playlist.icon ?? DEFAULT_PLAYLIST_ICON) as PlaylistIcon,
        folderId: (playlist.folderId ?? null) as string | null,
        trackIds: Array.isArray(playlist.trackIds) ? playlist.trackIds.map(String) : [],
      })),
    folders: list(folders).map(folder =>
      ({
        id:       String(folder.id ?? generateId()),
        name:     String(folder.name ?? 'Folder'),
        icon:     (folder.icon ?? 'folder') as PlaylistIcon,
        parentId: (folder.parentId ?? null) as string | null,
        expanded: Boolean(folder.expanded ?? true),
      })),
  }
}

/** Apply `change` to the one entry with `id`; a miss is a no-op. */
function patch<T extends { readonly id: string }> (
  entries: readonly T[], id: string, change: (entry: T) => T
): readonly T[] {
  return entries.map(entry =>
    entry.id === id ? change(entry) : entry)
}

export const patchPlaylist = (id: string, change: (playlist: StoredPlaylist) => StoredPlaylist): PlaylistChange =>
  store =>
    ({ ...store, playlists: patch(store.playlists, id, change) })

export const patchFolder = (id: string, change: (folder: PlaylistFolder) => PlaylistFolder): PlaylistChange =>
  store =>
    ({ ...store, folders: patch(store.folders, id, change) })

export const addPlaylist = (id: string, name: string, options: NewPlaylistOptions = {}): PlaylistChange =>
  store =>
    ({ ...store,
      playlists: [ ...store.playlists, {
        id,
        name,
        icon:     options.icon ?? DEFAULT_PLAYLIST_ICON,
        folderId: options.folderId ?? null,
        trackIds: [ ...options.trackIds ?? [] ],
      }]})

export const removePlaylist = (id: string): PlaylistChange =>
  store =>
    ({ ...store,
      playlists: store.playlists.filter(playlist =>
        playlist.id !== id) })

/** Appends, skipping ids the playlist already holds so a re-drop is a no-op. */
export const addTracks = (id: string, trackIds: readonly string[]): PlaylistChange =>
  patchPlaylist(id, playlist =>
    ({ ...playlist, trackIds: [ ...new Set([ ...playlist.trackIds, ...trackIds ]) ]}))

export const removeTracks = (id: string, trackIds: readonly string[]): PlaylistChange =>
  patchPlaylist(id, playlist =>
    ({ ...playlist,
      trackIds: playlist.trackIds.filter(trackId =>
        !trackIds.includes(trackId)) }))

/** Move tracks so they sit just before `beforeId`, or at the end for `null`. */
export const moveTracks = (id: string, trackIds: readonly string[], beforeId: string | null): PlaylistChange =>
  patchPlaylist(id, playlist =>
    ({ ...playlist,
      trackIds: moveBefore(playlist.trackIds, trackId =>
        trackId, new Set(trackIds), beforeId) }))

export const addFolder = (id: string, name: string, parentId: string | null): PlaylistChange =>
  store =>
    ({ ...store, folders: [ ...store.folders, { id, name, icon: 'folder', parentId, expanded: true }]})

/** Every folder id at or below `id`. */
function subtree (folders: readonly PlaylistFolder[], id: string): ReadonlySet<string> {
  const ids = new Set([ id ])

  for (let size = 0; size !== ids.size;) {
    size = ids.size
    for (const folder of folders)
      if (folder.parentId !== null && ids.has(folder.parentId))
        ids.add(folder.id)
  }

  return ids
}

/**
 * Removing a folder removes the folders under it, and lifts the playlists
 * inside all of them back to the root rather than deleting them: a folder is a
 * filing decision, and undoing it should not cost the user their lists.
 */
export const removeFolder = (id: string): PlaylistChange =>
  store => {
    const doomed = subtree(store.folders, id)

    return {
      folders: store.folders.filter(folder =>
        !doomed.has(folder.id)),
      playlists: store.playlists.map(playlist =>
        playlist.folderId !== null && doomed.has(playlist.folderId)
          ? { ...playlist, folderId: null }
          : playlist),
    }
  }

/**
 * Put back what was in `before` and is not in `after`, wherever it was filed —
 * and nothing else, so whatever happened in between stands.
 */
export function undoRemoval (before: PlaylistStore, after: PlaylistStore): PlaylistChange {
  type PropsType = { readonly id: string }

  const missingFrom = (kept: readonly { readonly id: string }[]) => {
    const ids = new Set(kept.map(({ id }) =>
      id))
    return ({ id }: PropsType) =>
      !ids.has(id)
  }
  const folders   = before.folders.filter(missingFrom(after.folders))
  const playlists = before.playlists.filter(missingFrom(after.playlists))

  /** Where the playlists that were lifted out of those folders belong. */
  const homes     = new Map(before.playlists
    .filter(({ folderId }) =>
      folders.some(({ id }) =>
        id === folderId))
    .map(({ id, folderId }) =>
      [ id, folderId ]))

  return store =>
    ({
      folders:   [ ...store.folders, ...folders ],
      playlists: [
        ...store.playlists.map(playlist =>
          ({ ...playlist, folderId: playlist.folderId ?? homes.get(playlist.id) ?? null })),
        ...playlists,
      ],
    })
}

/** Refuses a cycle: a folder cannot be filed inside its own subtree. */
export const moveFolder = (id: string, parentId: string | null): PlaylistChange =>
  store =>
    parentId !== null && subtree(store.folders, id).has(parentId)
      ? store
      : patchFolder(id, folder =>
        ({ ...folder, parentId }))(store)
