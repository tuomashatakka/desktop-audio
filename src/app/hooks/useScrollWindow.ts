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

/** What can be seen, in whole steps, and how much is there around it. */
interface Visible {
  readonly top:     number
  readonly bottom:  number
  readonly margin:  number
  readonly subject: unknown
}

export interface ScrollWindow {

  /** The stretch there should be something in. */
  readonly from: number
  readonly to:   number

  /** Where what can really be seen begins, up to a step early. */
  readonly top: number

  /** Exactly how far into the content the scroller is; changing it renders nothing. */
  readonly offset: RefObject<number>

  /** How far it is scrolled as such, whatever there is above the content. */
  readonly scrolled: RefObject<number>

  /** Look again, which has the page laid out on the spot. Scrolling and resizing do it by themselves. */
  readonly measure: () => void

  /** To be told that something above the content came or went, which moves the content without either. */
  readonly shift: () => void
}

/** What there is around what can be seen after a scroll or a resize. */
function marginAfter ({ top, bottom, margin }: Visible, newTop: number, newBottom: number): number {
  if (newTop >= bottom + margin || newBottom <= top - margin)
    return HURRIED_OVERSCAN_PX
  return newTop === top ? margin : OVERSCAN_PX
}

/**
 * @param scroller The scroll container.
 * @param content The element being windowed, somewhere inside it. What sits
 *   above it is accounted for, so a list can share its scroller with a header.
 * @param subject Changes when none of what was in the list is of any more use, which is
 *   as good as a jump.
 */
export function useScrollWindow (
  scroller: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  subject?: unknown
): ScrollWindow {
  const offset   = useRef(0)
  const scrolled = useRef(0)
  // Before layout there is no height to read, but nothing is taller than the window.
  const [ visible, setVisible ] = useState<Visible>(() =>
    ({
      subject,
      top:    0,
      bottom: Math.ceil(window.innerHeight / STEP_PX) * STEP_PX,
      margin: HURRIED_OVERSCAN_PX,
    }))
  const seen = useRef({ scrollTop: 0, height: visible.bottom })

  // During the render, so that the margin is never made for a list that has just gone.
  if (visible.subject !== subject)
    setVisible({ ...visible, subject, margin: HURRIED_OVERSCAN_PX })

  const measure = useCallback(() => {
    const element = scroller.current
    if (!element)
      return

    const { scrollTop, clientHeight } = element
    const height                      = clientHeight || window.innerHeight
    const start                       = scrollTop - (content.current?.offsetTop ?? 0)
    const end                         = start + height
    offset.current                    = start
    scrolled.current                  = scrollTop
    seen.current                      = { scrollTop, height }

    const top    = Math.max(0, Math.floor(start / STEP_PX) * STEP_PX)
    const bottom = Math.ceil(end / STEP_PX) * STEP_PX
    setVisible(current =>
      current.top === top && current.bottom === bottom
        ? current
        : { ...current, top, bottom, margin: marginAfter(current, top, bottom) })
  }, [ scroller, content ])

  // At the very top that is where it stays, and then no more of the content can be seen
  // than fits: known without a look, which the observer will take soon enough.
  const shift = useCallback(() => {
    const { scrollTop, height } = seen.current
    if (scrollTop > 0)
      measure()
    else
      setVisible(current =>
        current.bottom >= height ? current : { ...current, bottom: Math.ceil(height / STEP_PX) * STEP_PX })
  }, [ measure ])

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Makes up for the margin once nothing has jumped for a while.
  useEffect(() => {
    if (visible.margin === OVERSCAN_PX)
      return

    const settled = setTimeout(() =>
      setVisible(current =>
        ({ ...current, margin: OVERSCAN_PX })), SETTLED_MS)
    return () =>
      clearTimeout(settled)
  }, [ visible ])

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
      element.removeEventListener('scroll', measure)
      observer?.disconnect()
      arrivals?.disconnect()
    }
  }, [ scroller, measure ])

  const { top, bottom, margin } = visible
  return { from: top - margin, to: bottom + margin, top, offset, scrolled, measure, shift }
}
