/**
 * Walking library folders for audio files.
 *
 * The walk reports what it could *not* read as carefully as what it found. A
 * file missing from the result only means "deleted" if the folder it lived in
 * was actually read: an unplugged drive or a denied folder looks exactly like
 * an empty one otherwise, and pruning on the strength of that would throw away
 * every tag edit the user ever made to it.
 */
import path from 'node:path'
import { readdir, realpath, stat } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { isAudioFile } from '../shared/audio-files'


export interface Walk {
  readonly files: AsyncIterable<string>

  /** Folders that could not be read. Complete once `files` is exhausted. */
  readonly unreadable: readonly string[]
}

/** What an entry turns out to be, following a symlink one step if it is one. */
type Kind = 'directory' | 'file' | 'other'

/** `.Trashes`, `.git`, and everything else a file manager would not show either. */
function isHidden (name: string): boolean {
  return name.startsWith('.')
}

async function kindOf (entry: Dirent, fullPath: string): Promise<Kind> {
  const target = entry.isSymbolicLink()
    ? await stat(fullPath).catch(() =>
      null)
    : entry

  if (target?.isDirectory())
    return 'directory'
  return target?.isFile() ? 'file' : 'other'
}

export function walkAudioFiles (roots: readonly string[], signal: AbortSignal): Walk {
  const unreadable: string[] = []

  /** Real paths already entered, so a symlink loop ends instead of recursing. */
  const entered = new Set<string>()

  async function* walk (dir: string): AsyncGenerator<string> {
    if (signal.aborted)
      return

    let entries: Dirent[]
    try {
      const real = await realpath(dir)
      if (entered.has(real))
        return
      entered.add(real)
      entries = await readdir(dir, { withFileTypes: true })
    }
    catch {
      unreadable.push(dir)
      return
    }

    for (const entry of entries) {
      if (isHidden(entry.name))
        continue

      const fullPath = path.join(dir, entry.name)
      const kind     = await kindOf(entry, fullPath)

      if (kind === 'directory')
        yield* walk(fullPath)
      else if (kind === 'file' && isAudioFile(entry.name))
        yield fullPath
    }
  }

  async function* walkAll (): AsyncGenerator<string> {
    for (const root of roots)
      yield* walk(root)
  }

  return { files: walkAll(), unreadable }
}
