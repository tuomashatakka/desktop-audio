import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadWindowState, trackWindowState, windowStateSaved } from '../../src/main/window-state'


const BOUNDS = { x: 10, y: 20, width: 800, height: 600 }

const profile = vi.hoisted(() =>
  ({ folder: '' }))

const stateFile = () =>
  path.join(profile.folder, 'window-state.json')

vi.mock('electron', () =>
  ({
    app: { getPath: () =>
      profile.folder },
    screen: { getAllDisplays: () =>
      [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 }}]},
  }))

function fakeWindow (): BrowserWindow {
  return Object.assign(new EventEmitter(), {
    isDestroyed: () =>
      false,
    isMinimized: () =>
      false,
    isFullScreen: () =>
      false,
    isMaximized: () =>
      false,
    getNormalBounds: () =>
      BOUNDS,
  }) as unknown as BrowserWindow
}

beforeEach(async () => {
  profile.folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-window-'))
})

afterEach(async () => {
  await rm(profile.folder, { recursive: true, force: true })
})

describe('window state', () => {
  it('is saved on closing right after a resize, and found again', async () => {
    const win = fakeWindow()
    trackWindowState(win)
    win.emit('resize')
    win.emit('close')
    await windowStateSaved()

    expect(await loadWindowState()).toEqual({ bounds: BOUNDS, maximized: false })
  })

  it('is left alone when nothing moved', async () => {
    const win = fakeWindow()
    trackWindowState(win)
    win.emit('close')
    await windowStateSaved()
    await expect(readFile(stateFile())).rejects.toThrow('ENOENT')
  })

  it('forgets a place no display covers any more, and survives a broken file', async () => {
    await writeFile(stateFile(), JSON.stringify({ bounds: { ...BOUNDS, x: 5000 }, maximized: true }))
    expect(await loadWindowState()).toEqual({ bounds: undefined, maximized: true })

    await writeFile(stateFile(), '{')
    expect(await loadWindowState()).toEqual({})
  })
})
