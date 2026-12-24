/**
 * Slides an element along in time with the music, without a frame loop.
 *
 * The position arrives a few times a second, which is nowhere near enough to
 * move something smoothly. Rather than interpolate it by hand on every frame —
 * and make the page lay itself out sixty times a second — this starts one linear
 * animation and lets the compositor run it. Each tick only checks that the
 * animation is still where the audio is, and starts a new one if it is not:
 * after a seek, a stall, or a very long time.
 */
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { prefersReducedMotion } from '../utils/motion'


/** How far one animation runs before it has to be replaced. */
const RUN_S = 120

/** Out of step by more than this is a jump, not jitter. */
const TOLERANCE_S = 0.08

interface Slide {
  readonly from:      number
  readonly rate:      number
  readonly startedAt: number
  readonly animation: Animation
}

const positionOf = ({ from, rate, startedAt }: Slide, now: number) =>
  from + (now - startedAt) / 1000 * rate

/** Where the lane is, `seconds` in. The scale is the stylesheet's to decide. */
const offset = (seconds: number) =>
  `calc(${(-seconds).toFixed(3)} * var(--chord-pps)) 0`

/**
 * @param seconds How far along the lane should be right now.
 * @param rate Seconds of lane per second of clock.
 */
export function useSlidingLane<T extends HTMLElement> (seconds: number, moving: boolean, rate: number): RefObject<T | null> {
  const ref   = useRef<T | null>(null)
  const slide = useRef<Slide | null>(null)

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Drives a Web Animation, which lives on the element rather than in a render.
  useEffect(() => {
    const lane = ref.current
    if (!lane)
      return

    const now     = performance.now()
    const running = slide.current
    const inStep  = running?.rate === rate && now - running.startedAt < RUN_S * 500 &&
      Math.abs(positionOf(running, now) - seconds) < TOLERANCE_S

    if (moving && inStep)
      return

    running?.animation.cancel()
    slide.current        = null
    lane.style.translate = offset(seconds)

    if (moving && !prefersReducedMotion())
      slide.current = {
        rate,
        from:      seconds,
        startedAt: now,
        animation: lane.animate(
          { translate: [ offset(seconds), offset(seconds + RUN_S * rate) ]},
          { duration: RUN_S * 1000, fill: 'forwards' }
        ),
      }
  }, [ seconds, moving, rate ])

  return ref
}
