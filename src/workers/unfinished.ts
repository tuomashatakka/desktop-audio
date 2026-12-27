/**
 * What a file goes by while it is being written: only what is complete takes the place of the
 * one there was. If the app goes away in between, that is what is left, beside the music.
 */
import { randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'


/** What ours end in. */
const OURS = '.desktop-audio-tmp'

/** `music-metadata`'s: the process, the time, and something to tell two of them apart. */
const THEIRS = /\.\d+\.[0-9a-z]+\.[0-9a-z]+\.tmp$/

/** Longer than anybody takes who is still writing a file. */
const LONG_AGO_MS = 60 * 60 * 1000

/** Bytes to compare at a time. */
const PORTION = 256 * 1024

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

/** Whether one file begins with all that is in another. */
async function beginsWithAll (whole: FileHandle, part: FileHandle, size: number): Promise<boolean> {
  for (let at = 0; at < size; at += PORTION) {
    const length         = Math.min(PORTION, size - at)
    const [ one, other ] = await Promise.all([ whole, part ].map(async file =>
      await file.read(new Uint8Array(length), 0, length, at)))
    if (one!.bytesRead !== length || Buffer.compare(one!.buffer, other!.buffer) !== 0)
      return false
  }
  return true
}

/** What to do with what was to become a file, which is beside it. */
async function fateOf (left: string, file: string, isKnown: boolean): Promise<'remove' | 'restore' | 'keep'> {
  if (isOurs(left))
    return isKnown ? 'remove' : 'keep'

  const [ copy, original ] = await Promise.all([ left, file ].map(async name =>
    await open(name)))
  try {
    const [{ size: copied }, { size, mtimeMs }] = await Promise.all([ copy!.stat(), original!.stat() ])
    // It may only have been begun a moment ago, by whoever is putting something better there.
    if (!isKnown)
      return size === 0 && copied > 0 && Date.now() - mtimeMs > LONG_AGO_MS ? 'restore' : 'keep'
    if (copied < size)
      return 'remove'
    return await beginsWithAll(copy!, original!, size) ? 'restore' : 'keep'
  }
  finally {
    await Promise.all([ copy!.close(), original!.close() ])
  }
}

/**
 * Sees to what is left of a file that was being written.
 *
 * Ours only ever takes the place of a file, which is as it was then. `music-metadata`'s may also
 * have been copied into it, when it had several names: older versions of this app let it. Then
 * the file is but the beginning of the copy, or nothing at all, and there is no other. But where
 * the copy is the shorter one it was not complete itself, and nobody had begun to.
 *
 * @param isKnown Whether it was this app. Somebody else may be writing it at this very moment.
 */
export async function tidyUp (left: string, file: string, isKnown: boolean): Promise<void> {
  const fate = await fateOf(left, file, isKnown)
  if (fate === 'remove')
    await rm(left, { force: true })
  else if (fate === 'restore')
    await rename(left, file)
}
