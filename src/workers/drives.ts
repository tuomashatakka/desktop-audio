/**
 * Which drive things are on, as far as that can be told without asking any that may not answer:
 * one like that keeps whoever asks it for anything, if only for what it is.
 */
import { readFile, readlink } from 'node:fs/promises'
import path from 'node:path'


/** Linux has a list of them, which comes from no drive. */
const MOUNT_TABLE = '/proc/self/mountinfo'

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

/** As the system has it at this very moment. Nothing, where it does not say. */
export async function mountPoints (): Promise<MountTable> {
  const table = process.platform === 'linux'
    ? await readFile(MOUNT_TABLE, 'utf8').catch(() =>
      '')
    : ''

  return new Map(table.split('\n').flatMap(line => {
    const [ where = '', what = '' ] = line.split(' - ')
    // Blanks and the like are written by their number there.
    const folder = where.split(' ')[MOUNTED_AT]?.replaceAll(/\\([0-7]{3})/g, (_all, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 8)))
    return folder ? [[ folder, NEAR.has(what.split(' ')[0] ?? '') ]] : []
  }))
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
  const targets = new Map<string, Promise<string | null>>()
  const home    = path.parse(process.execPath).root

  const isFar = (folder: string): boolean =>
    mounted.size > 0
      ? mounted.get(folder) === false
      : known.get(folder) === true || VOLUME.exec(folder)?.[0] === folder

  const targetOf = (location: string): Promise<string | null> => {
    const target = targets.get(location) ?? readlink(location).then(link =>
      path.resolve(path.dirname(location), link), () =>
      null)
    targets.set(location, target)
    return target
  }

  const find = async (location: string, hops: number): Promise<string> => {
    // By another letter it is another drive, on Windows, and may be on the network.
    const { root } = path.parse(location)
    if (root.toLowerCase() !== home.toLowerCase())
      return root

    const segments = location.slice(root.length).split(path.sep)
    let at         = root
    for (const [ i, segment ] of segments.entries()) {
      at = path.join(at, segment)
      if (isFar(at))
        return at

      const target = hops < MOST_HOPS ? await targetOf(at) : null
      if (target !== null)
        return await find(path.join(target, ...segments.slice(i + 1)), hops + 1)
    }
    return mounted.size === 0 && innermost(known.keys(), location) || driveAt(location, mounted)
  }

  return async location =>
    await find(location, 0)
}
