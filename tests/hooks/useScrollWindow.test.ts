import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useScrollAnchor } from '../../src/app/hooks/useScrollAnchor'
import type { Anchored } from '../../src/app/hooks/useScrollAnchor'
import { useScrollWindow } from '../../src/app/hooks/useScrollWindow'


/** More than is rendered past either edge. */
const MARGIN = 700

const LIST: Anchored = {
  contents: '',
  isReady:  true,
  layout:   {},
  at:       () =>
    [],
  offsetOf: () =>
    undefined,
}

/** A list in something that scrolls, `above` pixels down in it. */
function setUp (above: number) {
  const scroller = { current: document.createElement('div') }
  const content  = { current: document.createElement('div') }
  const place    = { above }

  Object.defineProperty(content.current, 'offsetTop', { get: () =>
    place.above })
  scroller.current.append(content.current)

  const { result, rerender } = renderHook(() => {
    const { from, to, ...position } = useScrollWindow(scroller, content)
    useScrollAnchor(scroller, content, position, { ...LIST, above: place.above })
    return { from, to }
  })

  return {
    result,
    rerender,
    place,
    scrollTo: (top: number) =>
      act(() => {
        scroller.current.scrollTop = top
        scroller.current.dispatchEvent(new Event('scroll'))
      }),
  }
}

describe('useScrollWindow', () => {
  it('follows the scrolling', () => {
    const { result, scrollTo } = setUp(0)
    scrollTo(5000)

    expect(result.current.from).toBeLessThan(5000)
    expect(result.current.from).toBeGreaterThan(5000 - MARGIN)
    expect(result.current.to).toBeGreaterThan(5000)
  })

  // Grouping a folder takes the rows of its subfolders away from above the tracks.
  it('notices that what is above the list has gone, without a scroll to tell it', () => {
    const { result, rerender, place, scrollTo } = setUp(3000)
    scrollTo(3000)
    expect(result.current.from).toBeLessThan(0)

    place.above = 0
    rerender()
    expect(result.current.from).toBeGreaterThan(3000 - MARGIN)
  })

  it('has what can be seen first after a jump, and room around it a moment later', async () => {
    const { result, scrollTo } = setUp(0)
    scrollTo(50_000)

    const { from, to } = result.current
    expect(from).toBeGreaterThan(50_000 - 350)
    expect(from).toBeLessThanOrEqual(50_000)

    await waitFor(() =>
      expect(result.current.from).toBeLessThan(from))
    expect(result.current.to).toBeGreaterThan(to)
  })
})
