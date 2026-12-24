/**
 * A list of tracks as it is shown: sorted, and in groups.
 *
 * Small lists are arranged as part of rendering them. A whole library is done in
 * slices off to the side — see `utils/schedule` — with the previous arrangement
 * on screen until the new one is ready, so that clicking a column header on fifty
 * thousand tracks never stops the list from scrolling.
 */
import { startTransition, useEffect, useMemo, useState } from 'react'
import type { Grouping, SortOrder, Track } from '../contexts'
import { groupSteps } from '../utils/grouping'
import type { GroupBlock } from '../utils/grouping'
import { comparatorFor } from '../utils/order'
import { createLatest, runInSlices, runNow, SMALL, sortSteps } from '../utils/schedule'
import type { Steps } from '../utils/schedule'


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
}

function* arrangeSteps ({ tracks, order, grouping }: Wanted): Steps<Arrangement> {
  const sorted = order ? yield* sortSteps(tracks, comparatorFor(order.key, order.dir)) : tracks

  return {
    grouping,
    groups: grouping === 'none'
      ? [{ key: '', label: '', subtitle: '', tracks: sorted }]
      : yield* groupSteps(sorted, grouping, order !== null),
  }
}

/** `null` while a big list is being arranged for the first time. */
export function useArranged (tracks: readonly Track[], order: SortOrder | null, grouping: Grouping): Arrangement | null {
  const isSmall             = tracks.length <= SMALL
  const [ later, setLater ] = useState<Arrangement | null>(null)

  const [ arranger ] = useState(() =>
    createLatest(async (wanted: Wanted, signal) =>
      await runInSlices(arrangeSteps(wanted), signal), arrangement =>
      startTransition(() =>
        setLater(arrangement))))

  const now = useMemo(() =>
    isSmall ? runNow(arrangeSteps({ tracks, order, grouping })) : null, [ isSmall, tracks, order, grouping ])

  // Asked for something else: what is being worked on is not wanted any more.
  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Cancels time-sliced work that outlives the render it was asked for by.
  useEffect(() =>
    arranger.cancel, [ arranger, order, grouping, isSmall ])

  // More of the same: let it finish, and then do it again.
  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Starts time-sliced work, which publishes its result when it is done.
  useEffect(() => {
    if (!isSmall)
      arranger.request({ tracks, order, grouping })
  }, [ arranger, isSmall, tracks, order, grouping ])

  return now ?? later
}
