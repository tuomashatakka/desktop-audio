/**
 * Leaving without dropping anything.
 *
 * The windows close at once, so quitting *looks* immediate however much is left
 * to write; the process stays behind until that is done. Killing it on the spot
 * loses whatever was asked for last — a tag saved a moment before `mod+q`.
 */
import { app } from 'electron'
import { log } from './log'


/**
 * @param finish Asked once, with every window closed; resolves when it is safe to
 *   go. It has to, sooner or later: a process nobody can see must not stay forever.
 */
export function finishBeforeQuit (finish: () => Promise<unknown>): void {
  let state: 'running' | 'finishing' | 'finished' = 'running'

  const leave = async () => {
    try {
      await finish()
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
