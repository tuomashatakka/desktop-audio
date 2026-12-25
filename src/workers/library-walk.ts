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
import { readdir, readlink, realpath, stat } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import { isAudioFile, isHidden } from '../shared/audio-files'
import { coverAmong } from '../shared/cover-files'
import { answering, NoAnswer } from './answering'
import { driveAt, isWithin, mountPoints } from './drives'
import { isUnfinished } from './unfinished'


export interface Walk {
  readonly files: AsyncIterable<string>

  /** What could not be read. Complete once `files` is exhausted, like all of the following. */
  readonly unreadable: ReadonlySet<string>

  /**
   * Folders with a drive missing, by where that had begun: there, or where a link leads. What
   * lies there instead is found like anything else, but says nothing about what is on the drive.
   */
  readonly away: ReadonlyMap<string, string>

  /** Where the drives are met with that would not say anything at all, by what they are asked by. */
  readonly silent: ReadonlyMap<string, string>

  /** What a drive is asked by, for something that has been found on it. */
  readonly driveOf: (location: string) => string

  /** The cover in each folder that could, known by the time its files are. */
  readonly covers: ReadonlyMap<string, string | null>

  /** Which folders another drive begins at, and of the roots and where one did, also those where none does. */
  readonly mounts: ReadonlyMap<string, boolean>

  /** What was being written when the app went away, some time. */
  readonly unfinished: readonly string[]
}

interface WalkOptions {
  readonly signal: AbortSignal

  /** The folders of the library, which may be more than what is walked, or above it. */
  readonly libraryRoots?: readonly string[]

  /** What {@link Walk.mounts} had been before. */
  readonly knownMounts?: ReadonlyMap<string, boolean>

  /** Told of each folder right before it is read. */
  readonly onEnter?: (folder: string) => void
}

/** What an entry turns out to be, following a symlink one step if it is one. */
type Kind = 'directory' | 'file' | 'other' | 'unreachable'

/** A drive, and the topmost folder that it was met with at: that is what somebody would know it by. */
interface Place {
  readonly drive: string
  readonly top:   string
}

interface Folder {
  readonly entries: readonly Dirent[]
  readonly real:    string

  /** Which drive it is on, as the system counts them. */
  readonly device: number
}

const kindOf = (entry: Pick<Dirent, 'isDirectory' | 'isFile'>): Kind => {
  if (entry.isDirectory())
    return 'directory'
  return entry.isFile() ? 'file' : 'other'
}

export function walkAudioFiles (
  roots: readonly string[],
  { signal, libraryRoots = roots, knownMounts = new Map(), onEnter = () => {} }: WalkOptions
): Walk {
  const unreadable           = new Set<string>()
  const away                 = new Map<string, string>()
  const covers               = new Map<string, string | null>()
  const mounts               = new Map<string, boolean>()
  const silent               = new Map<string, string>()
  const drives               = new Map<string, string>()
  const unfinished: string[] = []

  /** Real paths already entered, so a symlink loop ends instead of recursing. */
  const entered = new Set<string>()

  /** Which of the known drives are there, once somebody wanted to know. */
  const present = new Map<string, Promise<boolean>>()

  let mounted: ReadonlySet<string> = new Set()

  const leaveOut = (location: string, { drive, top }: Place, error?: unknown) => {
    const isSilent = error instanceof NoAnswer
    if (isSilent && !silent.has(drive))
      silent.set(drive, top)
    unreadable.add(isSilent ? top : location)
  }

  const deviceOf = async (location: string, drive: string): Promise<number> =>
    (await answering(drive, () =>
      stat(location))).dev

  /** Whether a drive begins at a folder, which is then on another one than what is around it. */
  const isMounted = async (folder: string): Promise<boolean> => {
    const real = await answering(folder, () =>
      realpath(folder))
    return mounted.has(real) ||
      await deviceOf(real, folder) !== await deviceOf(path.dirname(real), folder)
  }

  /** The folder in which there had been the drive that something would be on, if it is not there now. */
  const goneFrom = async (folder: string, real: string): Promise<string | undefined> => {
    for (const [ start, isMount ] of knownMounts) {
      if (!isMount || start === folder || !isWithin(folder, start) && !isWithin(real, start))
        continue

      const isPresent = present.get(start) ?? isMounted(start).catch(() =>
        false)
      present.set(start, isPresent)
      if (!await isPresent)
        return start
    }
    return undefined
  }

  /** What is in a folder, unless it could not be read or has been looked into already. */
  const look = async (dir: string, place: Place): Promise<Folder | null> => {
    try {
      const real = await answering(place.drive, () =>
        realpath(dir))
      if (entered.has(real))
        return null

      entered.add(real)
      onEnter(dir)

      const entries = await answering(place.drive, () =>
        readdir(dir, { withFileTypes: true }))
      return { entries, real, device: await deviceOf(dir, place.drive) }
    }
    catch (error) {
      leaveOut(dir, place, error)
      return null
    }
  }

  /** Whether a folder of the library is empty that has never been seen to be anything else. */
  const isVacant = (dir: string, { entries }: Folder, isMount: boolean): boolean =>
    entries.length === 0 && !isMount && !knownMounts.has(dir) && libraryRoots.includes(dir)

  /** Where a link leads is read from the drive that it is on, and not from the one it leads to. */
  const follow = async (link: string, real: string, { drive }: Place): Promise<{ kind: Kind; place: Place }> => {
    const target = await answering(drive, () =>
      readlink(link)).catch(() =>
      '')
    const place = { drive: driveAt(path.resolve(real, target), mounted), top: link }

    try {
      return { place,
        kind: kindOf(await answering(place.drive, () =>
          stat(link))) }
    }
    catch (error) {
      // To a drive that is not there it leads nowhere, which says nothing about the drive.
      leaveOut(link, place, error)
      return { place, kind: 'unreachable' }
    }
  }

  /** What something in a folder is on, going by what is known without asking. */
  const placeOf = (location: string, real: string, around: Place): Place => {
    if (mounted.has(real))
      return { drive: real, top: location }
    return knownMounts.get(location) ? { drive: location, top: location } : around
  }

  /**
   * Finds out whether a drive begins at a folder, or had. Without the drive it is one like any
   * other, and tells itself apart by nothing but what had been there.
   *
   * @param around The device of the folder it is in, unless one got here by another way: for what
   *   a link leads to it is what is around that which counts.
   */
  const placeDrive = async (dir: string, folder: Folder, { drive }: Place, around?: number): Promise<boolean> => {
    const { real, device } = folder
    const outer            = around ?? await deviceOf(path.dirname(real), drive).catch(() =>
      undefined)
    const isMount = device !== outer || mounted.has(real)
    const gone    = around === undefined ? await goneFrom(dir, real) : undefined

    if (gone !== undefined || !isMount && knownMounts.get(dir))
      away.set(dir, gone ?? dir)
    else if (isVacant(dir, folder, isMount))
      unreadable.add(dir)
    else {
      if (isMount || libraryRoots.includes(dir) || knownMounts.has(dir))
        mounts.set(dir, isMount)

      const start = driveAt(real, mounted)
      if (around === undefined && mounted.has(start))
        mounts.set(start, true)
    }
    return isMount
  }

  async function* walk (dir: string, place: Place, around?: number): AsyncGenerator<string> {
    const folder = signal.aborted ? null : await look(dir, place)
    if (!folder)
      return

    const { entries, real, device } = folder
    const isMount                   = await placeDrive(dir, folder, place, around)

    // Only once it had been asked could it be told, where the system does not say.
    const here = isMount && place.top !== dir ? { drive: dir, top: dir } : place
    drives.set(dir, here.drive)
    covers.set(dir, coverAmong(entries.filter(entry =>
      !entry.isDirectory()).map(({ name }) =>
      name)))

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name)
      if (isUnfinished(entry.name))
        unfinished.push(fullPath)
      if (isHidden(entry.name))
        continue

      const { kind, place: there } = entry.isSymbolicLink()
        ? await follow(fullPath, real, here)
        : { kind: kindOf(entry), place: placeOf(fullPath, path.join(real, entry.name), here) }

      if (kind === 'directory')
        yield* walk(fullPath, there, entry.isSymbolicLink() ? undefined : device)
      else if (kind === 'file' && isAudioFile(entry.name)) {
        if (there !== here)
          drives.set(fullPath, there.drive)
        yield fullPath
      }
    }
  }

  async function* walkAll (): AsyncGenerator<string> {
    mounted = await mountPoints()

    for (const root of roots)
      yield* walk(root, { drive: root, top: root })

    // A drive that goes may take the folder it was at along, and then nothing is left there
    // that could not be read.
    for (const [ folder, isMount ] of knownMounts)
      if (isMount && !covers.has(folder) && roots.some(root =>
        isWithin(folder, root)))
        unreadable.add(folder)
  }

  return {
    files:   walkAll(),
    driveOf: location =>
      drives.get(location) ?? drives.get(path.dirname(location)) ?? driveAt(location, mounted),
    unreadable,
    away,
    silent,
    covers,
    mounts,
    unfinished,
  }
}
