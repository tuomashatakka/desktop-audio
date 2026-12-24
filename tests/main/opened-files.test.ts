import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleOpenedFiles, pathsIn } from '../../src/main/opened-files'


const electron = vi.hoisted(() => {
  const listeners: Record<string, Listener> = {}
  const listen                              = (name: string, listener: Listener) => {
    listeners[name] = listener
  }
  return { listeners,
    app: { on:         listen,
      getAppPath: () =>
        '/app' },
    ipcMain: { handle: listen }}
})

type Listener = (...args: readonly unknown[]) => unknown

vi.mock('electron', () =>
  electron)

const take = () =>
  electron.listeners['files:take']!()

describe('pathsIn', () => {
  it('finds the files among the arguments, wherever they are named from', () => {
    expect(pathsIn([ '--flag', '/a/b.mp3', 'c.mp3', 'file:///d/e%20f.mp3', 'file://elsewhere/g.mp3' ], '/home'))
      .toEqual([ '/a/b.mp3', '/home/c.mp3', '/d/e f.mp3' ])
  })
})

describe('handleOpenedFiles', () => {
  const announce = vi.fn()
  const { argv } = process

  beforeEach(() => {
    vi.useFakeTimers()
    announce.mockReset()
  })

  afterEach(() => {
    process.argv = argv
    vi.useRealTimers()
  })

  it('keeps what the app was started with until the page asks, and hands it over once', () => {
    process.argv = [ 'electron', '/app', '/a.mp3' ]
    handleOpenedFiles(announce)

    expect(take()).toEqual([ '/a.mp3' ])
    expect(take()).toEqual([])
  })

  it('announces files that are opened together once', () => {
    process.argv = [ 'electron' ]
    handleOpenedFiles(announce)

    const event = { preventDefault: vi.fn() }
    electron.listeners['open-file']!(event, '/a.mp3')
    vi.advanceTimersByTime(100)
    electron.listeners['second-instance']!({}, [ 'electron', '--flag', 'b.mp3' ], '/music')
    expect(announce).not.toHaveBeenCalled()

    vi.runAllTimers()
    expect(event.preventDefault).toHaveBeenCalled()
    expect(announce).toHaveBeenCalledOnce()
    expect(take()).toEqual([ '/a.mp3', '/music/b.mp3' ])
  })
})
