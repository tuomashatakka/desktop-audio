import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishBeforeQuit } from '../../src/main/quit'


const { app, flushStorageData } = vi.hoisted(() =>
  ({ app: { quit: vi.fn(), on: vi.fn() }, flushStorageData: vi.fn() }))

vi.mock('electron', () =>
  ({ app, session: { defaultSession: { flushStorageData }}}))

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
      await new Promise<boolean>(resolve => {
        done = () =>
          resolve(true)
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

  // Nothing that is done in good order gets past such a thread, `process.exit` included.
  it('goes the hard way when something has not ended, with what the page stored on the disk', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
    finishBeforeQuit(async () =>
      false)
    expect(attempt(events)).toBe(false)

    await vi.advanceTimersByTimeAsync(100)
    expect(flushStorageData).toHaveBeenCalledOnce()
    expect(kill).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1000)
    expect(kill).toHaveBeenCalledExactlyOnceWith(process.pid, 'SIGKILL')
    expect(app.quit).not.toHaveBeenCalled()
    kill.mockRestore()
  })

  // Right after the start there is no worker yet, and nothing to wait for. Electron does
  // not hear what it is asked while it is still busy with being asked to quit.
  it('does not ask to go before it has been told to stay', async () => {
    finishBeforeQuit(async () =>
      true)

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
