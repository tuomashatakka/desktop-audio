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
import { isAudioFile, isHidden } from '../shared/audio-files'
import { coverAmong } from '../shared/cover-files'
import { answering, NoAnswer } from './answering'


export interface Walk {
  readonly files: AsyncIterable<string>

  /** What could not be read. Complete once `files` is exhausted. */
  readonly unreadable: readonly string[]

  /** Of those, the drives that would not say anything at all. */
  readonly silent: ReadonlySet<string>

  /** The topmost folder on the drive that something is on, or that of the library it is in. */
  readonly driveOf: (location: string) => string

  /** The cover in each folder that could, known by the time its files are. */
  readonly covers: ReadonlyMap<string, string | null>

  /** Which folders another drive begins at, and of the roots and where one did, also those where none does. */
  readonly mounts: ReadonlyMap<string, boolean>
}

interface WalkOptions {
  readonly signal: AbortSignal

  /** The folders of the library, which may be more than what is walked, or above it. */
  readonly libraryRoots?: readonly string[]

  /** What {@link Walk.mounts} had been before. */
  readonly knownMounts?: ReadonlyMap<string, boolean>
}

/** What an entry turns out to be, following a symlink one step if it is one. */
type Kind = 'directory' | 'file' | 'other' | 'unreachable'

export function isWithin (child: string, folder: string): boolean {
  return child === folder || child.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep)
}

async function kindOf (entry: Dirent, fullPath: string): Promise<Kind> {
  // A link to a drive that is not there leads nowhere, which says nothing about the drive.
  const target = entry.isSymbolicLink()
    ? await answering(fullPath, () =>
      stat(fullPath)).catch(() =>
      null)
    : entry

  if (!target)
    return 'unreachable'
  if (target.isDirectory())
    return 'directory'
  return target.isFile() ? 'file' : 'other'
}

export function walkAudioFiles (roots: readonly string[], { signal, libraryRoots = roots, knownMounts = new Map() }: WalkOptions): Walk {
  const unreadable: string[] = []
  const covers               = new Map<string, string | null>()
  const mounts               = new Map<string, boolean>()
  const silent               = new Set<string>()

  const driveOf = (location: string): string =>
    [ ...knownMounts, ...mounts ].flatMap(([ folder, isMount ]) =>
      isMount && isWithin(location, folder) ? [ folder ] : [])
      .concat(roots.filter(root =>
        isWithin(location, root)))
      .reduce((innermost, folder) =>
        folder.length > innermost.length ? folder : innermost, '')

  /** Which drive a folder is on, as the system counts them. */
  const deviceOf = async (folder: string, drive = driveOf(folder)): Promise<number> =>
    (await answering(drive, () =>
      stat(folder))).dev

  /** Real paths already entered, so a symlink loop ends instead of recursing. */
  const entered = new Set<string>()

  /**
   * Whether a folder is only where a drive would be. One that is not mounted is an empty
   * folder like any other, and tells itself apart by nothing but what had been there.
   */
  const isVacant = (dir: string, { length }: readonly Dirent[], isMount: boolean): boolean =>
    length === 0 && !isMount && (knownMounts.get(dir) ?? libraryRoots.includes(dir))

  /** What is in a folder, unless it could not be read or has been looked into already. */
  const look = async (dir: string): Promise<{ entries: Dirent[]; device: number } | null> => {
    const drive = driveOf(dir)
    try {
      const real = await answering(drive, () =>
        realpath(dir))
      if (entered.has(real))
        return null

      entered.add(real)

      const entries = await answering(drive, () =>
        readdir(dir, { withFileTypes: true }))
      return { entries, device: await deviceOf(dir) }
    }
    catch (error) {
      if (error instanceof NoAnswer)
        silent.add(error.folder)
      unreadable.push(error instanceof NoAnswer ? error.folder : dir)
      return null
    }
  }

  async function* walk (dir: string, parentDevice: number | undefined): AsyncGenerator<string> {
    const found = signal.aborted ? null : await look(dir)
    if (!found)
      return

    const { entries, device } = found
    const isMount             = device !== parentDevice
    if (isVacant(dir, entries, isMount)) {
      unreadable.push(dir)
      return
    }
    if (isMount || libraryRoots.includes(dir) || knownMounts.has(dir))
      mounts.set(dir, isMount)

    covers.set(dir, coverAmong(entries.filter(entry =>
      !entry.isDirectory()).map(({ name }) =>
      name)))

    for (const entry of entries) {
      if (isHidden(entry.name))
        continue

      const fullPath = path.join(dir, entry.name)
      const kind     = await kindOf(entry, fullPath)

      if (kind === 'directory')
        yield* walk(fullPath, device)
      else if (kind === 'file' && isAudioFile(entry.name))
        yield fullPath
      else if (kind === 'unreachable')
        unreadable.push(fullPath)
    }
  }

  async function* walkAll (): AsyncGenerator<string> {
    for (const root of roots)
      yield* walk(root, await deviceOf(path.dirname(root), root).catch(() =>
        undefined))

    // A drive that goes may take the folder it was at along, and then nothing is left there
    // that could not be read.
    for (const [ folder, isMount ] of knownMounts)
      if (isMount && !covers.has(folder) && roots.some(root =>
        isWithin(folder, root)))
        unreadable.push(folder)
  }

  return { files: walkAll(), unreadable, silent, driveOf, covers, mounts }
}
