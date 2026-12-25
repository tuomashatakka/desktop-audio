/**
 * Scrolling the track table: which part of it shows, going to a row, and not
 * losing one's place when the rows are arranged differently.
 *
 * All of it measures from below the column header, and from below the group
 * heading where there is one: both stay put while the rows go under them.
 */
import { useCallback, useEffect, useRef } from 'react'
import type { Sought } from '../contexts'
import { bucketKey } from '../utils/grouping'
import { useScrollAnchor, wasLeft } from './useScrollAnchor'
import type { Anchored } from './useScrollAnchor'
import { useScrollWindow } from './useScrollWindow'
import type { TableLayout } from './useTableLayout'


/** If it is out of view: `nearest` scrolls no further than it has to, `centre` puts it mid-window. */
export type RevealAt = 'nearest' | 'centre'

interface SoughtOptions {
  readonly sought:  Sought | null | undefined
  readonly onFound: (() => void) | undefined
  readonly reveal:  (trackId: string, where: RevealAt) => void
  readonly focus:   (trackId: string) => void
}

/**
 * @param list `contents` is what is listed, and in which order: a new one starts at the
 *   top. `above` changes with what is above the tracks. See `useScrollAnchor`.
 */
export function useTableScroll (
  { name, isReady, groups, placeOf, layout, metrics }: TableLayout,
  { contents, above, visit }: Pick<Anchored, 'contents' | 'above' | 'visit'>
) {
  const { rowHeight, headingHeight } = metrics

  const scrollRef                      = useRef<HTMLDivElement>(null)
  const headRef                        = useRef<HTMLDivElement>(null)
  const bodyRef                        = useRef<HTMLDivElement>(null)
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
    visit,
    isReady,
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

    // What can be seen stays where it is.
    if (scroller.scrollTop < highest || scroller.scrollTop > lowest)
      scroller.scrollTop = where === 'centre'
        ? (highest + top) / 2
        : Math.min(lowest, Math.max(highest, scroller.scrollTop))
  }, [ placeOf, layout, rowHeight, headingHeight ])

  return { scrollRef, headRef, bodyRef, from, to, top, reveal }
}

/**
 * Keep the playing track in view — when it changes, not whenever the list does: a scan
 * adding rows must not yank the page back from where it is, and neither must coming back
 * to a list that was left somewhere else.
 *
 * @param trackId `undefined` for none, or for as long as there are no rows to go to.
 */
export function useFollow (
  reveal: (trackId: string, where: RevealAt) => void,
  trackId: string | undefined,
  visit: number | undefined
): void {
  const revealCurrent   = useRef(reveal)
  revealCurrent.current = reveal

  const isReturn        = useRef(wasLeft(visit))

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Scrolls to the row that started playing; an imperative scroll no render can express.
  useEffect(() => {
    if (trackId === undefined)
      return
    if (!isReturn.current)
      revealCurrent.current(trackId, 'centre')
    isReturn.current = false
  }, [ trackId ])
}

/**
 * Goes to a track that is being looked for, opening the group it is in if need be. It may
 * take until a search that hid it has been given up.
 */
export function useSought (
  { isReady, grouping, collapsed, toggleGroup, placeOf }: TableLayout,
  { sought, onFound, reveal, focus }: SoughtOptions
): void {
  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Scrolls to a row, once there is one; an imperative scroll no render can express.
  useEffect(() => {
    if (!sought || !isReady)
      return

    const { track } = sought
    const group     = bucketKey(track, grouping)
    if (collapsed.has(group)) {
      toggleGroup(group, false)
      return
    }

    if (!placeOf(track.id))
      return

    reveal(track.id, 'centre')
    focus(track.id)
    onFound?.()
  }, [ sought, isReady, placeOf ])
}
