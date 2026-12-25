/**
 * Files that are written anew with something changed about them. The rest is copied as it is,
 * and only what is complete takes the place of the old one: being interrupted costs nothing.
 */
import { open, rename, rm, stat } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import type { Stats } from 'node:fs'
import type { RandomAccess } from '../shared/as-wav'
import { accessTo } from './file-access'
import { unfinishedFor } from './unfinished'


/** Bytes to copy at a time. */
const PORTION = 1024 ** 2

/** What a mode says of what may be done, and what of that is for anybody but whose file it is. */
const PERMISSIONS = 0o7777
const FOR_OTHERS  = 0o2077

const noop = () => {}

/** Copies what is from one offset up to another. */
export async function copyRange (from: RandomAccess, [ start, end ]: readonly [ number, number ], to: FileHandle): Promise<void> {
  for (let at = start; at < end;) {
    const portion = await from.read(at, Math.min(PORTION, end - at))
    if (portion.length === 0)
      throw new Error('the file ends too early')

    await to.writeFile(portion)
    at += portion.length
  }
}

/** Whether a file begins with this, whatever it is called. `length` is how much of it that takes. */
export async function beginsWith (filePath: string, start: RegExp, length: number): Promise<boolean> {
  const handle = await open(filePath)
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, 0)
    return bytesRead === length && start.test(buffer.toString('latin1'))
  }
  finally {
    await handle.close()
  }
}

/**
 * Has a new file be somebody's, and for the same people, as the one that it is to replace. If that
 * cannot be, somebody else could not use it any longer, so it is not replaced then.
 */
async function keepAccess (output: FileHandle, { uid, gid, mode }: Stats): Promise<void> {
  const own = await output.stat()
  try {
    if (own.uid !== uid)
      await output.chown(uid, gid)
    else if (own.gid !== gid)
      await output.chown(-1, gid)
  }
  catch (error) {
    // The group alone does not matter where it may not do anything that nobody else may.
    if (own.uid !== uid || (mode & FOR_OTHERS) !== 0)
      throw new Error('it is somebody else\'s, who could not use it any more', { cause: error })
  }
  if ((own.mode & PERMISSIONS) !== (mode & PERMISSIONS))
    await output.chmod(mode & PERMISSIONS).catch(noop)
}

/** @param write Writes what is to be there from now on, given what there is. */
export async function rewrite (filePath: string, write: (from: RandomAccess, to: FileHandle) => Promise<void>): Promise<void> {
  const unfinished = unfinishedFor(filePath)

  try {
    // For writing as well, although nothing is: whoever may not do that may not replace it.
    const handle = await open(filePath, 'r+')
    try {
      const before = await handle.stat()
      const output = await open(unfinished, 'wx', before.mode)
      try {
        await keepAccess(output, before)
        await write(await accessTo(handle), output)
        await output.sync()
      }
      finally {
        await output.close()
      }
    }
    finally {
      await handle.close()
    }

    await rename(unfinished, filePath)
  }
  catch (error) {
    await rm(unfinished, { force: true })
    throw error
  }
}

/**
 * Makes a file one of its own that has other names as well, which stay what they are. Hard links
 * that is, by which others may share it, or keep it as it was some time ago.
 */
export async function separate (filePath: string): Promise<void> {
  const { nlink, atimeMs, mtimeMs } = await stat(filePath)
  if (nlink > 1)
    await rewrite(filePath, async (from, to) => {
      await copyRange(from, [ 0, from.size ], to)
      // Some drives do not let one, which is no reason not to write it.
      await to.utimes(atimeMs / 1000, mtimeMs / 1000).catch(noop)
    })
}
