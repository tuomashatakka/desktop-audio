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
import { isWithin } from './drives'
import { createPresence } from './presence'
import type { MissingDrive, Way } from './presence'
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

  /** Folders with a drive that is there, whatever is missing from around it. */
  readonly inner: ReadonlySet<string>

  /** Which folders drives begin at right now, and of the roots and where one had, also those where none does. */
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

export async function walkAudioFiles (
  roots: readonly string[],
  { signal, libraryRoots = roots, knownMounts = new Map(), onEnter = () => {} }: WalkOptions
): Promise<Walk> {
  const presence             = await createPresence(knownMounts, libraryRoots)
  const unreadable           = new Set<string>()
  const covers               = new Map<string, string | null>()
  const silent               = new Map<string, string>()
  const drives               = new Map<string, string>()
  const unfinished: string[] = []

  /** Real paths already entered, so a symlink loop ends instead of recursing. */
  const entered = new Set<string>()

  const leaveOut = (location: string, { drive, top }: Place, error?: unknown) => {
    const isSilent = error instanceof NoAnswer
    if (isSilent && !silent.has(drive))
      silent.set(drive, top)
    unreadable.add(isSilent ? top : location)
  }

  const deviceOf = async (location: string, drive: string): Promise<number> =>
    (await answering(drive, () =>
      stat(location))).dev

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

  /** Finds out what a link leads to, and what that is on. */
  const follow = async (link: string, real: string): Promise<{ kind: Kind; place: Place }> => {
    const place = { drive: await presence.findDrive(real), top: link }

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
    const drive = presence.startAt(location, real)
    return drive === undefined ? around : { drive, top: location }
  }

  async function* walk (dir: string, place: Place, way: Way): AsyncGenerator<string> {
    const folder = signal.aborted ? null : await look(dir, place)
    if (!folder)
      return

    const { entries, real, device } = folder
    const { isMount, isVacant }     = await presence.enter(dir, folder, way)
    if (isVacant)
      unreadable.add(dir)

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

  async function* walkAll (): AsyncGenerator<string> {
    for (const root of roots)
      yield* walk(root, { drive: await presence.findDrive(root), top: root }, 'root')
    await presence.settle()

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
      drives.get(location) ?? drives.get(path.dirname(location)) ?? path.parse(location).root,
    away:   presence.away,
    inner:  presence.inner,
    mounts: presence.mounts,
    unreadable,
    silent,
    covers,
    unfinished,
  }
}
