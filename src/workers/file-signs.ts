/**
 * Hearing that a file is still being read or written, however long all of it takes.
 *
 * To know the length of some recordings they are read to their end, and changing a tag means
 * copying the file. Neither of those who do that says anything until it is done, but both go by
 * way of an open file. So that is where it is listened for, in this thread and no other.
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'


/** Bytes that may be written without having got to the drive. All at the end they would take minutes, without a sign. */
const AT_ONCE = 8 * 1024 ** 2

const listening = new AsyncLocalStorage<() => void>()

/** What each file has been given since it was last seen to have got there. */
const underway = new WeakMap<FileHandle, number>()

let isHeard: Promise<void> | undefined

type Method = 'read' | 'write' | 'writeFile' | 'sync'

type Call = (this: FileHandle, ...args: unknown[]) => Promise<unknown>

async function writeThrough (file: FileHandle, [ data ]: readonly unknown[]): Promise<void> {
  const written = (underway.get(file) ?? 0) + (ArrayBuffer.isView(data) ? data.byteLength : 0)
  if (written >= AT_ONCE)
    await file.datasync()
  underway.set(file, written % AT_ONCE)
}

/** There is one of these for all open files, and any of them leads to it. */
async function listenToFiles (): Promise<void> {
  const any    = await open(process.execPath)
  const shared = Object.getPrototypeOf(any) as Record<Method, Call>
  await any.close()

  const have = (method: Method, afterwards: (file: FileHandle, args: readonly unknown[]) => Promise<void> = async () => {}) => {
    const original = shared[method]
    shared[method] = async function (this: FileHandle, ...args) {
      const result = await original.apply(this, args)
      const onSign = listening.getStore()
      if (onSign) {
        await afterwards(this, args)
        onSign()
      }
      return result
    }
  }

  have('read')
  have('sync')
  have('write', writeThrough)
  have('writeFile', writeThrough)
}

/**
 * Does some work, and calls `onSign` for every portion that it reads from a file or writes to
 * one. Nobody waits for the listening to begin, which misses the first few at most.
 */
export function withSigns<T> (work: () => Promise<T>, onSign: () => void): Promise<T> {
  isHeard ??= listenToFiles().catch(() => {
    // Then everything has as long as it takes to begin with, and no longer.
  })
  return listening.run(onSign, work)
}
