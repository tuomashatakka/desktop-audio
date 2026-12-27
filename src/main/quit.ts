/**
 * Leaving without dropping anything.
 *
 * The windows close at once, so quitting *looks* immediate however much is left
 * to write; the process stays behind until that is done. Killing it on the spot
 * loses whatever was asked for last — a tag saved a moment before `mod+q`.
 *
 * Whoever wants the app back in that time is not to notice any of it.
 */
import { spawn } from 'node:child_process'
import path from 'node:path'
import { app, session } from 'electron'
import { isReading } from './file-threads'
import { log } from './log'


/** What is still being read is not of interest any more, but does take a moment to end. */
const READING_MS    = 2000
const LOOK_AGAIN_MS = 50

/** For what the page has stored to get from there to the disk. */
const FLUSH_MS = 500

interface Leaving {

  /** Resolves once nothing would be lost. Until then one can still stay. */
  readonly settled: () => Promise<void>

  /** Ends everything there is. Resolves with whether it has. */
  readonly close: () => Promise<boolean>
}

/** What to start the app with again, so that it opens some files and not those from before. */
const argumentsFor = (files: readonly string[]): string[] =>
  [ ...process.argv.slice(1).filter(arg =>
    arg.startsWith('-') || path.resolve(arg) === app.getAppPath()), ...files ]

/**
 * Leaves without waiting for what is still being read, which even `process.exit` does. From a
 * drive that has gone quiet that never comes to an end, and with it here the app could not be
 * started again: it would be taken to be running still.
 */
function leaveAnyway (wantedFor: () => readonly string[] | null): void {
  log.warn('leaving with something that does not end')
  session.defaultSession.flushStorageData()
  setTimeout(() => {
    const files = wantedFor()
    if (files) {
      app.releaseSingleInstanceLock()
      spawn(process.execPath, argumentsFor(files), { detached: true, stdio: 'ignore' }).unref()
    }
    process.kill(process.pid, 'SIGKILL')
  }, FLUSH_MS)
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
 * Has the app finish what it is at before it quits. It has to come to that sooner or later: a
 * process nobody can see must not stay forever.
 *
 * @returns For when somebody wants the app, maybe for some files. Calls `open` at once, unless
 *   there is nothing left to open anything with, and then the app starts again as soon as it has gone.
 */
export function finishBeforeQuit ({ settled, close }: Leaving): (open: () => void, files?: readonly string[]) => void {
  let state: 'running' | 'settling' | 'closing' | 'finished' = 'running'

  /** What it is to be started again for, if it is. */
  let wantedFor: readonly string[] | null = null

  /** Which time it is that somebody quits: they may have come back in between. */
  let attempt = 0

  /** Whether everything has come to an end, or `null` if nobody wants to leave any more. */
  const end = async (): Promise<boolean | null> => {
    const own = ++attempt
    await settled()
    if (state !== 'settling' || own !== attempt)
      return null

    state = 'closing'
    return await close() && await hasReadAll()
  }

  const leave = async () => {
    const hasEnded = await end().catch((error: unknown) => {
      log.error(`while quitting — ${String(error)}`)
      return true
    })
    if (hasEnded === null)
      return
    if (!hasEnded) {
      leaveAnyway(() =>
        wantedFor)
      return
    }
    state = 'finished'

    // In a turn of its own. With nothing to wait for, as right after the start, this is
    // still the one it was asked to quit in — and to be asked again in that is ignored.
    setImmediate(() => {
      if (wantedFor)
        app.relaunch({ args: argumentsFor(wantedFor) })
      app.quit()
    })
  }

  app.on('will-quit', event => {
    if (state === 'finished')
      return
    event.preventDefault()

    if (state === 'running') {
      state = 'settling'
      void leave()
    }
  })

  return (open, files = []) => {
    if (state === 'settling')
      state = 'running'

    if (state === 'running')
      open()
    else
      wantedFor = [ ...wantedFor ?? [], ...files ]
  }
}
