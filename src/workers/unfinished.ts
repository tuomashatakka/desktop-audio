/**
 * What a file goes by while it is being written: only what is complete takes the place of the
 * one there was. If the app goes away in between, that is what is left, beside the music.
 */
import { randomUUID } from 'node:crypto'
import path from 'node:path'


/** What ours end in. */
const OURS = '.desktop-audio-tmp'

/** `music-metadata`'s: the process, the time, and something to tell two of them apart. */
const THEIRS = /\.\d+\.[0-9a-z]+\.[0-9a-z]+\.tmp$/

/** Bytes of the name to keep, for there is a limit to how long one may be. */
const NAME_LENGTH = 160

/** The beginning of a name, cut like the other one does, and not in the middle of a letter. */
const beginningOf = (file: string): string =>
  Buffer.from(path.basename(file)).subarray(0, NAME_LENGTH)
    .toString('utf8')
    .replace(/\uFFFD+$/, '')

/** Somewhere beside a file to write what is to take its place. */
export const unfinishedFor = (file: string): string =>
  path.join(path.dirname(file), `.${beginningOf(file)}.${randomUUID()}${OURS}`)

export const isOurs = (name: string): boolean =>
  name.endsWith(OURS)

export const isUnfinished = (name: string): boolean =>
  isOurs(name) || THEIRS.test(name)

/** Whether `left` was to become `file`. An older one is not hidden, and has the whole name. */
export function wasToBe (left: string, file: string): boolean {
  const name = path.basename(left)
  return path.dirname(left) === path.dirname(file) &&
    (name.startsWith(`.${beginningOf(file)}.`) || name.startsWith(`${path.basename(file)}.`))
}
