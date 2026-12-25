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
import { constants, copyFileSync, rmSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { push } from './rpc'
import { migrate } from './track-schema'


/** How long a write waits for another thread's transaction before giving up. */
const BUSY_TIMEOUT_MS = 10_000

/** `SQLITE_CORRUPT` and `SQLITE_NOTADB`. */
const DAMAGED: ReadonlySet<unknown> = new Set([ 11, 26 ])

/** How often, and with what in between, to look whether another thread is done with that. */
const PATIENCE    = 100
const PATIENCE_MS = 50

/** What SQLite keeps beside its file. */
const COMPANIONS = [ '-wal', '-shm' ]

export type LibraryDatabase = DatabaseSync

/** What a damaged library is kept as, for whoever wants to try and save it. The same for every thread. */
const keptAs = (dbPath: string): string =>
  `${dbPath}.damaged-${Math.round(statSync(dbPath).mtimeMs)}`

const isDamage = (error: unknown): boolean =>
  error instanceof Error && 'errcode' in error && DAMAGED.has(error.errcode)

const pause = (milliseconds: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds)

/**
 * Makes way for a new library where the old one cannot be read any more.
 *
 * All the workers open it at about the same time, and only one of them may do this, or the
 * second would clear away what the first has just begun. That is whoever gets to make the copy.
 */
function setAside (dbPath: string): string | null {
  try {
    const kept = keptAs(dbPath)
    copyFileSync(dbPath, kept, constants.COPYFILE_EXCL)
    for (const suffix of [ '', ...COMPANIONS ])
      rmSync(dbPath + suffix, { force: true })
    return kept
  }
  catch {
    return null
  }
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

function openLibrary (dbPath: string): LibraryDatabase {
  for (let attempt = 0; ; attempt++)
    try {
      return connect(dbPath)
    }
    catch (error) {
      if (!isDamage(error) || attempt >= PATIENCE)
        throw error

      const kept = setAside(dbPath)
      if (kept)
        push({ type: 'error', message: `the library was damaged and is being made anew. What there was is in ${kept}` })
      else
        pause(PATIENCE_MS)
    }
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
export function lazyLibrary (dbPath: string): () => LibraryDatabase {
  let db: LibraryDatabase | null = null

  return () =>
    db ??= openLibrary(dbPath)
}
