/**
 * Hearing of what changes in the library's folders.
 *
 * macOS and Windows tell of a folder and everything in it at once. Linux tells of one folder at
 * a time, and what Node makes of that asks every single file for its state, on this very
 * thread, and has a watch for each. That is a lot of both, and a drive that does not answer
 * would keep the thread for good. So there a folder is watched as the scan goes into it: it
 * has been heard of by then, and there are far fewer of them than of files.
 */
import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { messageOf } from '../shared/errors'
import { isWithin } from './drives'


export interface FolderWatch {

  /** The folders to hear about from now on, with all that is in them. */
  readonly follow: (roots: readonly string[]) => Promise<void>

  /** One that is about to be read, so that nothing is missed that comes afterwards. */
  readonly enter: (folder: string) => void

  /** Those that are not there any more. */
  readonly drop: (isGone: (folder: string) => boolean) => void
}

/** Asks something about a place. */
export type Ask = <T>(location: string, question: () => Promise<T>) => Promise<T>

interface Listener {

  /** Something happened to what is, or was, at `location`. */
  readonly onChange: (location: string) => void

  /** A folder that cannot be watched is still scanned at the start and on request. */
  readonly onTrouble: (folder: string, error: unknown) => void

  /** Gives up on what is on a drive that does not answer. */
  readonly ask: Ask
}

export function createFolderWatch ({ onChange, onTrouble, ask }: Listener, isPerFolder = process.platform === 'linux'): FolderWatch {
  const watchers               = new Map<string, FSWatcher>()
  let followed: readonly string[] = []

  /** The system watches so many, and no more. Asking again for each that is left helps nobody. */
  let isFull = false

  const drop = (isGone: (folder: string) => boolean) => {
    for (const [ folder, watcher ] of watchers)
      if (isGone(folder)) {
        watcher.close()
        watchers.delete(folder)
      }
  }

  const give = (folder: string, error: unknown) => {
    onTrouble(folder, error)
    drop(watched =>
      watched === folder)
  }

  const start = (folder: string) => {
    // What is there now may be another one of the same name, of which the old watch knows nothing.
    const before = watchers.get(folder)
    try {
      watchers.set(folder, watch(folder, { recursive: !isPerFolder }, (_event, name) =>
        onChange(name === null ? folder : path.join(folder, name))).on('error', error =>
        give(folder, error)))
      before?.close()
    }
    catch (error) {
      isFull = error instanceof Error && 'code' in error && error.code === 'ENOSPC'
      give(folder, error)
    }
  }

  const isFollowed = (folder: string) =>
    followed.some(root =>
      isWithin(folder, root))

  return {
    drop,
    follow: async roots => {
      followed = roots
      isFull   = false
      drop(folder =>
        isPerFolder ? !isFollowed(folder) : !roots.includes(folder))

      if (!isPerFolder)
        await Promise.all(roots.filter(root =>
          !watchers.has(root)).map(async root => {
          try {
            // The system goes and looks there on this thread, too, if not for long.
            await ask(root, async () =>
              await stat(root))
            if (!watchers.has(root) && isFollowed(root))
              start(root)
          }
          catch (error) {
            onTrouble(root, error)
          }
        }))
    },
    enter: folder => {
      if (isPerFolder && !isFull && isFollowed(folder))
        start(folder)
    },
  }
}
