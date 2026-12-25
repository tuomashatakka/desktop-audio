import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { keepPlace, useScrollAnchor, wasLeft } from '../../src/app/hooks/useScrollAnchor'
import type { Anchored } from '../../src/app/hooks/useScrollAnchor'


const LETTERS = [ 'a', 'b', 'c', 'd' ]

/** A list of equally tall things, each with something to stand in for it. */
const list = (keys: readonly string[], height: number): Anchored =>
  ({
    contents: '',
    isReady:  true,
    layout:   {},
    at:       offset =>
      [ keys[Math.floor(offset / height)] ?? '', 'group' ],
    offsetOf: key =>
      keys.includes(key) ? keys.indexOf(key) * height : undefined,
  })

describe('keepPlace', () => {
  it('follows what was at the top, to the pixel', () => {
    expect(keepPlace(list(LETTERS, 10), list([ 'x', 'y', ...LETTERS ], 10), 23)).toBe(43)
    expect(keepPlace(list(LETTERS, 10), list(LETTERS, 40), 20)).toBe(80)
  })

  it('makes do with what stands in for it, from its beginning', () => {
    expect(keepPlace(list(LETTERS, 10), list([ 'x', 'group' ], 10), 23)).toBe(10)
  })

  it('goes to the top when none of it is left', () => {
    expect(keepPlace(list(LETTERS, 10), list([ 'x' ], 10), 23)).toBe(0)
  })
})

/** A list on the page, scrolled to `offset`, below a header of `header`. */
function show (now: Anchored, offset: number, header = 0) {
  const scroller = document.createElement('div')
  const content  = Object.defineProperty(document.createElement('div'), 'offsetTop', { value: header })
  const position = { offset: { current: offset }, scrolled: { current: offset + header }, measure: vi.fn(), shift: vi.fn() }
  const hook     = renderHook(anchored =>
    useScrollAnchor({ current: scroller }, { current: content }, position, anchored), { initialProps: now })
  return { ...hook, scroller }
}

describe('coming back to a list', () => {
  it('is where it was left, however it has changed', () => {
    show({ ...list(LETTERS, 10), visit: 1 }, 23).unmount()
    expect(wasLeft(1)).toBe(true)

    expect(show({ ...list([ 'x', ...LETTERS ], 40), visit: 1 }, 0, 30).scroller.scrollTop).toBe(30 + 120 + 3)
    expect(show({ ...list(LETTERS, 10), visit: 2 }, 0).scroller.scrollTop).toBe(0)
  })

  it('waits for the list to be put together', () => {
    show({ ...list(LETTERS, 10), visit: 3 }, 20).unmount()

    const nothing                = { ...list([], 10), visit: 3, isReady: false }
    const { scroller, rerender } = show(nothing, 0)
    expect(scroller.scrollTop).toBe(0)

    rerender({ ...list(LETTERS, 10), visit: 3 })
    expect(scroller.scrollTop).toBe(20)

    // Once, and from then on it is scrolled by whoever is reading it.
    scroller.scrollTop = 5
    rerender({ ...list(LETTERS, 10), visit: 3 })
    expect(scroller.scrollTop).toBe(5)
  })

  it('knows a place above it as well, among the folders', () => {
    show({ ...list(LETTERS, 10), visit: 4 }, -70, 100).unmount()
    expect(show({ ...list(LETTERS, 10), visit: 4 }, 0, 100).scroller.scrollTop).toBe(30)

    // The top is the top, however much more there is above the same list as a table.
    show({ ...list(LETTERS, 10), visit: 5 }, -12, 12).unmount()
    expect(show({ ...list(LETTERS, 10), visit: 5 }, 0, 100).scroller.scrollTop).toBe(0)
  })
})
