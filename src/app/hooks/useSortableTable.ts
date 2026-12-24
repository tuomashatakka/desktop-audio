/**
 * The order a list of tracks is shown in.
 *
 * Small lists are sorted as part of rendering them. A whole library is sorted
 * in slices off to the side — see `utils/schedule` — and the previous order
 * stays on screen until the new one is ready, so clicking a column header on
 * fifty thousand tracks never stops the list from scrolling.
 */
import { startTransition, useCallback, useEffect, useMemo, useState } from 'react'
import type { SortOrder, Track } from '../contexts'
import { comparatorFor } from '../utils/order'
import type { SortKey } from '../utils/order'
import { sortInSlices } from '../utils/schedule'


/** The library reads A–Z until told otherwise; a group has an order of its own. */
export const TITLE_ORDER: SortOrder = { key: 'title', dir: 'asc' }

/** Up to this many, sorting takes less time than handing the thread back would. */
const SYNC_LIMIT = 2000

interface SortedTracks {
  readonly source: readonly Track[]
  readonly order:  SortOrder | null
  readonly tracks: readonly Track[]
}

interface SortableTable {
  readonly sorted: readonly Track[]

  /** `null` while the list is showing the order it was handed in. */
  readonly order:      SortOrder | null
  readonly toggleSort: (key: SortKey) => void
}

interface SortOptions {

  /** The library's own order, which persists. */
  readonly sort:    SortOrder | null
  readonly setSort: (sort: SortOrder | null) => void

  /**
   * Names a list whose given order *is* the answer — the queue, the history, a
   * playlist. Sorting one is a way of looking at it, not a preference, so it is
   * forgotten as soon as a different list is shown.
   */
  readonly naturalOrder: string | null

  /** What an unsorted library falls back to; `null` leaves it as it came. */
  readonly fallback: SortOrder | null
}

function sortNow (tracks: readonly Track[], order: SortOrder | null): readonly Track[] {
  return order ? [ ...tracks ].sort(comparatorFor(order.key, order.dir)) : tracks
}

function useSorted (tracks: readonly Track[], order: SortOrder | null): readonly Track[] {
  const immediate = order === null || tracks.length <= SYNC_LIMIT
  const now       = useMemo(() =>
    immediate ? sortNow(tracks, order) : null, [ immediate, tracks, order ])

  const [ later, setLater ] = useState<SortedTracks>({ source: [], order: null, tracks: []})

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Runs a cancellable, time-sliced sort and publishes the result when it is done.
  useEffect(() => {
    if (immediate || !order)
      return

    const controller = new AbortController()
    sortInSlices(tracks, comparatorFor(order.key, order.dir), controller.signal)
      .then(sorted =>
        startTransition(() =>
          setLater({ source: tracks, order, tracks: sorted })))
      .catch(() => {
        // Superseded by a newer sort.
      })

    return () =>
      controller.abort()
  }, [ immediate, tracks, order ])

  if (now)
    return now

  // Nothing sorted yet is worse than unsorted: the first big list still paints.
  return later.tracks.length > 0 ? later.tracks : tracks
}

export function useSortableTable (
  tracks: readonly Track[],
  { sort, setSort, naturalOrder, fallback }: SortOptions
): SortableTable {
  const [ local, setLocal ] = useState<{ list: string | null; sort: SortOrder | null }>({ list: null, sort: null })

  const isNatural = naturalOrder !== null
  const localSort = local.list === naturalOrder ? local.sort : null
  const chosen    = isNatural ? localSort : sort
  const order     = chosen ?? (isNatural ? null : fallback)

  const toggleSort = useCallback((key: SortKey) => {
    // Ascending, descending, and back to however the list wants to be.
    const next: SortOrder | null = order?.key !== key
      ? { key, dir: 'asc' }
      : order.dir === 'asc' ? { key, dir: 'desc' } : null

    if (isNatural)
      setLocal({ list: naturalOrder, sort: next })
    else
      setSort(next)
  }, [ order, isNatural, naturalOrder, setSort ])

  return { sorted: useSorted(tracks, order), order, toggleSort }
}
