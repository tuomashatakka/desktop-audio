import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finishBeforeQuit } from '../../src/main/quit'


const { app, flushStorageData, spawn } = vi.hoisted(() =>
  ({ app: { quit:                      vi.fn(),
    on:                        vi.fn(),
    relaunch:                  vi.fn(),
    releaseSingleInstanceLock: vi.fn(),
    getAppPath:                () =>
      '/app' },
  flushStorageData: vi.fn(),
  spawn:            vi.fn(() =>
    ({ unref: vi.fn() })) }))

vi.mock('node:child_process', () =>
  ({ spawn }))

vi.mock('electron', () =>
  ({ app, session: { defaultSession: { flushStorageData }}}))

/** Asks to quit; says whether the app was allowed to. */
const attempt = (events: EventEmitter): boolean => {
  const event = { preventDefault: vi.fn() }
  events.emit('will-quit', event)
  return event.preventDefault.mock.calls.length === 0
}

const nothing = async () => {}

const succeed = async () =>
  true

/** Something to be waited for until it is told to be over. */
function pending<T> () {
  let resolve: (value: T) => void = () => {}
  const wait = vi.fn(async () =>
    await new Promise<T>(settle => {
      resolve = settle
    }))
  return { wait,
    end: (value: T) =>
      resolve(value) }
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
    const writing = pending<void>()
    const close   = vi.fn(succeed)
    finishBeforeQuit({ settled: writing.wait, close })

    expect(attempt(events)).toBe(false)
    expect(attempt(events)).toBe(false)
    expect(writing.wait).toHaveBeenCalledOnce()
    expect(close).not.toHaveBeenCalled()

    writing.end()
    await vi.waitFor(() =>
      expect(app.quit).toHaveBeenCalledOnce())
    expect(attempt(events)).toBe(true)
  })

  it('leaves all the same when that fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    finishBeforeQuit({ settled: nothing,
      close:   async () =>
        await Promise.reject(new Error('disk full')) })
    attempt(events)

    await vi.waitFor(() =>
      expect(app.quit).toHaveBeenCalledOnce())
    expect(attempt(events)).toBe(true)
  })

  // Nothing that is done in good order gets past such a thread, `process.exit` included.
  it('goes the hard way when something has not ended, with what the page stored on the disk', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const kill     = vi.spyOn(process, 'kill').mockReturnValue(true)
    const comeBack = finishBeforeQuit({ settled: nothing,
      close:   async () =>
        false })
    expect(attempt(events)).toBe(false)

    await vi.advanceTimersByTimeAsync(100)
    expect(flushStorageData).toHaveBeenCalledOnce()
    expect(kill).not.toHaveBeenCalled()

    // Which leaves nobody to start it again but itself.
    comeBack(() => {})
    await vi.advanceTimersByTimeAsync(1000)
    expect(spawn).toHaveBeenCalledExactlyOnceWith(process.execPath, expect.any(Array), expect.objectContaining({ detached: true }))
    expect(kill).toHaveBeenCalledExactlyOnceWith(process.pid, 'SIGKILL')
    expect(app.quit).not.toHaveBeenCalled()
    kill.mockRestore()
  })

  // Right after the start there is no worker yet, and nothing to wait for. Electron does
  // not hear what it is asked while it is still busy with being asked to quit.
  it('does not ask to go before it has been told to stay', async () => {
    finishBeforeQuit({ settled: nothing, close: succeed })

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

  it('stays for whoever wants it back while it is still writing, and can be quit again', async () => {
    const writing  = pending<void>()
    const close    = vi.fn(succeed)
    const open     = vi.fn()
    const comeBack = finishBeforeQuit({ settled: writing.wait, close })

    attempt(events)
    comeBack(open)
    expect(open).toHaveBeenCalledOnce()
    writing.end()
    await new Promise(setImmediate)
    expect(close).not.toHaveBeenCalled()

    attempt(events)
    writing.end()
    await vi.waitFor(() =>
      expect(app.quit).toHaveBeenCalledOnce())
    expect(close).toHaveBeenCalledOnce()
    expect(app.relaunch).not.toHaveBeenCalled()
  })

  it('starts again for whoever wants it back when it is all but gone', async () => {
    const closing  = pending<boolean>()
    const open     = vi.fn()
    const comeBack = finishBeforeQuit({ settled: nothing, close: closing.wait })

    attempt(events)
    await vi.waitFor(() =>
      expect(closing.wait).toHaveBeenCalled())
    comeBack(open, [ '/music/a.mp3' ])
    closing.end(true)
    await vi.waitFor(() =>
      expect(app.quit).toHaveBeenCalledOnce())
    expect(open).not.toHaveBeenCalled()
    // With what it was wanted for, which nobody could be told any more.
    expect(app.relaunch).toHaveBeenCalledExactlyOnceWith({ args: expect.arrayContaining([ '/music/a.mp3' ]) })
  })
})
