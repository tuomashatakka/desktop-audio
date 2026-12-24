/**
 * Keeps one's place in a windowed list while everything in it moves.
 *
 * Grouping, row height, a wider window, a scan adding rows above: each of them
 * lays the list out anew, and the same scroll offset is then somewhere else
 * entirely. The browser has scroll anchoring for this, but it goes by elements,
 * and the ones that were on screen are exactly the ones that no longer exist.
 */
import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { ScrollWindow } from './useScrollWindow'


/** A list, as far as finding one's place in it goes. Offsets are its own. */
export interface Anchored {

  /** Names what is listed and in which order; a new name starts at the top. */
  readonly contents: string

  /** Changes whenever anything in the list moves. */
  readonly layout: unknown

  /** What is at an offset: the thing itself, then whatever would do instead. */
  readonly at: (offset: number) => readonly string[]

  /** The offset that puts a thing at the top, if it is there. */
  readonly offsetOf: (key: string) => number | undefined
}

/** Where to scroll to, given what the list was and what it has become. */
export function keepPlace (was: Anchored, now: Anchored, offset: number): number {
  const keys      = was.at(offset)
  const [ exact ] = keys
  const key       = keys.find(candidate =>
    now.offsetOf(candidate) !== undefined)
  const target       = key === undefined ? 0 : now.offsetOf(key) ?? 0
  const isPixelExact = key !== undefined && key === exact

  return target + (isPixelExact ? offset - (was.offsetOf(key) ?? offset) : 0)
}

/**
 * @param offset How far into `content` the scroller is, as of the last scroll —
 *   by the time a new layout can be looked at, the browser has clamped it.
 * @param measure Called once everything is where it is going to be.
 */
export function useScrollAnchor (
  scroller: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  { offset, measure }: Pick<ScrollWindow, 'offset' | 'measure'>,
  now: Anchored
): void {
  const last = useRef(now)

  useLayoutEffect(() => {
    const was    = last.current
    last.current = now

    const element = scroller.current
    if (element && offset.current > 0) {
      if (was.contents !== now.contents)
        element.scrollTop = 0
      else if (was.layout !== now.layout)
        element.scrollTop = (content.current?.offsetTop ?? 0) + keepPlace(was, now, offset.current)
    }
    measure()
  })
}
