/**
 * Scrolling the track table: which part of it shows, going to a row, and not
 * losing one's place when the rows are arranged differently.
 *
 * All of it measures from below the column header, and from below the group
 * heading where there is one: both stay put while the rows go under them.
 */
import { useCallback, useRef } from 'react'
import { useScrollAnchor } from './useScrollAnchor'
import { useScrollWindow } from './useScrollWindow'
import type { TableLayout } from './useTableLayout'


/** `nearest` scrolls no further than it has to, `centre` puts it mid-window. */
export type RevealAt = 'nearest' | 'centre'

/**
 * @param contents What is listed, and in which order. A new one starts at the top.
 * @param above Changes with what is above the tracks.
 */
export function useTableScroll ({ name, groups, placeOf, layout, metrics }: TableLayout, contents: string, above: unknown) {
  const { rowHeight, headingHeight } = metrics

  const scrollRef                      = useRef<HTMLDivElement>(null)
  const headRef                        = useRef<HTMLElement>(null)
  const bodyRef                        = useRef<HTMLElement>(null)
  const { from, to, top, ...position } = useScrollWindow(scrollRef, bodyRef, name + contents)

  const headHeight = () =>
    headRef.current?.offsetHeight ?? 0

  /** Offset at which a row is the first one below everything that sticks. */
  const offsetOfRow = (trackId: string) => {
    const place = placeOf(trackId)
    return place && layout.rowTop(place.section, place.row) - headingHeight - headHeight()
  }

  useScrollAnchor(scrollRef, bodyRef, position, {
    contents,
    layout,
    above,
    at: top => {
      const line    = top + headHeight()
      const section = layout.sectionsIn(line, line + 1).start
      const row     = layout.rowsIn(section, line + headingHeight, line + headingHeight + 1).start
      const group   = groups[section]

      // With the last of a group's rows gone from view, the next group's come first.
      return [ group?.tracks[row]?.id, group?.key, groups[section + 1]?.tracks[0]?.id ].filter(key =>
        key !== undefined)
    },
    offsetOf: key => {
      const section = groups.findIndex(group =>
        group.key === key)
      return offsetOfRow(key) ?? (section < 0 ? undefined : layout.section(section).top - headHeight())
    },
  })

  const reveal = useCallback((trackId: string, where: RevealAt = 'nearest') => {
    const scroller = scrollRef.current
    const place    = placeOf(trackId)
    if (!scroller || !place)
      return

    const top     = (bodyRef.current?.offsetTop ?? 0) + layout.rowTop(place.section, place.row)
    const highest = top + rowHeight - scroller.clientHeight
    const lowest  = top - headingHeight - headHeight()

    scroller.scrollTop = where === 'centre'
      ? (highest + top) / 2
      : Math.min(lowest, Math.max(highest, scroller.scrollTop))
  }, [ placeOf, layout, rowHeight, headingHeight ])

  return { scrollRef, headRef, bodyRef, from, to, top, reveal }
}
