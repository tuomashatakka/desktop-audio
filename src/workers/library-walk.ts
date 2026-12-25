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
import { createDriveFinder, driveAt, isWithin, mountPoints } from './drives'
import type { FindDrive, MountTable } from './drives'
import { isUnfinished } from './unfinished'


export interface Walk {
  readonly files: AsyncIterable<string>

  /** What could not be read. Complete once `files` is exhausted, like all of the following. */
  readonly unreadable: ReadonlySet<string>

  /**
   * Folders that a drive is missing from. What lies there instead is found like anything else,
   * but says nothing about what is on the drive.
   */
  readonly away: ReadonlyMap<string, MissingDrive>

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

export interface MissingDrive {

  /** The folder that it had begun at: that one, one that it is in, or one where a link leads. */
  readonly start: string

  /** Whether it went during the walk. Some of what was read may have been on it, then. */
  readonly isSudden: boolean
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

/** How one gets to a folder: from the one it is in, by the device of that, or from somewhere else altogether. */
type Way = number | 'link' | 'root'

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
  const away                 = new Map<string, MissingDrive>()
  const covers               = new Map<string, string | null>()
  const mounts               = new Map<string, boolean>()
  const silent               = new Map<string, string>()
  const drives               = new Map<string, string>()
  const unfinished: string[] = []

  /** Real paths already entered, so a symlink loop ends instead of recursing. */
  const entered = new Set<string>()

  /** Where links have led to, and roots really are: anywhere on a drive. */
  const entrances = new Map<string, string>()

  /** Which of the known drives are there, once somebody wanted to know. */
  const present = new Map<string, Promise<boolean>>()

  let mounted: MountTable  = new Map()
  let findDrive: FindDrive = createDriveFinder(mounted)

  const leaveOut = (location: string, { drive, top }: Place, error?: unknown) => {
    const isSilent = error instanceof NoAnswer
    if (isSilent && !silent.has(drive))
      silent.set(drive, top)
    unreadable.add(isSilent ? top : location)
  }

  const deviceOf = async (location: string, drive: string): Promise<number> =>
    (await answering(drive, () =>
      stat(location))).dev

  /** Whether a drive begins at a folder right now, which is then on another one than what is around it. */
  const isMounted = async (folder: string): Promise<boolean> => {
    const drive = await findDrive(folder)
    const real  = await answering(drive, () =>
      realpath(folder))
    return (await mountPoints()).has(real) ||
      await deviceOf(real, drive) !== await deviceOf(path.dirname(real), drive)
  }

  const isPresent = (folder: string): Promise<boolean> => {
    const answer = present.get(folder) ?? isMounted(folder).catch(() =>
      false)
    present.set(folder, answer)
    return answer
  }

  /** The topmost folder around one that is on the same drive, for a system that does not say where that begins. */
  const topmost = async (folder: string, device: number, drive: string): Promise<string> => {
    const outer = path.dirname(folder)
    return outer === folder || await deviceOf(outer, drive) !== device
      ? folder
      : await topmost(outer, device, drive)
  }

  /** The folder that the drive which something is on begins at. */
  const startOf = async (real: string): Promise<string> => {
    if (mounted.size > 0)
      return driveAt(real, mounted)

    const drive = await findDrive(real)
    return await topmost(real, await deviceOf(real, drive), drive)
  }

  /**
   * The folder at which there had been the drive that something would be on, if it is not there
   * now. One that has been there around another that is does not matter.
   */
  const goneFrom = async (folder: string, real: string): Promise<string | undefined> => {
    const now = await startOf(real).catch(() =>
      real)
    for (const [ start, isMount ] of new Map([ ...knownMounts, ...mounts ])) {
      const isAround = start !== folder && (isWithin(folder, start) || isWithin(real, start))
      const isBeyond = start !== now && isWithin(now, start)
      if (isMount && isAround && !isBeyond && !await isPresent(start))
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

  /** Finds out what a link leads to, and what that is on. */
  const follow = async (link: string, real: string): Promise<{ kind: Kind; place: Place }> => {
    const place = { drive: await findDrive(real), top: link }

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

  /** Whether a folder is on another drive than the one that it is really in. */
  const isStart = async (dir: string, { real, device }: Folder, { drive }: Place, way: Way): Promise<boolean> => {
    // What is around it may have been read when there was a drive there, which is gone by now.
    if (typeof way === 'number' && device !== way)
      return await isMounted(dir).catch(() =>
        false)

    if (typeof way !== 'number' && device !== await deviceOf(path.dirname(real), drive).catch(() =>
      undefined))
      return true

    // One folder can be mounted at another of the same drive, too. The same goes for that.
    if (mounted.has(real))
      mounted = await mountPoints()
    return mounted.has(real)
  }

  /** What is in a folder is there for as long as the drive is that it is on, wherever on that it is. */
  const noteEntrance = async (dir: string, real: string): Promise<void> => {
    entrances.set(dir, real)

    const start = await startOf(real).catch(() =>
      real)
    if (start !== path.parse(start).root && await isPresent(start))
      mounts.set(start, true)
  }

  /**
   * Finds out whether a drive begins at a folder, or had. Without the drive it is one like any
   * other, and tells itself apart by nothing but what had been there.
   */
  const placeDrive = async (dir: string, folder: Folder, place: Place, way: Way): Promise<boolean> => {
    const { real } = folder
    const isMount  = await isStart(dir, folder, place, way)
    const isNested = typeof way === 'number'
    const missing  = isNested ? undefined : await goneFrom(dir, real)

    if (missing !== undefined || !isMount && knownMounts.get(dir))
      away.set(dir, { start: missing ?? dir, isSudden: false })
    else if (isVacant(dir, folder, isMount))
      unreadable.add(dir)
    else {
      // A link is none, whatever becomes of it: the drive begins where it leads.
      if (isMount && way !== 'link' || libraryRoots.includes(dir) || knownMounts.has(dir))
        mounts.set(dir, isMount && way !== 'link')
      if (!isNested)
        await noteEntrance(dir, real)
    }
    return isMount
  }

  async function* walk (dir: string, place: Place, way: Way): AsyncGenerator<string> {
    const folder = signal.aborted ? null : await look(dir, place)
    if (!folder)
      return

    const { entries, real, device } = folder
    const isMount                   = await placeDrive(dir, folder, place, way)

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
      if (!isHidden(entry.name))
        yield* visit(entry, fullPath, path.join(real, entry.name), here, device)
    }
  }

  async function* visit (entry: Dirent, fullPath: string, real: string, around: Place, device: number): AsyncGenerator<string> {
    const isLink          = entry.isSymbolicLink()
    const { kind, place } = isLink
      ? await follow(fullPath, real)
      : { kind: kindOf(entry), place: placeOf(fullPath, real, around) }

    if (kind === 'directory')
      yield* walk(fullPath, place, isLink ? 'link' : device)
    else if (kind === 'file' && isAudioFile(entry.name)) {
      if (isLink)
        drives.set(fullPath, place.drive)
      yield fullPath
    }
  }

  /** What has gone while all of this was going on may have been read as if it had been empty. */
  const lookAgain = async (): Promise<void> => {
    present.clear()
    mounted = await mountPoints()

    for (const [ folder, isMount ] of mounts)
      if (isMount && !await isPresent(folder))
        away.set(folder, { start: folder, isSudden: true })

    for (const [ folder, real ] of entrances) {
      const start = away.has(folder) ? undefined : await goneFrom(folder, real)
      if (start !== undefined)
        away.set(folder, { start, isSudden: true })
    }
  }

  async function* walkAll (): AsyncGenerator<string> {
    mounted   = await mountPoints()
    findDrive = createDriveFinder(mounted, new Map([ ...libraryRoots.map(root =>
      [ root, false ] as const), ...knownMounts ]))

    for (const root of roots)
      yield* walk(root, { drive: await findDrive(root), top: root }, 'root')
    await lookAgain()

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
