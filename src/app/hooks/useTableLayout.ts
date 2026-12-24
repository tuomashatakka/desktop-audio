/**
 * What the track table shows, and where: the list sorted, grouped and laid out.
 *
 * Everything here follows from the tracks and from how the user likes them
 * arranged. What happens when someone touches a row is the table's business.
 */
import { useCallback, useMemo, useState } from 'react'
import { rowDensityOf, useUI } from '../contexts'
import type { Grouping, RowDensity, Track } from '../contexts'
import { buildGroups } from '../utils/grouping'
import type { GroupBlock } from '../utils/grouping'
import { layoutTracks } from '../utils/trackLayout'
import type { LayoutMetrics, TrackLayout } from '../utils/trackLayout'
import { TITLE_ORDER, useSortableTable } from './useSortableTable'


const ROW_HEIGHTS: Readonly<Record<RowDensity, number>> = { compact: 28, normal: 40, relaxed: 64 }

/** Heading heights per grouping; `.track-group-heading` fills whichever it gets. */
const GROUP_METRICS: Readonly<Record<Grouping, Omit<LayoutMetrics, 'rowHeight'>>> = {
  none:   { headingHeight: 0, collapsedHeight: 0, gap: 0 },
  album:  { headingHeight: 104, collapsedHeight: 56, gap: 12 },
  artist: { headingHeight: 40, collapsedHeight: 40, gap: 12 },
  path:   { headingHeight: 40, collapsedHeight: 40, gap: 12 },
}

/** Where a row is: its section, its place in it, and its place in the table. */
interface RowPlace {
  readonly section: number
  readonly row:     number
  readonly index:   number
}

export type TableLayout = ReturnType<typeof useTableLayout>

/** An ungrouped list, as the single section it is. */
const flatGroup = (tracks: readonly Track[]): readonly GroupBlock[] =>
  [{ key: '', label: '', subtitle: '', tracks }]

/** Every showing track in order, and where to find each. */
function usePlaces (groups: readonly GroupBlock[], collapsed: ReadonlySet<string>) {
  return useMemo(() => {
    const visible: Track[] = []
    const places           = new Map<string, RowPlace>()

    for (const [ section, group ] of groups.entries()) {
      if (collapsed.has(group.key))
        continue
      for (const [ row, track ] of group.tracks.entries()) {
        places.set(track.id, { section, row, index: visible.length })
        visible.push(track)
      }
    }
    return { visible, places }
  }, [ groups, collapsed ])
}

/** Groups the user has closed. Closed rather than open, so new ones start open. */
function useCollapsed (groups: readonly GroupBlock[]) {
  const [ collapsed, setCollapsed ] = useState<ReadonlySet<string>>(() =>
    new Set())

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

/**
 * @param naturalOrder Names a list whose given order is the point: it is shown
 *   in that order and never in buckets.
 */
export function useTableLayout (tracks: readonly Track[], naturalOrder: string | null) {
  const { density, grouping: chosenGrouping, sort, setSort } = useUI()

  const grouping   = naturalOrder === null ? chosenGrouping : 'none'
  const rowDensity = rowDensityOf(density)

  const { sorted, order, toggleSort } = useSortableTable(tracks, {
    sort,
    setSort,
    naturalOrder,
    fallback: grouping === 'none' ? TITLE_ORDER : null,
  })

  const groups = useMemo(() =>
    grouping === 'none' ? flatGroup(sorted) : buildGroups(sorted, grouping, order !== null), [ sorted, grouping, order ])
  const [ collapsed, toggleGroup ] = useCollapsed(groups)
  const { visible, places }        = usePlaces(groups, collapsed)

  const metrics = useMemo<LayoutMetrics>(() =>
    ({ ...GROUP_METRICS[grouping], rowHeight: ROW_HEIGHTS[rowDensity] }), [ grouping, rowDensity ])
  const layout = useMemo<TrackLayout>(() =>
    layoutTracks(groups.map(group =>
      ({ rows: group.tracks.length, collapsed: collapsed.has(group.key) })), metrics), [ groups, collapsed, metrics ])

  return { grouping, rowDensity, order, toggleSort, groups, collapsed, toggleGroup, visible, places, metrics, layout }
}
