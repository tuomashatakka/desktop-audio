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

/** Bytes to read at a time. A picture is asked for as a whole, which is minutes over some lines. */
const READ_AT_ONCE = 256 * 1024

const listening = new AsyncLocalStorage<() => void>()

/** What each file has been given since it was last seen to have got there. */
const underway = new WeakMap<FileHandle, number>()

let isHeard: Promise<void> | undefined

type Method = 'read' | 'write' | 'writeFile' | 'sync'

type Call = (this: FileHandle, ...args: unknown[]) => Promise<unknown>

/** The one way of asking for a part of a file that anybody here has. */
type ReadArgs = readonly [ buffer: Uint8Array, offset: number, length: number, position: number ]

const isPart = (args: readonly unknown[]): args is ReadArgs =>
  ArrayBuffer.isView(args[0]) && args.slice(1, 4).every(arg =>
    typeof arg === 'number')

async function readInPortions (file: FileHandle, read: Call, [ buffer, offset, length, position ]: ReadArgs, onSign: () => void): Promise<unknown> {
  let bytesRead = 0
  while (bytesRead < length) {
    const portion = await read.call(
      file, buffer, offset + bytesRead, Math.min(READ_AT_ONCE, length - bytesRead), position + bytesRead
    ) as { bytesRead: number }
    if (portion.bytesRead === 0)
      break
    bytesRead += portion.bytesRead
    onSign()
  }
  return { bytesRead, buffer }
}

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
      const onSign = listening.getStore()
      if (onSign && method === 'read' && isPart(args))
        return await readInPortions(this, original, args, onSign)

      const result = await original.apply(this, args)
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
