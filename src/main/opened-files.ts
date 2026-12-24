/**
 * Files the system hands over: opened from the file manager, dropped on the icon in
 * the dock, or named on a command line.
 *
 * They can be here before there is a page to tell about them, so they wait until one
 * comes and asks. Several opened at once arrive one by one — on Windows, each through
 * an instance of its own — so the page is only told when no more have come for a while.
 */
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { app, ipcMain } from 'electron'


/** How long after one file another may still belong with it. */
const TOGETHER_MS = 250

/** Everything in some arguments that may be a file. Whether it is one is for whoever reads it to find out. */
export function pathsIn (args: readonly string[], folder: string): readonly string[] {
  return args.flatMap(arg => {
    if (arg.startsWith('-'))
      return []
    try {
      return [ arg.startsWith('file:') ? fileURLToPath(arg) : path.resolve(folder, arg) ]
    }
    catch {
      // An address on some other machine.
      return []
    }
  })
}

/** @param announce Called when there is something for the page to take. */
export function handleOpenedFiles (announce: () => void): void {
  let waiting: readonly string[] = []
  let timer: ReturnType<typeof setTimeout> | undefined

  const receive = (paths: readonly string[]) => {
    // Started from its source, the app is an argument itself.
    const files = paths.filter(file =>
      file !== app.getAppPath())
    if (files.length === 0)
      return

    waiting = [ ...waiting, ...files ]
    clearTimeout(timer)
    timer = setTimeout(announce, TOGETHER_MS)
  }

  app.on('open-file', (event, file) => {
    event.preventDefault()
    receive([ file ])
  })
  app.on('second-instance', (_event, args, folder) =>
    receive(pathsIn(args.slice(1), folder)))

  ipcMain.handle('files:take', () => {
    const taken = waiting
    waiting     = []
    return taken
  })

  receive(pathsIn(process.argv.slice(1), process.cwd()))
}
