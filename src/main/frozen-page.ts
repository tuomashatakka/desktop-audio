/**
 * What becomes of a window whose page does not answer any more.
 *
 * Its frame is drawn by the page, the button to close it included, and Chromium asks a page
 * before it closes its window. So one that hangs could neither be used nor got rid of, and
 * would have quitting wait for it as well, for good.
 */
import { dialog } from 'electron'
import type { BrowserWindow } from 'electron'
import { log } from './log'


/** Longer than a page takes that is only busy, or has the last of its settings to write. */
const GRACE_MS = 3000

const [ WAIT, START_OVER ] = [ 0, 1 ]

/** Closes the window whether or not its page has anything to say to that. */
function closeForCertain (win: BrowserWindow): void {
  let deadline: NodeJS.Timeout | undefined

  win.on('close', () => {
    clearTimeout(deadline)
    deadline = setTimeout(() => {
      log.warn('the page did not let go of its window')
      win.destroy()
    }, GRACE_MS)
  })
  win.once('closed', () =>
    clearTimeout(deadline))
}

/** Has a page that hangs be started over, if that is what one wants. */
function offerToStartOver (win: BrowserWindow): void {
  let question: AbortController | null = null

  const withdraw = () => {
    question?.abort()
    question = null
  }

  win.on('unresponsive', () => {
    log.warn('renderer is unresponsive')
    if (question)
      return

    const asked = question = new AbortController()
    dialog.showMessageBox(win, {
      type:      'warning',
      message:   'Desktop Audio is not responding',
      detail:    'You can wait for it, or start it over. The library, the queue and where you were in it are kept.',
      buttons:   [ 'Wait', 'Start over' ],
      defaultId: START_OVER,
      cancelId:  WAIT,
      signal:    asked.signal,
    }).then(({ response }) => {
      if (question === asked)
        question = null
      // What has crashed is loaded again, whatever it was that had it crash.
      if (response === START_OVER && !asked.signal.aborted && !win.isDestroyed())
        win.webContents.forcefullyCrashRenderer()
    })
      .catch((error: unknown) =>
        log.error(`could not ask about the page — ${String(error)}`))
  })
  win.on('responsive', withdraw)
  win.once('closed', withdraw)
}

export function handleFrozenPage (win: BrowserWindow): void {
  closeForCertain(win)
  offerToStartOver(win)
}
