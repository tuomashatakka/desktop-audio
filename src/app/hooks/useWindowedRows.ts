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
import { useLayoutEffect, useState } from 'react'
import type { RefObject } from 'react'
import { useScrollWindow } from './useScrollWindow'


/** Until there is a row to measure. */
const FALLBACK_ROW_PX = 32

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
  const { from, to, measure } = useScrollWindow(scroller, list)
  const [ height, setHeight ] = useState(FALLBACK_ROW_PX)
  const start                 = clamp(Math.floor(from / height), count)
  const end                   = clamp(Math.ceil(to / height), count)


  useLayoutEffect(() => {
    const row = list.current?.firstElementChild
    if (row instanceof HTMLElement && row.offsetHeight > 0)
      setHeight(row.offsetHeight)
    measure()
  })

  /** Scroll as little as it takes to have the row at `index` in view. */
  const reveal = (index: number) => {
    const element = scroller.current
    if (!element)
      return

    const top         = (list.current?.offsetTop ?? 0) + index * height
    element.scrollTop = Math.min(top, Math.max(top + height - element.clientHeight, element.scrollTop))
  }

  return { start, end, reveal, style: { paddingBlockStart: start * height, paddingBlockEnd: (count - end) * height }}
}
