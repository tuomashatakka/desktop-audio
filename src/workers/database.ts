/**
 * The library database, opened the same way by every worker.
 *
 * `node:sqlite` rather than a native addon: SQLite ships inside Electron's own
 * Node, so there is nothing to compile against an ABI, nothing to unpack out of
 * the asar and nothing for a packaged build to be missing.
 *
 * Several threads hold a connection at once. WAL lets readers run beside the
 * one writer, and the busy timeout makes two writers queue instead of throwing.
 */
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createLock, withLock } from './lock'
import { push } from './rpc'
import { migrate } from './track-schema'


/** How long a write waits for another thread's transaction before giving up. */
const BUSY_TIMEOUT_MS = 10_000

/** `SQLITE_CORRUPT` and `SQLITE_NOTADB`. */
const DAMAGED: ReadonlySet<number> = new Set([ 11, 26 ])

/** What more there is to an error than its kind is in the bits above these. */
const KIND_OF_ERROR = 0xff

/** How often, and with what in between, to try to move a file that something else has open. */
const PATIENCE    = 100
const PATIENCE_MS = 50

/** Milliseconds before 1970 that no file is from, though one may well be from before then. */
const NO_TIME = -1e15

/** What the sessions of an app were that had only those: some years of a century ago, when there were no files. */
const OLDER_MARKS = [ -2e12, -1.7e12 ] as const

export type LibraryDatabase = DatabaseSync

/** What every worker that has to do with the library is started with. */
export interface LibraryWorkerData {
  readonly dbPath: string

  /** Tells this run of the app from those before it. */
  readonly session?: number

  /** Held by whichever thread is opening the library. */
  readonly opening?: SharedArrayBuffer
}

/**
 * What stands in place of when a file had last been changed, while we are changing it. If
 * it is another session's, the app went away in the middle of that.
 */
export const beingWritten = ({ session = 1 }: LibraryWorkerData): number =>
  NO_TIME - session

/** Whether it is that, of whatever session. Without the first part of it for those from before there was one. */
export const isMark = (mtimeMs: number): boolean =>
  mtimeMs < NO_TIME || mtimeMs > OLDER_MARKS[0] && mtimeMs < OLDER_MARKS[1]

/** There if the library turned out to be damaged only once it was in use. Says in which session. */
const damageMarker = (dbPath: string): string =>
  `${dbPath}-is-damaged`

const isDamage = (error: unknown): boolean =>
  error instanceof Error && 'errcode' in error && DAMAGED.has(Number(error.errcode) & KIND_OF_ERROR)

const pause = (milliseconds: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)

/** Whether a file could be moved, given time: on Windows not while anything at all has it open. */
function hasMoved (from: string, to: string): boolean {
  for (let attempt = 0; attempt < PATIENCE; attempt++)
    try {
      renameSync(from, to)
      return true
    }
    catch {
      pause(PATIENCE_MS)
    }
  return false
}

/**
 * Makes way for a new library where the old one cannot be read any more. Moved and not
 * copied: that is done at once or not at all, whatever becomes of the app meanwhile.
 */
function setAside (dbPath: string): boolean {
  const kept = `${dbPath}.damaged-${Date.now()}`
  if (!hasMoved(dbPath, kept))
    return false

  // The latest of what was in it may still be beside it. SQLite does not take that for a
  // new library's, should it have to stay.
  try {
    renameSync(`${dbPath}-wal`, `${kept}-wal`)
    rmSync(`${dbPath}-shm`, { force: true })
  }
  catch {
    // There was none.
  }
  push({ type: 'error', message: `the library was damaged and is being made anew. What there was is in ${kept}` })
  return true
}

function connect (dbPath: string): LibraryDatabase {
  const db = new DatabaseSync(dbPath, { timeout: BUSY_TIMEOUT_MS })
  try {
    db.exec('PRAGMA journal_mode = WAL')
    db.exec('PRAGMA synchronous = NORMAL')
    migrate(db)
    return db
  }
  catch (error) {
    db.close()
    throw error
  }
}

/** One thread at a time: they all start together, and only one of them may make way. */
function openLibrary ({ dbPath, session = 1, opening = createLock() }: LibraryWorkerData): LibraryDatabase {
  return withLock(opening, () => {
    const marker = damageMarker(dbPath)
    // Not in the session that has noticed: the others have it open, and go by it still.
    // Without a library there is none to replace, and that is what it takes to have done so.
    if (existsSync(marker) && readFileSync(marker, 'utf8') !== String(session) && (!existsSync(dbPath) || setAside(dbPath)))
      rmSync(marker, { force: true })

    try {
      return connect(dbPath)
    }
    catch (error) {
      if (!isDamage(error) || !setAside(dbPath))
        throw error
      return connect(dbPath)
    }
  })
}

/**
 * For whatever goes wrong with the library once it is open. Most of a damaged one looks fine
 * until that very part of it is read, and by then every thread has it open. The next start is
 * when it can be made anew.
 */
export const noticeDamage = ({ dbPath, session = 1 }: LibraryWorkerData) =>
  (error: unknown): void => {
    if (!isDamage(error) || existsSync(damageMarker(dbPath)))
      return

    writeFileSync(damageMarker(dbPath), String(session))
    push({ type: 'error', message: 'the library is damaged. Close the app and open it again to have it made anew; the old one is kept' })
  }

/**
 * Run `work` atomically. `IMMEDIATE` takes the write lock up front, so two
 * threads that both read before writing serialise instead of deadlocking.
 */
export function transaction<T> (db: Pick<LibraryDatabase, 'exec'>, work: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  }
  catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/** Opens on first use: a worker is spawned before anything needs the disk. */
export function lazyLibrary (data: LibraryWorkerData): () => LibraryDatabase {
  let db: LibraryDatabase | null = null

  return () =>
    db ??= openLibrary(data)
}
