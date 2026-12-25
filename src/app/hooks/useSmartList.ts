import { useMemo } from 'react'
import { isSmartList, savedSearchSteps, smartListSteps } from '../services/ownLists'
import type { OwnList } from '../services/ownLists'
import type { SavedSearch } from '../services/savedSearches'
import type { Track } from '../services/types'
import type { Steps } from '../utils/schedule'
import { useSteps } from './useSteps'


const NONE: readonly Track[] = []

interface Asked {
  readonly list:   OwnList | null
  readonly search: SavedSearch | undefined
  readonly tracks: readonly Track[]
}

function* tracksOf ({ list, search, tracks }: Asked): Steps<readonly Track[]> {
  if (search)
    return yield* savedSearchSteps(search, tracks)
  return isSmartList(list) ? yield* smartListSteps(list, tracks) : NONE
}

function* answerSteps (asked: Asked): Steps<Asked> {
  return { ...asked, tracks: yield* tracksOf(asked) }
}

/**
 * What is in one of the lists the library makes itself, by a rule of ours or a saved search.
 *
 * @returns `null` for any other list, and while it is being worked out for the first time.
 */
export function useSmartList (
  list: OwnList | null,
  library: readonly Track[],
  searches: readonly SavedSearch[]
): readonly Track[] | null {
  const search = searches.find(({ id }) =>
    id === list)
  const isMade = isSmartList(list) || search !== undefined
  const input  = useMemo(() =>
    ({ list, search, tracks: isMade ? library : NONE }), [ list, search, isMade, library ])
  const answer = useSteps(answerSteps, { input, size: input.tracks.length, kind: `${list} ${search?.query}` })

  return isMade && answer?.list === list && answer.search?.query === search?.query ? answer.tracks : null
}
