/**
 * The rows of a plain list that are near the viewport, and room for the others.
 *
 * For lists whose rows are all one height — folders, here — but whose height is the
 * stylesheet's to decide: it is read off a row that exists. The rest is padding, so
 * the rows stay where they are in the flow and the list as tall as all of them.
 *
 * It is not only the scrolling that needs this. Opening any dialog has the browser
 * look at every element on the page again, and a library can have thousands of
 * folders.
 */
import { useEffect, useState } from 'react'
import type { RefObject } from 'react'
import { useScrollWindow } from './useScrollWindow'


/** `--tree-row-h`. A guess all the same: only the stylesheet knows. */
const FALLBACK_ROW_PX = 28

/** Fractions of a pixel worth telling apart. */
const PRECISION = 64

const clamp = (value: number, highest: number): number =>
  Math.max(0, Math.min(highest, value))

/**
 * @param scroller What scrolls the list. It has to be positioned.
 * @param list Its children are the rows, and nothing else.
 */
export function useWindowedRows (
  scroller: RefObject<HTMLElement | null>,
  list: RefObject<HTMLElement | null>,
  count: number
) {
  const { from, to, top }     = useScrollWindow(scroller, list, count > 0)
  const [ height, setHeight ] = useState(FALLBACK_ROW_PX)
  // At least one, however far away: Tab has to have something to stop at.
  const start   = clamp(Math.floor(from / height), count - 1)
  const end     = clamp(Math.max(start + 1, Math.ceil(to / height)), count)
  const hasRows = count > 0


  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Follows the size of what is there, which only the stylesheet decides on.
  useEffect(() => {
    const element = list.current
    if (!element || typeof ResizeObserver !== 'function')
      return

    // Without the padding that stands in for the others, it is as tall as its rows.
    const observer = new ResizeObserver(([ entry ]) => {
      const rowHeight = (entry?.contentRect.height ?? 0) / element.childElementCount
      if (rowHeight > 0 && Number.isFinite(rowHeight))
        setHeight(Math.round(rowHeight * PRECISION) / PRECISION)
    })
    observer.observe(element)
    return () =>
      observer.disconnect()
  }, [ list, hasRows ])

  /** Scroll as little as it takes to have the row at `index` in view. */
  const reveal = (index: number) => {
    const element = scroller.current
    if (!element)
      return

    const top         = (list.current?.offsetTop ?? 0) + index * height
    element.scrollTop = Math.min(top, Math.max(top + height - element.clientHeight, element.scrollTop))
  }

  /** The first row that can be seen, or nearly. */
  const first = clamp(Math.floor(top / height), count - 1)

  return { start, end, first, reveal, style: { paddingBlockStart: start * height, paddingBlockEnd: (count - end) * height }}
}
