/**
 * The part of a tall element its scroll container is showing.
 *
 * Reported in steps rather than pixels: whoever is listening renders a margin
 * either side of the window anyway, so nothing changes until the scroll has
 * used some of it up — and a scroll that re-renders every tenth frame is one
 * that leaves the other nine for painting.
 */
import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'


/** Distance scrolled between two reports. */
const STEP_PX = 160

/** Rendered past each edge. More than a step, so a report is never late. */
const OVERSCAN_PX = 480

/** Before layout — and in a test, always — there is no height to read. */
const FALLBACK_HEIGHT_PX = 800

interface Range {
  readonly from: number
  readonly to:   number
}

export interface ScrollWindow extends Range {

  /** Exactly how far into the content the scroller is; changing it renders nothing. */
  readonly offset: RefObject<number>
}

/**
 * @param scroller The scroll container.
 * @param content The element being windowed, somewhere inside it. What sits
 *   above it is accounted for, so a list can share its scroller with a header.
 */
export function useScrollWindow (
  scroller: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>
): ScrollWindow {
  const [ visible, setVisible ] = useState<Range>({ from: 0, to: FALLBACK_HEIGHT_PX + OVERSCAN_PX })

  const offset                  = useRef(0)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Follows the scroll position and size of an element, neither of which React knows about.
  useEffect(() => {
    const element = scroller.current
    if (!element)
      return

    const measure = () => {
      const top    = element.scrollTop - (content.current?.offsetTop ?? 0)
      const height = element.clientHeight || FALLBACK_HEIGHT_PX

      offset.current = top

      const from = Math.floor(top / STEP_PX) * STEP_PX - OVERSCAN_PX
      const to   = Math.ceil((top + height) / STEP_PX) * STEP_PX + OVERSCAN_PX

      setVisible(current =>
        current.from === from && current.to === to ? current : { from, to })
    }

    measure()
    element.addEventListener('scroll', measure, { passive: true })

    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(element)

    return () => {
      element.removeEventListener('scroll', measure)
      observer?.disconnect()
    }
  }, [ scroller, content ])

  return { ...visible, offset }
}
