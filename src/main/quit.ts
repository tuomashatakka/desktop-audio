/**
 * Leaving without dropping anything.
 *
 * The windows close at once, so quitting *looks* immediate however much is left
 * to write; the process stays behind until that is done. Killing it on the spot
 * loses whatever was asked for last — a tag saved a moment before `mod+q`.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { app } from 'electron'
import { log } from './log'


/** Something is stuck by now, and a process nobody can see must not stay forever. */
const LONGEST_WAIT_MS = 10_000

/** @param finish Asked once, with every window closed; resolves when it is safe to go. */
export function finishBeforeQuit (finish: () => Promise<unknown>): void {
  let state: 'running' | 'finishing' | 'finished' = 'running'

  const leave = async () => {
    try {
      await Promise.race([ finish(), sleep(LONGEST_WAIT_MS) ])
    }
    catch (error) {
      log.error(`while quitting — ${String(error)}`)
    }
    state = 'finished'
    app.quit()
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
