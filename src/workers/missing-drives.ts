/**
 * What becomes of the tracks on drives that are not there.
 *
 * They are kept as they are, whatever goes by their names now: a drive that is away cannot say
 * what is on it. What came into its folder after it had gone never was, and is like any other.
 */
import type { LibraryDatabase } from './database'
import { isWithin } from './drives'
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

/** Drives that are gone, and how much of what had been on them is not where it had been. */
export interface Replacement {

  /** Every folder that they are known by, for letting go of them. */
  readonly folders: readonly string[]

  /** The one of those that says the most. */
  readonly folder:  string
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

/** Drives, and where in the library they are missing from. What has either in common is one matter. */
interface Matter {
  readonly starts: ReadonlySet<string>
  readonly places: ReadonlySet<string>
}

const haveCommon = (one: ReadonlySet<string>, other: ReadonlySet<string>): boolean =>
  !one.isDisjointFrom(other)

function mattersOf ({ away }: Walk): readonly Matter[] {
  let matters: readonly Matter[] = []
  for (const [ place, { starts }] of away) {
    const own    = { starts: new Set(starts), places: new Set([ place ]) }
    const common = matters.filter(matter =>
      haveCommon(matter.starts, own.starts))
    matters = [
      ...matters.filter(matter =>
        !common.includes(matter)),
      common.reduce<Matter>((all, matter) =>
        ({ starts: all.starts.union(matter.starts), places: all.places.union(matter.places) }), own),
    ]
  }
  return matters
}

export function missingDrives (db: LibraryDatabase, walk: Walk, known: ReadonlyMap<string, KnownFile>): MissingDrives {
  const { away, inner } = walk
  const times           = new Map<string, number>()

  /** When a drive was last there. Asked once, as only what is there is taken note of. */
  const seenAt = (start: string): number => {
    const at = times.get(start) ?? lastSeen(db, start) ?? Number.POSITIVE_INFINITY
    times.set(start, at)
    return at
  }

  const wasOn = (starts: Iterable<string>, addedAt: number | null | undefined): boolean => {
    for (const start of starts)
      if ((addedAt ?? 0) <= seenAt(start))
        return true
    return false
  }

  /** Whether it is on a drive that is there, whatever is missing from around that. */
  const isBehind = (file: string, place: string): boolean => {
    for (const folder of inner)
      if (folder !== place && isWithin(folder, place) && isWithin(file, folder))
        return true
    return false
  }

  const isIn = (file: string, places: Iterable<string>): boolean => {
    for (const place of places)
      if (isWithin(file, place) && !isBehind(file, place))
        return true
    return false
  }

  /** Everything in the library that had been on some drives, whether or not it is being looked at. */
  const tracksOf = ({ starts, places }: Matter): readonly string[] => {
    const scope = rootScopeClause([ ...starts.union(places) ])
    const rows  = db.prepare(`SELECT path, added_at AS addedAt FROM tracks WHERE ${scope.sql}`)
      .all(...scope.params) as unknown as { path: string; addedAt: number | null }[]
    return rows.filter(({ path, addedAt }) =>
      wasOn(starts, addedAt) && isIn(path, starts.union(places))).map(({ path }) =>
      path)
  }

  const compare = (matter: Matter, seen: ReadonlySet<string>): readonly Replacement[] => {
    // Of what has just gone, or cannot be told, nothing can be said.
    if ([ ...away ].some(([ place, { starts, isSudden }]) =>
      isSudden && (matter.places.has(place) || starts.some(start =>
        matter.starts.has(start)))))
      return []

    const before = tracksOf(matter)
    const there  = before.filter(file =>
      seen.has(file))

    // What is in none of the folders of the library just now cannot be compared.
    if (there.length === 0 || before.some(file =>
      !known.has(file)))
      return []

    const folders = [ ...matter.starts.union(matter.places) ]
    return [{ folders, folder: folders[0]!, missing: before.length - there.length }]
  }

  return {
    keeps: file => {
      for (const [ place, { starts, isSudden }] of away)
        if (isIn(file, [ place ]) && (isSudden || wasOn(starts, known.get(file)?.addedAt)))
          return true
      return false
    },
    replaced: seen =>
      mattersOf(walk).flatMap(matter =>
        compare(matter, seen)),
  }
}
