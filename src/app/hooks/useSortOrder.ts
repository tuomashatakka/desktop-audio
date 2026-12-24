/** Which order a list of tracks is shown in, and how a click on a column changes it. */
import { useCallback, useState } from 'react'
import type { SortOrder } from '../contexts'
import type { SortKey } from '../utils/order'


/** The library reads A–Z until told otherwise; a group has an order of its own. */
export const TITLE_ORDER: SortOrder = { key: 'title', dir: 'asc' }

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

interface SortOrderApi {

  /** `null` while the list is showing the order it was handed in. */
  readonly order:      SortOrder | null
  readonly toggleSort: (key: SortKey) => void
}

export function useSortOrder ({ sort, setSort, naturalOrder, fallback }: SortOptions): SortOrderApi {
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

  return { order, toggleSort }
}
