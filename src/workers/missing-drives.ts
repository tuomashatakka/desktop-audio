/**
 * What becomes of the tracks on a drive that is not there.
 *
 * They are kept as they are, whatever goes by their names now: a drive that is away cannot say
 * what is on it. What came into its folder after it had gone never was, and is like any other.
 */
import type { LibraryDatabase } from './database'
import { innermost } from './drives'
import type { Walk } from './library-walk'
import { lastSeen } from './mounts'
import { rootScopeClause } from './track-schema'


/** What the library knew of a file before it was looked at. */
export interface KnownFile {

  /** When it had been changed: that decides whether it is stale. */
  readonly mtimeMs: number

  /** When it came into the library, unless that was before anybody took note. */
  readonly addedAt: number | null
}

/** A drive, and how much of what had been on it is not where it had been. */
export interface Replacement {
  readonly start:   string
  readonly folders: readonly string[]
  readonly missing: number
}

export interface MissingDrives {

  /** Whether a track is one of those. */
  readonly keeps: (file: string) => boolean

  /**
   * The drives of which at least something is there without them, or all of it: then that is
   * where it is from now on. Only a look at the whole library can tell, for what was on a drive
   * can be in several places of it.
   */
  readonly replaced: (seen: ReadonlySet<string>) => readonly Replacement[]
}

export function missingDrives (db: LibraryDatabase, { away }: Walk, known: ReadonlyMap<string, KnownFile>): MissingDrives {
  const times = new Map<string, number | null>()

  /** When a drive was last there. Asked once, as it does not come back while one is looking. */
  const seenAt = (start: string): number | null => {
    const at = times.has(start) ? times.get(start)! : lastSeen(db, start)
    times.set(start, at)
    return at
  }

  const wasThere = (addedAt: number | null | undefined, at: number | null): boolean =>
    at === null || (addedAt ?? 0) <= at

  /** Everything in the library that had been on a drive, whether or not it is being looked at. */
  const tracksOf = (start: string, folders: readonly string[]): readonly string[] => {
    const scope = rootScopeClause([ start, ...folders ])
    const rows  = db.prepare(`SELECT path, added_at AS addedAt FROM tracks WHERE ${scope.sql}`)
      .all(...scope.params) as unknown as { path: string; addedAt: number | null }[]
    return rows.filter(({ addedAt }) =>
      wasThere(addedAt, seenAt(start))).map(({ path }) =>
      path)
  }

  const compare = (start: string, folders: readonly string[], seen: ReadonlySet<string>): readonly Replacement[] => {
    const at     = seenAt(start)
    const before = tracksOf(start, folders).filter(file =>
      known.has(file) || !seen.has(file))
    const there = before.filter(file =>
      seen.has(file))

    // What is in none of the folders of the library just now cannot be compared.
    if (before.some(file =>
      !known.has(file)))
      return []

    // Nobody knows when what is there has come, for a drive that was last there for an older build.
    const isTelling = at === null ? there.length * 2 >= before.length : true
    return there.length > 0 && isTelling
      ? [{ start, folders, missing: before.length - there.length }]
      : []
  }

  return {
    keeps: file => {
      const folder = innermost(away.keys(), file)
      if (folder === undefined)
        return false

      const { start, isSudden } = away.get(folder)!
      return isSudden || wasThere(known.get(file)?.addedAt, seenAt(start))
    },
    replaced: seen => {
      const settled = [ ...away ].filter(([ , { isSudden }]) =>
        !isSudden)
      return [ ...Map.groupBy(settled, ([ , { start }]) =>
        start) ].flatMap(([ start, places ]) =>
        compare(start, places.map(([ folder ]) =>
          folder), seen))
    },
  }
}
