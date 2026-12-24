import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createThrottle, sortInSlices } from '../../src/app/utils/schedule'


describe('sortInSlices', () => {
  type AType = { value: number }

  type BType = { value: number }

  const byValue = (a: AType, b: BType) =>
    a.value - b.value

  it.each([ 0, 1, 511, 512, 513, 5000 ])('sorts %i items, stably, without touching the input', async count => {
    const items = Array.from({ length: count }, (_, i) =>
      ({ value: i * 7919 % 97, i }))
    const before = [ ...items ]

    expect(await sortInSlices(items, byValue)).toEqual([ ...items ].sort(byValue))
    expect(items).toEqual(before)
  })

  it('gives up when it is no longer wanted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(sortInSlices([{ value: 1 }], byValue, controller.signal)).rejects.toThrow()
  })
})

describe('createThrottle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('runs a burst once, and the next burst an interval later', () => {
    const run      = vi.fn()
    const throttle = createThrottle(run, 100)

    throttle.request()
    throttle.request()
    vi.advanceTimersByTime(0)
    expect(run).toHaveBeenCalledTimes(1)

    throttle.request()
    vi.advanceTimersByTime(50)
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(50)
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('flushes on demand and forgets on cancel', () => {
    const run      = vi.fn()
    const throttle = createThrottle(run, 100)

    throttle.request()
    throttle.flush()
    vi.advanceTimersByTime(1000)
    expect(run).toHaveBeenCalledTimes(1)

    throttle.request()
    throttle.cancel()
    vi.advanceTimersByTime(1000)
    expect(run).toHaveBeenCalledTimes(1)
  })
})
