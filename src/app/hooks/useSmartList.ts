import { useMemo } from 'react'
import { isSmartList, smartListSteps } from '../services/ownLists'
import type { OwnList } from '../services/ownLists'
import type { Track } from '../services/types'
import type { Steps } from '../utils/schedule'
import { useSteps } from './useSteps'


const NONE: readonly Track[] = []

interface Asked {
  readonly list:   OwnList | null
  readonly tracks: readonly Track[]
}

function* answerSteps ({ list, tracks }: Asked): Steps<Asked> {
  return { list, tracks: isSmartList(list) ? yield* smartListSteps(list, tracks) : NONE }
}

/**
 * What is in one of the lists the library makes itself.
 *
 * @returns `null` for any other list, and while it is being worked out for the first time.
 */
export function useSmartList (list: OwnList | null, library: readonly Track[]): readonly Track[] | null {
  const isSmart = isSmartList(list)
  const input   = useMemo(() =>
    ({ list, tracks: isSmart ? library : NONE }), [ list, isSmart, library ])
  const answer = useSteps(answerSteps, { input, size: input.tracks.length, kind: list ?? '' })

  return isSmart && answer?.list === list ? answer.tracks : null
}
