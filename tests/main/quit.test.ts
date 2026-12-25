import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishBeforeQuit } from '../../src/main/quit'


const app = vi.hoisted(() =>
  ({ quit: vi.fn(), on: vi.fn() }))

vi.mock('electron', () =>
  ({ app }))

/** Asks to quit; says whether the app was allowed to. */
const attempt = (events: EventEmitter): boolean => {
  const event = { preventDefault: vi.fn() }
  events.emit('will-quit', event)
  return event.preventDefault.mock.calls.length === 0
}

describe('finishBeforeQuit', () => {
  let events: EventEmitter

  beforeEach(() => {
    events = new EventEmitter()
    app.quit.mockReset()
    app.on.mockImplementation((name: string, listener: () => void) =>
      events.on(name, listener))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('stays until what is being written is written, and is asked only once', async () => {
    let done     = () => {}
    const finish = vi.fn(async () =>
      await new Promise<void>(resolve => {
        done = resolve
      }))
    finishBeforeQuit(finish)

    expect(attempt(events)).toBe(false)
    expect(attempt(events)).toBe(false)
    expect(finish).toHaveBeenCalledOnce()
    expect(app.quit).not.toHaveBeenCalled()

    done()
    await vi.waitFor(() =>
      expect(app.quit).toHaveBeenCalledOnce())
    expect(attempt(events)).toBe(true)
  })

  it('leaves all the same when that fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    finishBeforeQuit(async () =>
      await Promise.reject(new Error('disk full')))
    attempt(events)

    await vi.waitFor(() =>
      expect(app.quit).toHaveBeenCalledOnce())
    expect(attempt(events)).toBe(true)
  })

  // Right after the start there is no worker yet, and nothing to wait for. Electron does
  // not hear what it is asked while it is still busy with being asked to quit.
  it('does not ask to go before it has been told to stay', async () => {
    finishBeforeQuit(async () => {})

    let isBusy = true
    app.quit.mockImplementation(() =>
      expect(isBusy).toBe(false))
    attempt(events)
    await Promise.resolve()
    await Promise.resolve()
    isBusy = false

    await vi.waitFor(() =>
      expect(app.quit).toHaveBeenCalledOnce())
    expect(attempt(events)).toBe(true)
  })
})
