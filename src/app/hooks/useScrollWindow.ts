/**
 * The part of a tall element its scroll container is showing.
 *
 * Reported in steps rather than pixels: whoever is listening renders a margin
 * either side of the window anyway, so nothing changes until the scroll has
 * used some of it up — and a scroll that re-renders every tenth frame is one
 * that leaves the other nine for painting.
 *
 * That margin is as much again as what can be seen. Where none of what is there will
 * do — a list just opened, a scrollbar pulled to somewhere else — it is left for a
 * moment later: what can be seen is wanted at once, and the rest only in time.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'


/** Distance scrolled between two reports. */
const STEP_PX = 160

/** Rendered past each edge. More than a step, so a report is never late. */
const OVERSCAN_PX = 480

/** The same, while there is no time for more. */
const HURRIED_OVERSCAN_PX = STEP_PX

/** Without another jump for this long, there is. */
const SETTLED_MS = 100

/** Before layout — and in a test, always — there is no height to read. */
const FALLBACK_HEIGHT_PX = 800

interface Range {
  readonly from: number
  readonly to:   number

  /** Where what can really be seen begins, up to a step early. */
  readonly top: number
}

export interface ScrollWindow extends Range {

  /** Exactly how far into the content the scroller is; changing it renders nothing. */
  readonly offset: RefObject<number>

  /**
   * Look again. Scrolling and resizing do that by themselves, but not something above
   * the content coming or going, which only whoever renders it can know of. Has the page
   * laid out on the spot, so not for every render.
   */
  readonly measure: () => void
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
  const [ visible, setVisible ] = useState<Range>({
    from: -HURRIED_OVERSCAN_PX,
    to:   FALLBACK_HEIGHT_PX + HURRIED_OVERSCAN_PX,
    top:  0,
  })

  const offset  = useRef(0)
  const latest  = useRef(visible)
  const isNew   = useRef(true)
  const settled = useRef<ReturnType<typeof setTimeout>>(undefined)

  const measure = useCallback(() => {
    const element = scroller.current
    if (!element)
      return

    const top      = element.scrollTop - (content.current?.offsetTop ?? 0)
    const bottom   = top + (element.clientHeight || FALLBACK_HEIGHT_PX)
    offset.current = top

    const { from, to } = latest.current
    const isJump       = isNew.current || top >= to || bottom <= from
    const margin       = isJump ? HURRIED_OVERSCAN_PX : OVERSCAN_PX
    const firstStep    = Math.floor(top / STEP_PX) * STEP_PX
    const next         = {
      top:  firstStep,
      from: firstStep - margin,
      to:   Math.ceil(bottom / STEP_PX) * STEP_PX + margin,
    }

    isNew.current = false
    if (isJump) {
      clearTimeout(settled.current)
      settled.current = setTimeout(measure, SETTLED_MS)
    }
    if (next.from !== from || next.to !== to) {
      latest.current = next
      setVisible(next)
    }
  }, [ scroller, content ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Follows the scroll position and size of an element, neither of which React knows about.
  useEffect(() => {
    const element = scroller.current
    if (!element)
      return

    element.addEventListener('scroll', measure, { passive: true })

    // It reports by itself as soon as there is a layout. To ask here would be to have
    // the page laid out early, in the middle of whatever else is being put on it.
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    if (!observer)
      measure()

    // Its children as well, those yet to come included: a section above that folds away,
    // or only turns out to be of another height than was thought, moves the content.
    const observeAll = () => {
      for (const box of [ element, ...element.children ])
        observer?.observe(box)
    }
    const arrivals = typeof MutationObserver === 'function' ? new MutationObserver(observeAll) : null
    observeAll()
    arrivals?.observe(element, { childList: true })

    return () => {
      clearTimeout(settled.current)
      element.removeEventListener('scroll', measure)
      observer?.disconnect()
      arrivals?.disconnect()
    }
  }, [ scroller, measure ])

  return { ...visible, offset, measure }
}
