/**
 * Files that are written anew with something changed about them. The rest is copied as it is,
 * and only what is complete takes the place of the old one: being interrupted costs nothing.
 */
import { randomUUID } from 'node:crypto'
import { open, rename, rm } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import type { RandomAccess } from '../shared/as-wav'
import { accessTo } from './file-access'


/** What a file goes by that is not there until it is complete. */
const UNFINISHED = '.desktop-audio-tmp'

/** Bytes to copy at a time. */
const PORTION = 1024 ** 2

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

/** @param write Writes what is to be there from now on, given what there is. */
export async function rewrite (filePath: string, write: (from: RandomAccess, to: FileHandle) => Promise<void>): Promise<void> {
  const unfinished = `${filePath}.${randomUUID()}${UNFINISHED}`

  try {
    const handle = await open(filePath)
    try {
      const { mode } = await handle.stat()
      const output   = await open(unfinished, 'wx', mode)
      try {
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
