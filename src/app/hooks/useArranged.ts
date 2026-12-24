/** A list of tracks as it is shown: sorted, and in groups. */
import { useMemo } from 'react'
import type { Grouping, SortOrder, Track } from '../contexts'
import { groupSteps } from '../utils/grouping'
import type { GroupBlock } from '../utils/grouping'
import { comparatorFor } from '../utils/order'
import { sortSteps, STEP } from '../utils/schedule'
import type { Steps } from '../utils/schedule'
import { useSteps } from './useSteps'


/** Ways to arrange one list that are remembered. */
const REMEMBERED = 3

/**
 * What each list was arranged to, for as long as there is that list. Going to the queue
 * and back is no reason to put the whole library in order again.
 */
const arrangements = new WeakMap<readonly Track[], Map<string, Arrangement>>()

interface Wanted {
  readonly tracks:   readonly Track[]
  readonly order:    SortOrder | null
  readonly grouping: Grouping
}

/** Goes with the groups it describes, which may be a moment behind what was asked. */
export interface Arrangement {
  readonly grouping: Grouping

  /** Tells one way of arranging a list from another. */
  readonly name: string

  /** An ungrouped list is one group, without a name. */
  readonly groups: readonly GroupBlock[]

  /** What is in the groups, one after the other, and where in that each of them starts. */
  readonly tracks: readonly Track[]
  readonly starts: readonly number[]

  /** Where in `tracks` a track is, by its id. */
  readonly indexOf: ReadonlyMap<string, number>
}

const nameOf = ({ order, grouping }: Omit<Wanted, 'tracks'>): string =>
  JSON.stringify([ order, grouping ])

const recall = (wanted: Wanted): Arrangement | undefined =>
  arrangements.get(wanted.tracks)?.get(nameOf(wanted))

/** Of one list, only the last few ways: each is as long as the list. */
function remember (wanted: Wanted, arrangement: Arrangement): Arrangement {
  const known = arrangements.get(wanted.tracks) ?? new Map<string, Arrangement>()
  known.set(nameOf(wanted), arrangement)
  arrangements.set(wanted.tracks, new Map([ ...known ].slice(-REMEMBERED)))
  return arrangement
}

function* arrangeSteps (wanted: Wanted): Steps<Arrangement> {
  const known = recall(wanted)
  if (known)
    return known

  const { tracks, order, grouping } = wanted
  const sorted                      = order ? yield* sortSteps(tracks, comparatorFor(order.key, order.dir)) : tracks
  const groups                      = grouping === 'none'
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

  return remember(wanted, { grouping, name: nameOf(wanted), groups, tracks: listed, starts, indexOf })
}

/** `null` while a big list is being arranged for the first time. */
export function useArranged (tracks: readonly Track[], order: SortOrder | null, grouping: Grouping): Arrangement | null {
  const input = useMemo(() =>
    ({ tracks, order, grouping }), [ tracks, order, grouping ])

  // There is nothing to wait for when it is known already.
  return useSteps(arrangeSteps, { input, size: recall(input) ? 0 : tracks.length, kind: nameOf(input) })
}
