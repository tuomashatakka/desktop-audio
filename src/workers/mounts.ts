/** Where drives begin in the library, as it was last seen. One that is away cannot say. */
import { transaction } from './database'
import type { LibraryDatabase } from './database'
import { createDriveFinder, mountPoints } from './drives'
import type { FindDrive } from './drives'


export function knownMounts (db: LibraryDatabase): ReadonlyMap<string, boolean> {
  const rows = db.prepare('SELECT folder, is_mount AS isMount FROM mounts')
    .all() as { folder: string; isMount: number }[]
  return new Map(rows.map(({ folder, isMount }) =>
    [ folder, isMount === 1 ]))
}

/** When a drive was last there, or `null` if nobody has taken note. */
export function lastSeen (db: LibraryDatabase, start: string): number | null {
  const row = db.prepare('SELECT seen_at AS at FROM mounts WHERE folder = ?')
    .get(start) as { at: number | null } | undefined
  return row?.at ?? null
}

/** Takes note of where drives begin right now, and of where they do not any more. */
export function rememberMounts (db: LibraryDatabase, mounts: Iterable<readonly [ folder: string, isMount: boolean ]>): void {
  const remember = db.prepare(`INSERT INTO mounts (folder, is_mount, seen_at) VALUES (?, ?, ?)
    ON CONFLICT(folder) DO UPDATE SET is_mount = excluded.is_mount, seen_at = coalesce(excluded.seen_at, seen_at)`)
  const now = Date.now()
  transaction(db, () => {
    for (const [ folder, isMount ] of mounts)
      remember.run(folder, isMount ? 1 : 0, isMount ? now : null)
  })
}

/** Tells the drives of the library apart. */
export const drivesOf = async (db: LibraryDatabase): Promise<FindDrive> =>
  createDriveFinder(await mountPoints(), knownMounts(db))
