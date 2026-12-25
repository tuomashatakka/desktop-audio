import { useMemo } from 'react'
import { notify } from '../services/notices'
import { newSearch, normalizeSearches, patchSearch, putBack } from '../services/savedSearches'
import type { SavedList, SavedSearch } from '../services/savedSearches'
import { useStoredState } from './useStoredState'


const SEARCHES_KEY = 'desktop-audio-searches'

export interface SearchActions {

  /** Keeps a search and returns which list it is, so a caller can show it. */
  readonly saveSearch:   (name: string, query: string) => SavedList
  readonly changeSearch: (id: SavedList, patch: Partial<Omit<SavedSearch, 'id'>>) => void
  readonly removeSearch: (id: SavedList) => void
}

export function useSavedSearches (): readonly [ readonly SavedSearch[], SearchActions ] {
  const [ searches, change ] = useStoredState(SEARCHES_KEY, normalizeSearches)

  const actions = useMemo<SearchActions>(() =>
    ({
      saveSearch: (name, query) => {
        const search = newSearch(name, query)
        change(current =>
          [ ...current, search ])
        return search.id
      },
      changeSearch: (id, patch) =>
        change(patchSearch(id, patch)),
      removeSearch: id =>
        change(current => {
          const index  = current.findIndex(search =>
            search.id === id)
          const search = current[index]
          if (!search)
            return current

          notify({
            message: `Deleted “${search.name}”`,
            action:  { label:    'Undo',
              onSelect: () =>
                change(putBack(search, index)) },
          })
          return current.toSpliced(index, 1)
        }),
    }), [ change ])

  return [ searches, actions ]
}
