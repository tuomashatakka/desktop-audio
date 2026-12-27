/**
 * Electron main process — app lifecycle, and wiring the pieces together.
 *
 * - `main/window` — the one window and its titlebar controls
 * - `main/library` — SQLite, scanning and analysis, each on its own thread
 * - `main/media-protocol` — `media://`, how audio and covers reach the page
 *
 * There is deliberately no media-key or MPRIS code. The renderer drives
 * `navigator.mediaSession`, and Chromium publishes that to every platform's own
 * controls — Now Playing, SMTC, MPRIS — and answers the hardware keys itself.
 */
import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron'
import started from 'electron-squirrel-startup'
import { provideFileThreads } from './main/file-threads'
import { openLibrary } from './main/library'
import { log } from './main/log'
import { handleMediaRequests, registerMediaScheme } from './main/media-protocol'
import { handleOpenedFiles, pathsIn } from './main/opened-files'
import { finishBeforeQuit } from './main/quit'
import { createMainWindow, handleWindowControls, surfaceWindow } from './main/window'
import { followInstaller } from './main/windows-install'
import { windowStateSaved } from './main/window-state'


/** The name the OS shows. The data folder keeps the package name it was born with. */
const DISPLAY_NAME = 'Desktop Audio'

function handleFileRequests (): void {
  ipcMain.handle('file:select', async event => {
    const owner                   = BrowserWindow.fromWebContents(event.sender)
    const options                 = { properties: [ 'openDirectory' ]} satisfies Electron.OpenDialogOptions
    const { canceled, filePaths } = await (owner
      ? dialog.showOpenDialog(owner, options)
      : dialog.showOpenDialog(options))

    return canceled ? null : filePaths[0] ?? null
  })

  ipcMain.handle('file:music-dir', () =>
    app.getPath('music'))

  ipcMain.on('file:reveal', (_event, filePath: string) =>
    shell.showItemInFolder(filePath))

  ipcMain.handle('app:version', () =>
    app.getVersion())
}

/**
 * macOS keeps the standard menus, because that is where Copy, Paste and Quit
 * come from. Elsewhere the window has no menu bar to show, and the default one
 * would only leave its accelerators behind — `Ctrl+R` reloading the page
 * mid-song, for one.
 */
function installMenu (): void {
  if (process.platform === 'darwin')
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]))
  else if (app.isPackaged)
    Menu.setApplicationMenu(null)
}

async function start (): Promise<void> {
  provideFileThreads()

  const userData = app.getPath('userData')
  app.setName(DISPLAY_NAME)
  app.setPath('userData', userData)

  const send = (channel: string, event?: unknown) => {
    for (const win of BrowserWindow.getAllWindows())
      win.webContents.send(channel, event)
  }

  registerMediaScheme()
  // macOS says which file it was started for before it says that it has started.
  handleOpenedFiles(() =>
    send('files:opened'))
  await app.whenReady()
  installMenu()

  const library = await openLibrary(send)

  const comeBack = finishBeforeQuit({
    settled: library.settled,
    close:   async () => {
      const [ hasStopped ] = await Promise.all([ library.close(), windowStateSaved() ])
      return hasStopped
    },
  })

  handleMediaRequests(library.media)
  handleFileRequests()
  handleWindowControls()

  const openWindow = () => {
    createMainWindow().catch((error: unknown) =>
      log.error(`could not open the window — ${String(error)}`))
  }

  // Relaunching surfaces the instance that already owns the profile, and
  // reopens its window if that was closed while the process lingered.
  const surface = (files?: readonly string[]) =>
    comeBack(() => {
      const [ win ] = BrowserWindow.getAllWindows()
      if (win)
        surfaceWindow(win)
      else
        openWindow()
    }, files)

  app.on('second-instance', (_event, args, folder) =>
    surface(pathsIn(args.slice(1), folder)))
  app.on('activate', () =>
    surface())
  openWindow()
}

/** Quit with the last window, macOS included: a player with no window is nothing. */
app.on('window-all-closed', () =>
  app.quit())

// Forge's own SIGINT handler exits without killing its Electron child, so a
// `Ctrl-C` used to leave a live process holding the profile's instance lock.
for (const signal of [ 'SIGINT', 'SIGTERM', 'SIGHUP' ] as const)
  process.on(signal, () =>
    app.quit())

if (started) {
  followInstaller(process.argv[1], process.execPath)
  app.quit()
}
else if (app.requestSingleInstanceLock())
  start().catch((error: unknown) => {
    dialog.showErrorBox('Desktop Audio could not start', String(error))
    app.exit(1)
  })
else {
  // `quit` only *requests* a shutdown, and a loser of the lock that lingered
  // would go on to open the profile it does not own.
  log.error('another desktop-audio instance already owns this profile')
  app.exit(0)
}
