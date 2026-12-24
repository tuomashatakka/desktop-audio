/**
 * Where the window was, so it can open there again.
 *
 * Bounds that no longer land on any display — a monitor that has since been
 * unplugged — are dropped rather than restored, or the app would open
 * somewhere nobody can see it.
 */
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { app, screen } from 'electron'
import type { BrowserWindow, Rectangle } from 'electron'


/** Resizing fires continuously; only where it comes to rest is worth a write. */
const SAVE_DELAY_MS = 500

/** The write under way, if there is one. */
let saving = Promise.resolve()

export interface WindowState {
  readonly bounds?:    Rectangle
  readonly maximized?: boolean
}

const statePath = () =>
  path.join(app.getPath('userData'), 'window-state.json')

function isOnScreen (bounds: Rectangle): boolean {
  return screen.getAllDisplays().some(({ workArea }) =>
    bounds.x < workArea.x + workArea.width &&
    bounds.x + bounds.width > workArea.x &&
    bounds.y < workArea.y + workArea.height &&
    bounds.y >= workArea.y - 1)
}

export async function loadWindowState (): Promise<WindowState> {
  try {
    const { bounds, maximized } = JSON.parse(await readFile(statePath(), 'utf8')) as WindowState
    return { bounds: bounds && isOnScreen(bounds) ? bounds : undefined, maximized }
  }
  catch {
    return {}
  }
}

/** Resolves once what was last remembered is on disk. */
export const windowStateSaved = (): Promise<void> =>
  saving

export function trackWindowState (win: BrowserWindow): void {
  let timer: ReturnType<typeof setTimeout> | undefined

  const save = () => {
    timer = undefined
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen())
      return

    const state: WindowState = { bounds: win.getNormalBounds(), maximized: win.isMaximized() }
    saving = writeFile(statePath(), JSON.stringify(state)).catch(() => {
      // Opening somewhere else next time is not worth telling anyone about.
    })
  }

  const saveSoon = () => {
    clearTimeout(timer)
    timer = setTimeout(save, SAVE_DELAY_MS)
  }

  win.on('resize', saveSoon)
  win.on('move', saveSoon)
  win.on('maximize', saveSoon)
  win.on('unmaximize', saveSoon)

  // Resized and closed in one go: there is no later to put it off to.
  win.on('close', () => {
    if (timer === undefined)
      return
    clearTimeout(timer)
    save()
  })
}
