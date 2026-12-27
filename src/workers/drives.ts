/**
 * Which drive things are on, as far as that can be told without asking any that may not answer:
 * one like that keeps whoever asks it for anything, if only for what it is.
 */
import { execFile } from 'node:child_process'
import { readFile, readlink } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'


/** Linux has a list of them, which comes from no drive. */
const MOUNT_TABLE = '/proc/self/mountinfo'

/** macOS says so when asked. */
const MOUNT_LIST      = '/sbin/mount'
const LONGEST_LIST_MS = 2000

/** Which word of a line in it says where one begins. */
const MOUNTED_AT = 4

/** What drives in this very computer are formatted with. They may fail, but not without a word. */
const NEAR: ReadonlySet<string> = new Set([
  'bcachefs', 'btrfs', 'ecryptfs', 'exfat', 'ext2', 'ext3', 'ext4', 'f2fs', 'fuseblk', 'hfsplus', 'iso9660', 'jfs',
  'msdos', 'ntfs', 'ntfs3', 'overlay', 'ramfs', 'rootfs', 'squashfs', 'tmpfs', 'udf', 'vfat', 'xfs', 'zfs',
])

/** Where macOS puts every drive but the one that it has started from. */
const VOLUME = /^\/Volumes\/[^/]+/

/** Links that lead to links, at most. More of them than this go round in circles. */
const MOST_HOPS = 40

/** The folders that drives begin at, and whether each is in this computer. */
export type MountTable = ReadonlyMap<string, boolean>

export type FindDrive = (location: string) => Promise<string>

/** Where something really is, and what stands for the drive that it is on. */
interface Place {
  readonly real:  string
  readonly drive: string

  /** Whether that is one that may not answer. Then nothing more is asked about it. */
  readonly isFar: boolean
}

export function isWithin (child: string, folder: string): boolean {
  return child === folder || child.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep)
}

/** The one of some folders that is closest around something. */
export function innermost (folders: Iterable<string>, location: string): string | undefined {
  let found: string | undefined
  for (const folder of folders)
    if (folder.length > (found?.length ?? -1) && isWithin(location, folder))
      found = folder
  return found
}

/** A line of it is `36 35 98:0 /mnt1 /mnt2 rw,noatime master:1 - ext3 /dev/root rw,errors=continue`. */
export function parseMountInfo (table: string): MountTable {
  return new Map(table.split('\n').flatMap(line => {
    const [ where = '', what = '' ] = line.split(' - ')
    // Blanks and the like are written by their number there.
    const folder = where.split(' ')[MOUNTED_AT]?.replaceAll(/\\([0-7]{3})/g, (_all, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 8)))
    return folder ? [ [ folder, NEAR.has(what.split(' ')[0] ?? '') ] as const ] : []
  }))
}

/** A line of it is `/dev/disk3s1 on /Volumes/My Music (apfs, local, journaled)`. What is not on the network says so. */
export function parseMountList (list: string): MountTable {
  return new Map(list.split('\n').flatMap(line => {
    const [ , folder, traits = '' ] = (/ on (\/.*) \(([^()]*)\)$/).exec(line) ?? []
    return folder ? [ [ folder, traits.split(', ').includes('local') ] as const ] : []
  }))
}

/** As the system has it at this very moment. Nothing, where it does not say. None of these asks the drives. */
export async function mountPoints (): Promise<MountTable> {
  try {
    if (process.platform === 'linux')
      return parseMountInfo(await readFile(MOUNT_TABLE, 'utf8'))
    if (process.platform === 'darwin')
      return parseMountList((await promisify(execFile)(MOUNT_LIST, { timeout: LONGEST_LIST_MS })).stdout)
  }
  catch {
    // Then it is as if it were a system that has none.
  }
  return new Map()
}

/**
 * The same, but only where a folder of a drive can be mounted at another one of it: the system
 * counts both as one drive then, and there is nothing else to tell by. Only Linux does that.
 */
export async function boundPoints (): Promise<MountTable> {
  return process.platform === 'linux' ? await mountPoints() : new Map()
}

/** What stands for the drive that something is on, going by where it is. There must be no links on the way. */
export function driveAt (location: string, mounted: MountTable): string {
  return innermost(mounted.keys(), location) ?? VOLUME.exec(location)?.[0] ?? path.parse(location).root
}

/**
 * Finds what stands for the drive that something is on. Links are followed one by one, and no
 * further than to where a drive begins that is not in this computer.
 *
 * @param known For a system that does not say: where drives had been seen to begin, and what
 *   other folders there are to tell apart, for any of them may be one.
 */
export function createDriveFinder (mounted: MountTable, known: ReadonlyMap<string, boolean> = new Map()): FindDrive {
  const home   = path.parse(process.execPath).root.toLowerCase()
  const places = new Map<string, Place>()

  const isFar = (folder: string): boolean =>
    mounted.size > 0
      ? mounted.get(folder) === false
      : known.get(folder) === true || VOLUME.exec(folder)?.[0] === folder

  const driveOf = (real: string): string =>
    mounted.size === 0 && innermost(known.keys(), real) || driveAt(real, mounted)

  const place = async (location: string, hops: number): Promise<Place> => {
    const outer = path.dirname(location)
    // By another letter it is another drive, on Windows, and may be on the network.
    if (outer === location)
      return { real: location, drive: location, isFar: location.toLowerCase() !== home }

    const around = await find(outer, hops)
    const real   = path.join(around.real, path.basename(location))
    if (around.isFar)
      return { ...around, real }
    if (isFar(real))
      return { real, drive: real, isFar: true }

    const target = hops < MOST_HOPS
      ? await readlink(real).catch(() =>
        null)
      : null
    return target === null
      ? { real, drive: driveOf(real), isFar: false }
      : await find(path.resolve(around.real, target), hops + 1)
  }

  /** What is asked again is known, but not what is still being found out: that could be this very thing, by a link to itself. */
  const find = async (location: string, hops: number): Promise<Place> => {
    const found = places.get(location) ?? await place(location, hops)
    if (hops === 0)
      places.set(location, found)
    return found
  }

  return async location =>
    (await find(location, 0)).drive
}
