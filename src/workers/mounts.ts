/** Where drives begin in the library, as it was last seen. One that is away cannot say. */
import { transaction } from './database'
import type { LibraryDatabase } from './database'
import { driveAt, innermost, mountPoints } from './drives'


export function knownMounts (db: LibraryDatabase): ReadonlyMap<string, boolean> {
  const rows = db.prepare('SELECT folder, is_mount AS isMount FROM mounts')
    .all() as { folder: string; isMount: number }[]
  return new Map(rows.map(({ folder, isMount }) =>
    [ folder, isMount === 1 ]))
}

export function rememberMounts (db: LibraryDatabase, mounts: ReadonlyMap<string, boolean>): void {
  const remember = db.prepare('INSERT OR REPLACE INTO mounts (folder, is_mount) VALUES (?, ?)')
  transaction(db, () => {
    for (const [ folder, isMount ] of mounts)
      remember.run(folder, isMount ? 1 : 0)
  })
}

/** Tells the drives of the library apart. The folders that it is made of are among those that are known. */
export async function drivesOf (db: LibraryDatabase): Promise<(location: string) => string> {
  const known   = [ ...knownMounts(db).keys() ]
  const mounted = await mountPoints()
  return location =>
    innermost(known, location) ?? driveAt(location, mounted)
}
