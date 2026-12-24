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
import { DatabaseSync } from 'node:sqlite'
import { migrate } from './track-schema'


/** How long a write waits for another thread's transaction before giving up. */
const BUSY_TIMEOUT_MS = 10_000

export type LibraryDatabase = DatabaseSync

export function openLibrary (dbPath: string): LibraryDatabase {
  const db = new DatabaseSync(dbPath, { timeout: BUSY_TIMEOUT_MS })
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  migrate(db)
  return db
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
