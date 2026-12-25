import path from 'node:path'
import { pathToFileURL } from 'node:url'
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
        process.getBuiltinModule('node:path').resolve('/app') },
    ipcMain: { handle: listen }}
})

type Listener = (...args: readonly unknown[]) => unknown

vi.mock('electron', () =>
  electron)

/** On Windows that is on some drive. */
const at = (location: string): string =>
  path.resolve(location)

const take = () =>
  electron.listeners['files:take']!()

describe('pathsIn', () => {
  it('finds the files among the arguments, wherever they are named from', () => {
    const url = pathToFileURL(at('/d/e f.mp3')).href
    expect(pathsIn([ '--flag', '/a/b.mp3', 'c.mp3', url, 'file://elsewhere/g.mp3' ], '/home')).toEqual([
      at('/a/b.mp3'), at('/home/c.mp3'), at('/d/e f.mp3'),
      // Another computer is somewhere that Windows can open files from.
      ...process.platform === 'win32' ? [ '\\\\elsewhere\\g.mp3' ] : [],
    ])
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

    expect(take()).toEqual([ at('/a.mp3') ])
    expect(take()).toEqual([])
  })

  it('announces files that are opened together once', () => {
    process.argv = [ 'electron' ]
    handleOpenedFiles(announce)

    const event = { preventDefault: vi.fn() }
    electron.listeners['open-file']!(event, at('/a.mp3'))
    vi.advanceTimersByTime(100)
    electron.listeners['second-instance']!({}, [ 'electron', '--flag', 'b.mp3' ], '/music')
    expect(announce).not.toHaveBeenCalled()

    vi.runAllTimers()
    expect(event.preventDefault).toHaveBeenCalled()
    expect(announce).toHaveBeenCalledOnce()
    expect(take()).toEqual([ at('/a.mp3'), at('/music/b.mp3') ])
  })
})
