/**
 * Which drive things are on, as far as that can be told without asking any of them: one that
 * does not answer keeps whoever asks it for anything, if only for what it is.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'


/** Linux has a list of them, which comes from no drive. */
const MOUNT_TABLE = '/proc/self/mountinfo'

/** Which word of a line in it says where one begins. */
const MOUNTED_AT = 4

/** Where macOS puts every drive but the one that it has started from. */
const VOLUME = /^\/Volumes\/[^/]+/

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

/** The folders that the system knows a drive to begin at. None, where it does not say. */
export async function mountPoints (): Promise<ReadonlySet<string>> {
  const table = process.platform === 'linux'
    ? await readFile(MOUNT_TABLE, 'utf8').catch(() =>
      '')
    : ''

  // Blanks and the like are written by their number there.
  return new Set(table.split('\n').flatMap(line =>
    line.split(' ')[MOUNTED_AT]?.replaceAll(/\\([0-7]{3})/g, (_all, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 8))) ?? []))
}

/** What stands for the drive that something is on, going by where it is. */
export function driveAt (location: string, mounted: ReadonlySet<string>): string {
  return innermost(mounted, location) ?? VOLUME.exec(location)?.[0] ?? path.parse(location).root
}
