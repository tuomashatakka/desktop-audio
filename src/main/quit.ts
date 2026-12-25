/**
 * Leaving without dropping anything.
 *
 * The windows close at once, so quitting *looks* immediate however much is left
 * to write; the process stays behind until that is done. Killing it on the spot
 * loses whatever was asked for last — a tag saved a moment before `mod+q`.
 */
import { app, session } from 'electron'
import { isReading } from './file-threads'
import { log } from './log'


/** What is still being read is not of interest any more, but does take a moment to end. */
const READING_MS    = 2000
const LOOK_AGAIN_MS = 50

/** For what the page has stored to get from there to the disk. */
const FLUSH_MS = 500

/**
 * Leaves without waiting for what is still being read, which even `process.exit` does. From a
 * drive that has gone quiet that never comes to an end, and with it here the app could not be
 * started again: it would be taken to be running still.
 */
function leaveAnyway (): void {
  log.warn('leaving with something that does not end')
  session.defaultSession.flushStorageData()
  setTimeout(() =>
    process.kill(process.pid, 'SIGKILL'), FLUSH_MS)
}

/** Whether nothing is being read any more, given a moment for that. */
async function hasReadAll (): Promise<boolean> {
  for (let waited = 0; isReading() && waited < READING_MS; waited += LOOK_AGAIN_MS)
    await new Promise(resolve => {
      setTimeout(resolve, LOOK_AGAIN_MS)
    })
  return !isReading()
}

/**
 * @param finish Asked once, with every window closed; resolves when it is safe to go, with
 *   whether everything has come to an end. It has to, sooner or later: a process nobody can
 *   see must not stay forever.
 */
export function finishBeforeQuit (finish: () => Promise<boolean>): void {
  let state: 'running' | 'finishing' | 'finished' = 'running'

  const leave = async () => {
    try {
      if (!await finish() || !await hasReadAll()) {
        leaveAnyway()
        return
      }
    }
    catch (error) {
      log.error(`while quitting — ${String(error)}`)
    }
    state = 'finished'

    // In a turn of its own. With nothing to wait for, as right after the start, this is
    // still the one it was asked to quit in — and to be asked again in that is ignored.
    setImmediate(() =>
      app.quit())
  }

  app.on('will-quit', event => {
    if (state === 'finished')
      return
    event.preventDefault()

    if (state === 'running') {
      state = 'finishing'
      void leave()
    }
  })
}
