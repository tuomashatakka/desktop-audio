/**
 * Scrolls a lyrics panel in step with playback, and yields to the reader for
 * good the moment they scroll it themselves.
 *
 * Timed lyrics keep the line being sung in the middle. Without times the panel
 * can only be scrolled *proportionally* — 40% through the track, 40% of the
 * overflow has gone past — which is a guess, and being wrong about it is
 * exactly why taking over has to be free.
 *
 * **Takeover is read from input events, not from scroll position.** The
 * obvious test — "did it end up somewhere other than where we put it?" — stops
 * working the moment the scroll is smooth, because a smooth scroll spends most
 * of its life somewhere other than its target and fires a `scroll` event on
 * every frame of the way there. A wheel, a drag or an arrow key is the reader
 * taking over; nothing else is.
 */
import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { listenAll } from '../utils/events'
import { prefersReducedMotion } from '../utils/motion'


/** The gestures that hand the panel over. `scroll` is deliberately not one. */
const TAKEOVER_EVENTS = [ 'wheel', 'touchmove', 'keydown' ]

interface LyricsScroll {

  /** Whether the panel is showing; nothing is measured while it is not. */
  readonly enabled: boolean

  /** Index of the line being sung, or `null` for lyrics without times. */
  readonly line: number | null

  /** 0–1 through the track, for when there is no line to go by. */
  readonly progress: number

  /** Changing this starts following again — a new track, or a reopened panel. */
  readonly resetKey: string
}

function clamp01 (value: number): number {
  return Math.min(Math.max(value, 0), 1)
}

/** Smooth is the whole point here, but not against the user's stated wishes. */
function scrollBehavior (): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth'
}

/** Where the panel has to be scrolled to, or `null` to leave it alone. */
function targetOf (element: HTMLElement, line: number | null, progress: number): number | null {
  if (line === null)
    return Math.round((element.scrollHeight - element.clientHeight) * clamp01(progress))

  const row = element.querySelector<HTMLElement>('[aria-current]')?.parentElement
  return row
    ? row.offsetTop - (element.clientHeight - row.offsetHeight) / 2
    : null
}

export function useLyricsScroll<T extends HTMLElement> (
  { enabled, line, progress, resetKey }: LyricsScroll
): RefObject<T | null> {
  const ref     = useRef<T | null>(null)
  const manual  = useRef(false)
  const lastKey = useRef(resetKey)

  // Reset in render rather than in an effect: these are refs, so there is
  // nothing to commit and nothing a discarded render could leave behind.
  if (lastKey.current !== resetKey) {
    lastKey.current = resetKey
    manual.current  = false
  }

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Binds DOM input listeners. There is no render-time way to notice the reader taking the panel over.
  useEffect(() => {
    const element = ref.current
    if (!element)
      return

    const take = () => {
      manual.current = true
    }

    const subscription = listenAll(
      element,
      Object.fromEntries(TAKEOVER_EVENTS.map(type =>
        [ type, take ]))
    )

    return () =>
      subscription.dispose()
  }, [])

  /** With a line to follow, the ticks between two of them change nothing. */
  const position = line ?? progress

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Calls `scroll()` on an element. Scroll offset is not a rendered value; it exists only after layout and can only be set imperatively.
  useEffect(() => {
    const element = ref.current
    if (!enabled || !element || manual.current)
      return

    const top = targetOf(element, line, progress)
    if (top !== null)
      element.scroll({ top, behavior: scrollBehavior() })
  }, [ enabled, position ])

  return ref
}
