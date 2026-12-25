/**
 * What the track table shows, and where: the list sorted, grouped and laid out.
 *
 * Everything here follows from the tracks and from how the user likes them
 * arranged. What happens when someone touches a row is the table's business.
 */
import { useCallback, useMemo, useState } from 'react'
import { rowDensityOf, useUI } from '../contexts'
import type { Density, Grouping, RowDensity, Track } from '../contexts'
import { byVisit } from '../services/trail'
import type { GroupBlock } from '../utils/grouping'
import { lastAtOrAbove, layoutTracks } from '../utils/trackLayout'
import type { LayoutMetrics, TrackLayout } from '../utils/trackLayout'
import { useArranged } from './useArranged'
import type { Arrangement } from './useArranged'
import { TITLE_ORDER, useSortOrder } from './useSortOrder'


const ROW_HEIGHTS: Readonly<Record<RowDensity, number>> = { compact: 28, normal: 40, relaxed: 64 }

/** The groups that were closed, by visit. */
const closed = byVisit<ReadonlySet<string>>()

/** One object, or everything that follows from it would be worked out on every render. */
const NOTHING_YET: Omit<Arrangement, 'grouping'> = { name: '', groups: [], tracks: [], starts: [], indexOf: new Map() }

/** Heading heights per grouping; `.track-group-heading` fills whichever it gets. */
const GROUP_METRICS: Readonly<Record<Grouping, Omit<LayoutMetrics, 'rowHeight'>>> = {
  none:   { headingHeight: 0, collapsedHeight: 0, leastHeight: 0, gap: 0 },
  // As tall as its cover, which stands beside the rows.
  album:  { headingHeight: 64, collapsedHeight: 56, leastHeight: 144, gap: 12 },
  artist: { headingHeight: 40, collapsedHeight: 40, leastHeight: 40, gap: 12 },
  genre:  { headingHeight: 40, collapsedHeight: 40, leastHeight: 40, gap: 12 },
  path:   { headingHeight: 40, collapsedHeight: 40, leastHeight: 40, gap: 12 },
}

/** Where a row is: its section, its place in it, and its place in the table. */
interface RowPlace {
  readonly section: number
  readonly row:     number
  readonly index:   number
}

interface Listing {
  readonly tracks:   readonly Track[]
  readonly grouping: Grouping
  readonly density:  Density

  /** Which stay at this list it is. What was closed in one still is when it is come back to. */
  readonly visit?: number | undefined

  /** Names a list whose given order is the point: it is shown in that order and never in buckets. */
  readonly naturalOrder: string | null
}

export type TableLayout = ReturnType<typeof useTableLayout>

/**
 * Every showing track in order, and where to find each. Folding a group hides rows and
 * moves the ones after it, which is arithmetic: there may be too many to list again.
 */
function usePlaces ({ groups, tracks, starts, indexOf }: Arrangement, collapsed: ReadonlySet<string>) {
  return useMemo(() => {
    const isShowing = ({ key }: GroupBlock) =>
      !collapsed.has(key)

    let hidden         = 0
    const hiddenBefore = groups.map(group => {
      const before = hidden
      hidden      += isShowing(group) ? 0 : group.tracks.length
      return before
    })

    const placeOf = (trackId: string): RowPlace | undefined => {
      const index = indexOf.get(trackId)
      if (index === undefined)
        return undefined

      const section = lastAtOrAbove(starts, index)
      return isShowing(groups[section]!)
        ? { section, row: index - starts[section]!, index: index - hiddenBefore[section]! }
        : undefined
    }

    return {
      placeOf,
      visible: hidden === 0
        ? tracks
        : groups.filter(isShowing).flatMap(group =>
          group.tracks),
    }
  }, [ groups, tracks, starts, indexOf, collapsed ])
}

/** Groups the user has closed. Closed rather than open, so new ones start open. */
function useCollapsed (groups: readonly GroupBlock[], visit: number | undefined) {
  const [ collapsed, setCollapsed ] = useState<ReadonlySet<string>>(() =>
    closed.get(visit) ?? new Set())
  if (collapsed !== closed.get(visit))
    closed.set(visit, collapsed)

  const toggle = useCallback((key: string, all: boolean) =>
    setCollapsed(current => {
      const closing = !current.has(key)
      if (all)
        return new Set(closing
          ? groups.map(group =>
            group.key)
          : [])

      const next = new Set(current)
      if (closing)
        next.add(key)
      else
        next.delete(key)
      return next
    }), [ groups ])

  return [ collapsed, toggle ] as const
}

export function useTableLayout ({ tracks, naturalOrder, density, grouping: chosenGrouping, visit }: Listing) {
  const { sort, setSort } = useUI()

  const wanted     = naturalOrder === null ? chosenGrouping : 'none'
  const rowDensity = rowDensityOf(density)

  const { order, toggleSort } = useSortOrder({
    sort,
    setSort,
    naturalOrder,
    fallback: wanted === 'none' ? TITLE_ORDER : null,
  })

  const arrangement                = useArranged(tracks, order, wanted)
  const shown                      = arrangement ?? { grouping: wanted, ...NOTHING_YET }
  const { grouping, groups, name } = shown
  const [ collapsed, toggleGroup ] = useCollapsed(groups, visit)
  const { visible, placeOf }       = usePlaces(shown, collapsed)

  const metrics = useMemo<LayoutMetrics>(() =>
    ({ ...GROUP_METRICS[grouping], rowHeight: ROW_HEIGHTS[rowDensity] }), [ grouping, rowDensity ])
  const layout = useMemo<TrackLayout>(() =>
    layoutTracks(groups.map(group =>
      ({ rows: group.tracks.length, collapsed: collapsed.has(group.key) })), metrics), [ groups, collapsed, metrics ])

  return { isReady: arrangement !== null, name, grouping, rowDensity, order, toggleSort, groups, collapsed, toggleGroup, visible, placeOf, metrics, layout }
}
