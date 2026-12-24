import { useDeferredValue, useMemo } from 'react'
import type { Track } from '../services/types'
import { searchSteps } from '../utils/search'
import { useSteps } from './useSteps'


const NONE: readonly Track[] = []

/** What a search leaves of a list — the very same one, when there is nothing to look for. */
export function useSearched (tracks: readonly Track[], searchQuery: string): readonly Track[] {
  // The field stays urgent while the list it narrows catches up behind it.
  const query  = useDeferredValue(searchQuery).trim()
  const looked = query === '' ? NONE : tracks
  const input  = useMemo(() =>
    ({ tracks: looked, query }), [ looked, query ])
  const matches = useSteps(searchSteps, { input, size: looked.length, kind: query })

  return query === '' ? tracks : matches ?? tracks
}
