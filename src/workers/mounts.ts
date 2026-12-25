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

/**
 * Takes note of where drives begin right now, and of where they do not any more.
 *
 * What came into the library later than that never was on them. A clock can be behind, and then
 * it must not be the drives that are: so it is no earlier than the latest that came, and time
 * goes in one direction only.
 */
export function rememberMounts (db: LibraryDatabase, mounts: Iterable<readonly [ folder: string, isMount: boolean ]>): void {
  const remember = db.prepare(`INSERT INTO mounts (folder, is_mount, seen_at) VALUES (@folder, @isMount, @at)
    ON CONFLICT(folder) DO UPDATE SET is_mount = excluded.is_mount, seen_at = max(coalesce(seen_at, 0), coalesce(excluded.seen_at, seen_at, 0))`)
  transaction(db, () => {
    const { latest } = db.prepare('SELECT max(added_at) AS latest FROM tracks')
      .get() as { latest: number | null }
    const now = Math.max(Date.now(), latest ?? 0)
    for (const [ folder, isMount ] of mounts)
      remember.run({ folder, isMount: isMount ? 1 : 0, at: isMount ? now : null })
  })
}

/** Tells the drives of the library apart. */
export const drivesOf = async (db: LibraryDatabase): Promise<FindDrive> =>
  createDriveFinder(await mountPoints(), knownMounts(db))
