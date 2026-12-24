import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLatest, createThrottle, runInSlices, runNow, sortSteps } from '../../src/app/utils/schedule'


describe('sortSteps', () => {
  type AType = { value: number }

  type BType = { value: number }

  const byValue = (a: AType, b: BType) =>
    a.value - b.value

  it.each([ 0, 1, 511, 512, 513, 5000 ])('sorts %i items, stably, without touching the input', async count => {
    const items = Array.from({ length: count }, (_, i) =>
      ({ value: i * 7919 % 97, i }))
    const before = [ ...items ]

    expect(runNow(sortSteps(items, byValue))).toEqual([ ...items ].sort(byValue))
    expect(await runInSlices(sortSteps(items, byValue))).toEqual([ ...items ].sort(byValue))
    expect(items).toEqual(before)
  })

  it('gives up when it is no longer wanted', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(runInSlices(sortSteps([{ value: 1 }], byValue), controller.signal)).rejects.toThrow()
  })
})

describe('createLatest', () => {
  // A job that ends when it is told to.
  function setUp () {
    const ends: (() => void)[] = []
    const publish              = vi.fn()
    const run                  = vi.fn(async (input: string, signal: AbortSignal) => {
      await new Promise<void>(resolve => {
        ends.push(resolve)
      })
      signal.throwIfAborted()
      return input.toUpperCase()
    })
    const finish = async () => {
      ends.shift()?.()
      await new Promise(resolve => {
        setTimeout(resolve, 0)
      })
    }
    return { latest: createLatest(run, publish), run, publish, finish }
  }

  it('finishes what it is at, then does the last of what it was asked for', async () => {
    const { latest, run, publish, finish } = setUp()
    for (const input of [ 'a', 'b', 'c' ])
      latest.request(input)

    await finish()
    await finish()
    expect(run.mock.calls.map(([ input ]) =>
      input)).toEqual([ 'a', 'c' ])
    expect(publish.mock.calls).toEqual([[ 'A' ], [ 'C' ]])
  })

  it('publishes nothing it was told to drop, and carries on after', async () => {
    const { latest, publish, finish } = setUp()
    latest.request('a')
    latest.cancel()
    latest.request('b')

    await finish()
    await finish()
    expect(publish.mock.calls).toEqual([[ 'B' ]])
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
