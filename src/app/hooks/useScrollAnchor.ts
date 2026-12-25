/**
 * Keeps one's place in a windowed list while everything in it moves.
 *
 * Grouping, row height, a wider window, a scan adding rows above: each of them
 * lays the list out anew, and the same scroll offset is then somewhere else
 * entirely. The browser has scroll anchoring for this, but it goes by elements,
 * and the ones that were on screen are exactly the ones that no longer exist.
 *
 * The same goes for a list that is left and come back to, which is made anew.
 */
import { useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { byVisit } from '../services/trail'
import type { ScrollWindow } from './useScrollWindow'


/** The place of what is above a list, as far as that goes. */
const NOWHERE: Place = { keys: [], within: 0 }

/** Where the lists that are gone were left, by visit. */
const left = byVisit<Bookmark>()

/** A list, as far as finding one's place in it goes. Offsets are its own. */
export interface Anchored {

  /** Which stay at this list it is. One that is come back to is where it was left. */
  readonly visit?: number | undefined

  /** Names what is listed and in which order; a new name starts at the top. */
  readonly contents: string

  /** Whether what is listed is known yet, and how tall that is. */
  readonly isReady: boolean

  /** Changes whenever anything in the list moves. */
  readonly layout: unknown

  /** Changes whenever something above the list, in what it scrolls in, comes or goes. */
  readonly above?: unknown

  /** What is at an offset: the thing itself, then whatever would do instead. */
  readonly at: (offset: number) => readonly string[]

  /** The offset that puts a thing at the top, if it is there. */
  readonly offsetOf: (key: string) => number | undefined
}

/** Where in a list one is, in terms of what is there. */
interface Place {
  readonly keys: readonly string[]

  /** How far past the first of them. */
  readonly within: number
}

/** Where a list was left. Above it, among what else it scrolls with, that is just so far. */
interface Bookmark extends Place {
  readonly scrolled: number
}

/** Whether this is a list that is come back to. */
export const wasLeft = (visit: number | undefined): boolean =>
  left.get(visit) !== undefined

/** What is at an offset, to be found again whatever becomes of the list. */
function placeAt (list: Anchored, offset: number): Place {
  const keys = list.at(offset)
  const top  = keys[0] === undefined ? 0 : list.offsetOf(keys[0]) ?? offset
  return { keys, within: offset - top }
}

/** The offset a place is at now. */
function offsetOfPlace (list: Anchored, { keys, within }: Place): number {
  const key = keys.find(candidate =>
    list.offsetOf(candidate) !== undefined)
  if (key === undefined)
    return 0
  return (list.offsetOf(key) ?? 0) + (key === keys[0] ? within : 0)
}

/** Where to scroll to, given what the list was and what it has become. */
export const keepPlace = (was: Anchored, now: Anchored, offset: number): number =>
  offsetOfPlace(now, placeAt(was, offset))

/**
 * @param offset How far into `content` the scroller is, as of the last scroll —
 *   by the time a new layout can be looked at, the browser has clamped it.
 * @param measure Called when the list has been scrolled, once it is there.
 * @param shift Called when it has only been moved, by what is above it.
 */
export function useScrollAnchor (
  scroller: RefObject<HTMLElement | null>,
  content: RefObject<HTMLElement | null>,
  { offset, scrolled, measure, shift }: Pick<ScrollWindow, 'offset' | 'scrolled' | 'measure' | 'shift'>,
  now: Anchored
): void {
  const { visit } = now
  const last      = useRef(now)
  const returning = useRef<Bookmark | undefined>(undefined)

  useLayoutEffect(() => {
    if (visit === undefined)
      return

    returning.current = left.get(visit)
    return () => {
      const place = offset.current > 0 ? placeAt(last.current, offset.current) : NOWHERE
      left.set(visit, { ...place, scrolled: scrolled.current })
    }
  }, [ visit, offset, scrolled ])

  useLayoutEffect(() => {
    const was    = last.current
    last.current = now

    const element = scroller.current
    const isNew   = was.contents !== now.contents
    const isMoved = offset.current > 0 && (isNew || was.layout !== now.layout)

    if (element && isMoved)
      element.scrollTop = isNew
        ? 0
        : (content.current?.offsetTop ?? 0) + keepPlace(was, now, offset.current)
    if (isMoved)
      measure()
    else if (was.above !== now.above)
      shift()
  })

  // Only once the list is arranged is the page as tall as it was, whatever of it was showing.
  useLayoutEffect(() => {
    const back = returning.current
    if (!scroller.current || !back || !now.isReady)
      return

    returning.current          = undefined
    scroller.current.scrollTop = back.keys.length === 0
      ? back.scrolled
      : (content.current?.offsetTop ?? 0) + offsetOfPlace(now, back)
    measure()
  })
}
