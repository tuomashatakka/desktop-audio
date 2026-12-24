/** A list of tracks as it is shown: sorted, and in groups. */
import { useMemo } from 'react'
import type { Grouping, SortOrder, Track } from '../contexts'
import { groupSteps } from '../utils/grouping'
import type { GroupBlock } from '../utils/grouping'
import { comparatorFor } from '../utils/order'
import { sortSteps, STEP } from '../utils/schedule'
import type { Steps } from '../utils/schedule'
import { useSteps } from './useSteps'


interface Wanted {
  readonly tracks:   readonly Track[]
  readonly order:    SortOrder | null
  readonly grouping: Grouping
}

/** Goes with the groups it describes, which may be a moment behind what was asked. */
export interface Arrangement {
  readonly grouping: Grouping

  /** An ungrouped list is one group, without a name. */
  readonly groups: readonly GroupBlock[]

  /** What is in the groups, one after the other, and where in that each of them starts. */
  readonly tracks: readonly Track[]
  readonly starts: readonly number[]

  /** Where in `tracks` a track is, by its id. */
  readonly indexOf: ReadonlyMap<string, number>
}

function* arrangeSteps ({ tracks, order, grouping }: Wanted): Steps<Arrangement> {
  const sorted = order ? yield* sortSteps(tracks, comparatorFor(order.key, order.dir)) : tracks
  const groups = grouping === 'none'
    ? [{ key: '', label: '', subtitle: '', tracks: sorted }]
    : yield* groupSteps(sorted, grouping, order !== null)

  const listed: Track[]  = []
  const starts: number[] = []
  const indexOf          = new Map<string, number>()

  for (const group of groups) {
    starts.push(listed.length)
    for (const track of group.tracks) {
      indexOf.set(track.id, listed.length)
      listed.push(track)
      if (listed.length % STEP === 0)
        yield
    }
  }

  return { grouping, groups, tracks: listed, starts, indexOf }
}

/** `null` while a big list is being arranged for the first time. */
export function useArranged (tracks: readonly Track[], order: SortOrder | null, grouping: Grouping): Arrangement | null {
  const input = useMemo(() =>
    ({ tracks, order, grouping }), [ tracks, order, grouping ])

  return useSteps(arrangeSteps, { input, size: tracks.length, kind: JSON.stringify([ order, grouping ]) })
}
