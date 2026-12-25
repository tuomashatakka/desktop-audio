import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleFrozenPage } from '../../src/main/frozen-page'


const electron = vi.hoisted(() => {
  const answers: ((response: number) => void)[] = []
  const showMessageBox                          = vi.fn((_win: unknown, _question: Question) =>
    new Promise<{ response: number }>(resolve => {
      answers.push(response =>
        resolve({ response }))
    }))
  return { answers, dialog: { showMessageBox }}
})

interface Question {
  readonly signal: AbortSignal
}

vi.mock('electron', () =>
  electron)

function openWindow () {
  const destroy                 = vi.fn()
  const forcefullyCrashRenderer = vi.fn()
  const win                     = Object.assign(new EventEmitter(), {
    destroy,
    isDestroyed: () =>
      false,
    webContents: { forcefullyCrashRenderer },
  })
  handleFrozenPage(win as unknown as BrowserWindow)
  return { win, destroy, forcefullyCrashRenderer }
}

const answer = async (response: number) => {
  electron.answers.splice(0).forEach(reply =>
    reply(response))
  await vi.advanceTimersByTimeAsync(0)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  electron.dialog.showMessageBox.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('a window that is told to close', () => {
  it('does so without its page if that has nothing to say for long enough', () => {
    const { win, destroy } = openWindow()
    win.emit('close')
    vi.advanceTimersByTime(2000)
    expect(destroy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(2000)
    expect(destroy).toHaveBeenCalledOnce()
  })

  it('is left alone once it has', () => {
    const { win, destroy } = openWindow()
    win.emit('close')
    win.emit('closed')
    vi.advanceTimersByTime(60_000)
    expect(destroy).not.toHaveBeenCalled()
  })
})

describe('a page that hangs', () => {
  it('is started over if that is what one wants, and asked about once', async () => {
    const { win, forcefullyCrashRenderer } = openWindow()
    win.emit('unresponsive')
    win.emit('unresponsive')
    expect(electron.dialog.showMessageBox).toHaveBeenCalledOnce()

    await answer(1)
    expect(forcefullyCrashRenderer).toHaveBeenCalledOnce()
  })

  it('is waited for otherwise, and asked about again the next time', async () => {
    const { win, forcefullyCrashRenderer } = openWindow()
    win.emit('unresponsive')
    await answer(0)
    expect(forcefullyCrashRenderer).not.toHaveBeenCalled()
    win.emit('unresponsive')
    expect(electron.dialog.showMessageBox).toHaveBeenCalledTimes(2)
  })

  it('has the question withdrawn when it comes round by itself', async () => {
    const { win, forcefullyCrashRenderer } = openWindow()
    win.emit('unresponsive')
    win.emit('responsive')
    expect(electron.dialog.showMessageBox.mock.lastCall?.[1].signal.aborted).toBe(true)

    // The system may count that as either.
    await answer(1)
    expect(forcefullyCrashRenderer).not.toHaveBeenCalled()
  })
})
