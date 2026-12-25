/** Back and forward through the library, past whatever is not there any more. */
import { useCallback } from 'react'
import { useLibrary, useSettings, useUI } from '../contexts'
import type { Scope } from '../contexts'
import { isSavedList } from '../services/savedSearches'
import { isWithinAny } from '../utils/paths'


export function useHistory () {
  const { trail, goBack, goForward } = useUI()
  const { playlists, searches }      = useLibrary()
  const { libraryPaths }             = useSettings()

  const isThere = useCallback(({ selectedPlaylistId: id, selectedFolderPath: path, selectedList: list }: Scope): boolean =>
    (!isSavedList(list) || searches.some(search =>
      search.id === list)) &&
    (id === null || playlists.some(playlist =>
      playlist.id === id)) &&
    (path === null || isWithinAny(path, libraryPaths)), [ playlists, searches, libraryPaths ])

  return {
    canGoBack: trail.past.some(({ place }) =>
      isThere(place)),
    canGoForward: trail.future.some(({ place }) =>
      isThere(place)),
    goBack: () =>
      goBack(isThere),
    goForward: () =>
      goForward(isThere),
  }
}
