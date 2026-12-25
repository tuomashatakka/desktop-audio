/**
 * The app's window: creating it, making sure it is *seen*, and the IPC its
 * custom titlebar needs.
 */
import path from 'node:path'
import { app, BrowserWindow, ipcMain, nativeImage } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent } from 'electron'
import icon from '../../assets/icon-256.png?inline'
import { log } from './log'
import { loadWindowState, trackWindowState } from './window-state'


/** Frameless windows paint their own background; the shell supplies the rest. */
const TRANSPARENT_BACKGROUND = '#00000000'

const DEFAULT_WIDTH  = 1200
const DEFAULT_HEIGHT = 800

/** Small enough to let the mini player tier be reachable by dragging. */
const MIN_WIDTH  = 60
const MIN_HEIGHT = 60

/**
 * How hard to chase a dev server that is not listening yet. Forge freezes
 * `http://localhost:<port>` into this bundle at build time, so the URL is fixed
 * before the server is up and a first load can legitimately lose the race.
 */
const LOAD_RETRIES     = 20
const LOAD_RETRY_DELAY = 250

/**
 * Backstop for revealing the window when no load event ever says it is ready.
 * Long enough that it never beats a healthy startup, short enough that a user
 * does not conclude the app is broken.
 */
const SHOW_FALLBACK_MS = 4000

/** Dying again this soon after being reloaded is not bad luck. */
const CRASH_LOOP_MS = 10_000

/** Said a moment after the start, and before that nothing is known about the graphics card. */
const graphicsKnown = new Promise<void>(resolve =>
  app.once('gpu-info-update', () =>
    resolve()))

/** Chromium's "load was cancelled by us", not a failure worth retrying. */
const ERR_ABORTED = -3

/**
 * Last-resort visible failure.
 *
 * The window is frameless and transparent, so a renderer that never loads is
 * not "a broken window" — it is *no window at all* to look at, while the
 * process stays alive.
 */
function errorPage (title: string, detail: string): string {
  return `data:text/html;charset=utf-8,${encodeURIComponent(
    '<html><body style="margin:0;font:14px/1.6 system-ui,sans-serif;' +
    'background:#1a1a1a;color:#eee;padding:2rem;-webkit-app-region:drag">' +
    `<h1 style="font-size:16px;margin:0 0 .5rem">${title}</h1>` +
    `<pre style="white-space:pre-wrap;color:#f88;margin:0">${detail}</pre></body></html>`
  )}`
}

/**
 * Reveal the window exactly once, on whichever signal comes first.
 *
 * `ready-to-show` is not a guarantee: on a frameless transparent window it can
 * simply never arrive, and a healthy process behind a window nobody can see is
 * indistinguishable from the app failing to start.
 */
function revealWhenReady (win: BrowserWindow): (via: string) => void {
  let shown = false

  const show = (via: string) => {
    if (shown || win.isDestroyed())
      return
    shown = true
    log.info(`window shown via ${via}`)
    win.show()
  }

  const fallback = setTimeout(show, SHOW_FALLBACK_MS, 'fallback timer')

  win.once('ready-to-show', () =>
    show('ready-to-show'))
  win.webContents.once('did-finish-load', () =>
    show('did-finish-load'))
  win.once('closed', () =>
    clearTimeout(fallback))

  return show
}

/** Load the app, chasing a dev server that is still starting. */
function loadRenderer (win: BrowserWindow, show: (via: string) => void): void {
  const load = () =>
    MAIN_WINDOW_VITE_DEV_SERVER_URL
      ? win.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL)
      : win.loadFile(path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`))

  let attempts = 0

  win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === ERR_ABORTED)
      return

    log.error(`renderer load failed (${code} ${description}) — ${url}`)

    if (attempts++ < LOAD_RETRIES) {
      setTimeout(() => {
        if (!win.isDestroyed())
          load().catch(() => {
            // Reported by the next `did-fail-load`.
          })
      }, LOAD_RETRY_DELAY)
      return
    }

    void win.loadURL(errorPage('Renderer failed to load', `${code} ${description}\n${url}`))
    show('error page')
  })

  load().catch(() => {
    // Reported by `did-fail-load`.
  })

  let lastCrash = -Infinity

  // A frameless window whose page has died is nothing at all to look at. The
  // library, the queue and the position are all on disk, so starting the page
  // over puts back what was there.
  win.webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    log.error(`renderer process gone — ${reason} (${exitCode})`)
    if (reason === 'clean-exit' || win.isDestroyed())
      return

    const isLoop = performance.now() - lastCrash < CRASH_LOOP_MS
    lastCrash    = performance.now()
    if (isLoop)
      void win.loadURL(errorPage('The app keeps crashing', `${reason} (${exitCode})`))
    else
      load().catch(() => {
        // Reported by `did-fail-load`.
      })
  })
}

export async function createMainWindow (): Promise<BrowserWindow> {
  const { bounds, maximized } = await loadWindowState()

  const win = new BrowserWindow({
    icon:            nativeImage.createFromDataURL(icon),
    width:           DEFAULT_WIDTH,
    height:          DEFAULT_HEIGHT,
    ...bounds,
    minWidth:        MIN_WIDTH,
    minHeight:       MIN_HEIGHT,
    frame:           false,
    transparent:     true,
    backgroundColor: TRANSPARENT_BACKGROUND,
    show:            false,
    webPreferences:  {
      preload:          path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration:  false,
      sandbox:          true,
    },
  })

  if (maximized)
    win.maximize()

  trackWindowState(win)

  // The page never goes anywhere. A file dropped on the window would otherwise
  // *navigate* to it, replacing the app with a bare media player.
  win.webContents.on('will-navigate', event =>
    event.preventDefault())
  win.webContents.setWindowOpenHandler(() =>
    ({ action: 'deny' }))

  win.on('unresponsive', () =>
    log.warn('renderer is unresponsive'))

  loadRenderer(win, revealWhenReady(win))
  return win
}

/** Bring a window that already exists to the front, however hidden it is. */
export function surfaceWindow (win: BrowserWindow): void {
  if (win.isMinimized())
    win.restore()
  win.show()
  win.focus()
  app.focus({ steal: true })
}

const windowOf = (event: IpcMainEvent | IpcMainInvokeEvent) =>
  BrowserWindow.fromWebContents(event.sender)

/** The controls a frameless window has to draw for itself. */
export function handleWindowControls (): void {
  ipcMain.on('window:minimize', event =>
    windowOf(event)?.minimize())

  ipcMain.on('window:maximize', event => {
    const win = windowOf(event)
    if (win?.isMaximized())
      win.unmaximize()
    else
      win?.maximize()
  })

  ipcMain.on('window:close', event =>
    windowOf(event)?.close())

  ipcMain.handle('app:has-gpu', async () => {
    await graphicsKnown
    return app.getGPUFeatureStatus().gpu_compositing.startsWith('enabled')
  })

  ipcMain.handle('window:is-maximized', event =>
    windowOf(event)?.isMaximized() ?? false)

  ipcMain.on('window:set-on-top', (event, onTop: boolean) =>
    windowOf(event)?.setAlwaysOnTop(onTop))

  // *Content* size, so the values round-trip with the renderer's own
  // `innerWidth`/`innerHeight`. A maximized window ignores it, hence the first
  // step.
  ipcMain.on('window:set-size', (event, width: number, height: number) => {
    const win = windowOf(event)
    if (win?.isMaximized())
      win.unmaximize()
    win?.setContentSize(Math.round(width), Math.round(height), true)
  })
}
