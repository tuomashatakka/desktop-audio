import { useDeferredValue, useMemo } from 'react'
import type { Track } from '../services/types'
import type { Steps } from '../utils/schedule'
import { searchSteps } from '../utils/search'
import { useSteps } from './useSteps'


const NONE: readonly Track[] = []

interface Sought {
  readonly tracks: readonly Track[]
  readonly query:  string

  /** One and the same from when a search of one list is begun until it is given up. */
  readonly session: object
}

interface Found {
  readonly matches: readonly Track[]
  readonly session: object
}

function* findSteps ({ session, ...search }: Sought): Steps<Found> {
  return { session, matches: yield* searchSteps(search) }
}

/**
 * What a search leaves of a list — the very same one, when there is nothing to look for.
 *
 * With a long list that is worked out a moment later. Until then the matches of what was
 * typed so far stay, but never those of another search, or of another list.
 *
 * @param name Tells the list from others, whatever happens to be in it.
 */
export function useSearched (name: string, tracks: readonly Track[], searchQuery: string): readonly Track[] {
  // The field stays urgent while the list it narrows catches up behind it.
  const query     = useDeferredValue(searchQuery).trim()
  const isLooking = query !== ''
  const looked    = isLooking ? tracks : NONE
  const session   = useMemo(() =>
    ({ name, isLooking }), [ name, isLooking ])
  const input      = useMemo(() =>
    ({ tracks: looked, query, session }), [ looked, query, session ])
  const found      = useSteps(findSteps, { input, size: looked.length, kind: JSON.stringify([ name, query ]) })

  return isLooking && found?.session === session ? found.matches : tracks
}
