/**
 * Which of the drives that the library is on are there.
 *
 * A drive can go at any moment and be back at the next, and without it the folder that it was at
 * is one like any other: what lies there then says nothing about what is on the drive. So that
 * is asked before anything is read, right after a folder has been, and once more at the end. Only
 * what had been gone every time is taken to be, and of what was there at any of them nothing is
 * concluded this time.
 *
 * One drive can also be known by several names: by where it is in the library, where it really
 * is, and where a drive begins that it is in. All of those that are known are gone by.
 */
import { realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { answering } from './answering'
import { boundPoints, createDriveFinder, driveAt, isWithin, mountPoints } from './drives'
import type { FindDrive } from './drives'


/** How one gets to a folder: from the one it is in, by the device of that, or from somewhere else altogether. */
export type Way = number | 'link' | 'root'

export interface MissingDrive {

  /** The folders where the drives had begun that something would be on, by every name they are known by. */
  readonly starts: readonly string[]

  /** Whether one of them was there at some time of the walk, or it could not be told. */
  readonly isSudden: boolean
}

/** A folder that has been read, by where it really is, and the drive it was on as the system counts them. */
interface ReadFolder {
  readonly real:    string
  readonly device:  number
  readonly entries: readonly unknown[]
}

interface Entered {
  readonly isMount: boolean

  /** Whether it is a folder of the library that is empty, and has never been seen to be anything else. */
  readonly isVacant: boolean
}

/** Whether a drive begins at a folder right now. One that does not answer could be either. */
type State = 'there' | 'gone' | 'unsure'

export interface Presence {
  readonly findDrive: FindDrive

  /** Folders of the library that something is missing from. */
  readonly away: ReadonlyMap<string, MissingDrive>

  /** Folders of the library where a drive begins that is there, whatever had been around it. */
  readonly inner: ReadonlySet<string>

  /** Which folders drives begin at, and of the roots and where one had, also those where none does. */
  readonly mounts: ReadonlyMap<string, boolean>

  /** What stands for the drive that begins at a folder, as far as that is known without looking. */
  readonly startAt: (dir: string, real: string) => string | undefined

  /** Told of a folder that has just been read, and tells what that is. */
  readonly enter: (dir: string, folder: ReadFolder, way: Way) => Promise<Entered>

  /** To be asked once everything has been read. */
  readonly settle: () => Promise<void>
}

/** @param known Where drives had been seen to begin, and folders where none did. */
export async function createPresence (known: ReadonlyMap<string, boolean>, libraryRoots: readonly string[]): Promise<Presence> {
  const away      = new Map<string, MissingDrive>()
  const inner     = new Set<string>()
  const mounts    = new Map<string, boolean>()
  const mounted   = await mountPoints()
  const findDrive = createDriveFinder(mounted, new Map([ ...libraryRoots.map(root =>
    [ root, false ] as const), ...known ]))

  /** The names of the drives that each folder is on, for the end. */
  const visited = new Map<string, readonly string[]>()

  const deviceOf = async (location: string): Promise<number> =>
    (await answering(await findDrive(location), () =>
      stat(location))).dev

  const stateOf = async (folder: string): Promise<State> => {
    try {
      const real = await answering(await findDrive(folder), () =>
        realpath(folder))
      if (await deviceOf(real) !== await deviceOf(path.dirname(real)))
        return 'there'
      return (await boundPoints()).has(real) ? 'there' : 'gone'
    }
    catch (error) {
      return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? 'gone' : 'unsure'
    }
  }

  // Nobody waits for these before it matters: one of them may not answer.
  const atFirst = new Map([ ...known ].flatMap(([ start, isMount ]) =>
    isMount ? [ [ start, stateOf(start) ] as const ] : []))

  const isStart = (folder: string): boolean =>
    (mounts.get(folder) ?? known.get(folder)) === true

  /** The topmost folder around one that is on the same drive. */
  const topmost = async (folder: string, device: number): Promise<string> => {
    const outer = path.dirname(folder)
    return outer === folder || await deviceOf(outer) !== device
      ? folder
      : await topmost(outer, device)
  }

  const startOf = async ({ real, device }: ReadFolder): Promise<string> => {
    const table = await boundPoints()
    return table.size > 0
      ? driveAt(real, table)
      : await topmost(real, device).catch(() =>
        real)
  }

  /** Every known start around a folder, but for those that are only around the drive that it is on. */
  const startsAround = (dir: string, real: string, start: string): readonly string[] =>
    [ ...new Set([ ...known.keys(), ...mounts.keys() ]) ].filter(name =>
      isStart(name) &&
      (isWithin(dir, name) || isWithin(real, name)) &&
      (name === start || !isWithin(start, name)))

  /**
   * An older build took a link to another drive for the start of that. It is one that it leads to,
   * and only if there is none now is the link all there is to go by.
   */
  const isJustLink = (name: string, dir: string, way: Way, start: string): boolean =>
    way === 'link' && name === dir && start !== path.parse(start).root

  /** What drives something is on, that is to be there for as long as they are. */
  const namesOf = async (dir: string, folder: ReadFolder, way: Way): Promise<readonly string[]> => {
    if (typeof way === 'number')
      return [ ...new Set([ dir, folder.real ]) ].filter(isStart)

    const start = await startOf(folder)
    const names = startsAround(dir, folder.real, start).filter(name =>
      !isJustLink(name, dir, way, start))
    return start === path.parse(start).root ? names : [ ...new Set([ ...names, start ]) ]
  }

  /** Whether a drive that is gone had been there when all of this began, or may have been. */
  const wasThere = async (start: string): Promise<boolean> =>
    await (atFirst.get(start) ?? 'there') !== 'gone'

  const noteFolder = (dir: string, isMount: boolean, way: Way): void => {
    // A link is none, whatever becomes of it: the drive begins where it leads.
    const isOne = isMount && way !== 'link'
    if (isOne || libraryRoots.includes(dir) || known.has(dir))
      mounts.set(dir, isOne)
    if (isOne && typeof way === 'number' && known.get(dir))
      inner.add(dir)
  }

  /** Whether a drive begins at a folder that has just been read. Most are but folders, and are not asked. */
  const isMountedAt = async (dir: string, { real, device }: ReadFolder, way: Way): Promise<boolean> =>
    (typeof way !== 'number' || device !== way || mounted.has(real)) && await stateOf(dir) === 'there'

  const noteMissing = async (dir: string, starts: readonly string[], states: readonly State[], isLeftOver: boolean): Promise<void> => {
    const isSudden = isLeftOver || states.includes('unsure') || (await Promise.all(starts.map(wasThere))).includes(true)
    away.set(dir, { starts, isSudden })
  }

  const enter = async (dir: string, folder: ReadFolder, way: Way): Promise<Entered> => {
    const isMount = await isMountedAt(dir, folder, way)
    const names   = await namesOf(dir, folder, way)
    const states  = await Promise.all(names.map(stateOf))
    const missing = names.filter((_name, i) =>
      states[i] !== 'there')

    visited.set(dir, names)
    for (const [ i, name ] of names.entries())
      if (states[i] === 'there')
        mounts.set(name, true)

    // On another drive than what is around it, though none begins there: what is around it was
    // read when there still was one.
    const isLeftOver = typeof way === 'number' && folder.device !== way && !isMount
    const isAway     = missing.length > 0 || isLeftOver
    const isVacant   = !isAway && !isMount && folder.entries.length === 0 && !known.has(dir) && libraryRoots.includes(dir)
    if (isAway)
      await noteMissing(dir, missing, states, isLeftOver)
    else if (!isVacant)
      noteFolder(dir, isMount, way)
    return { isMount, isVacant }
  }

  /** What has to be so of the drives that a folder is on, for them to be as they were when it was read. */
  const isAsBefore = (names: readonly string[], states: ReadonlyMap<string, State>, gone: readonly string[]): boolean =>
    names.every(name =>
      states.get(name) === (gone.includes(name) ? 'gone' : 'there'))

  const settle = async (): Promise<void> => {
    // Those that were there begin at a folder of the library, too, whether or not one came by.
    const there  = [ ...mounts.keys() ].filter(isStart)
    const names  = new Set([ ...there, ...[ ...visited.values() ].flat() ])
    const states = new Map(await Promise.all([ ...names ].map(async name =>
      [ name, await stateOf(name) ] as const)))

    for (const [ dir, starts ] of [ ...visited, ...there.map(name =>
      [ name, [ name ]] as const) ]) {
      const gone = away.get(dir)?.starts ?? []
      if (!isAsBefore(starts, states, gone))
        away.set(dir, { isSudden: true,
          starts:   [ ...new Set([ ...gone, ...starts.filter(name =>
            states.get(name) !== 'there') ]) ]})
    }

    for (const [ name, state ] of states)
      if (state !== 'there') {
        mounts.delete(name)
        inner.delete(name)
      }
  }

  return {
    findDrive,
    away,
    inner,
    mounts,
    enter,
    settle,
    startAt: (dir, real) => {
      if (mounted.has(real))
        return real
      return known.get(dir) ? dir : undefined
    },
  }
}
