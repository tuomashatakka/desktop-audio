/**
 * Searches that were worth keeping. Each is a list of whatever in the library it is about
 * at the moment, so what is stored is what was typed and never what it found.
 */
import { generateId } from '../utils/generateId'
import { prefixOf } from '../utils/paths'


/** What tells one from the other lists there are. */
export type SavedList = `search:${string}`

export interface SavedSearch {
  readonly id:    SavedList
  readonly name:  string
  readonly query: string
}

export type SearchChange = (searches: readonly SavedSearch[]) => readonly SavedSearch[]

export const isSavedList = (list: string | null): list is SavedList =>
  list?.startsWith('search:') ?? false

export const newSearch = (name: string, query: string): SavedSearch =>
  ({ id: `search:${generateId()}`, name, query })

export function normalizeSearches (stored: unknown): readonly SavedSearch[] {
  const entries = Array.isArray(stored) ? stored as (Partial<SavedSearch> | null)[] : []
  return entries.flatMap(entry => {
    const { id, name, query } = entry ?? {}
    return typeof query !== 'string' || query.trim() === ''
      ? []
      : [{ ...newSearch(String(name ?? query), query), ...isSavedList(id ?? null) && { id: id! }}]
  })
}

export const patchSearch = (id: SavedList, patch: Partial<Omit<SavedSearch, 'id'>>): SearchChange =>
  searches =>
    searches.map(search =>
      search.id === id ? { ...search, ...patch } : search)

/** Put one back that was taken out, where it was. */
export const putBack = (search: SavedSearch, index: number): SearchChange =>
  searches =>
    searches.toSpliced(index, 0, search)

/**
 * A search as it has to be to say the same of the whole library as it did of one folder. The
 * folder comes first: a phrase whose quote was left open runs to the end.
 */
export const withinFolder = (query: string, folder: string | null): string =>
  folder === null ? query : `path:"${prefixOf(folder)}" ${query}`
