/**
 * The one description of the library database.
 *
 * Every worker that touches `tracks` derives its statements, its column list
 * and its snake_case ↔ camelCase mapping from {@link TRACK_COLUMNS}, so adding
 * a tag field is a one-line change here.
 *
 * Three neighbours hang off a track and are deliberately *not* columns on it,
 * because a track row is what the renderer streams six thousand of:
 *
 * - `artwork` holds cover images as raw bytes, keyed by a hash of those bytes.
 *   An album is one image however many tracks carry it, so a track stores the
 *   short `art_id` and the renderer asks for the picture by URL.
 * - `track_waveform` holds what decoding a file found out, so it is done once:
 *   the finished bars, and the gain that evens it out with the rest.
 * - `track_analysis` (see `analysis-schema.ts`) holds the harmony result.
 *
 * And `folder_art` remembers the covers that lie in folders (see `folder-art.ts`), and
 * `mounts` where other drives begin, to know an empty folder from one that is not there.
 *
 * What is only for bookkeeping never crosses into a DTO: `mtime_ms`, for the scanner's
 * "unchanged since last scan" check, and `art_from`, for whose cover a track has.
 */
import { LIBRARY_FIELDS } from '../shared/library-fields'
import { createAnalysisTableSql } from './analysis-schema'


/** Column name → SQLite type, in declaration order. Excludes the bookkeeping. */
const TRACK_COLUMNS = {
  id:           'TEXT PRIMARY KEY',
  path:         'TEXT NOT NULL',
  title:        'TEXT NOT NULL',
  artist:       'TEXT NOT NULL',
  album:        'TEXT NOT NULL',
  duration:     'REAL NOT NULL DEFAULT 0',
  format:       'TEXT NOT NULL DEFAULT \'\'',
  size:         'INTEGER NOT NULL DEFAULT 0',
  cover_color:  'TEXT NOT NULL DEFAULT \'\'',
  art_id:       'TEXT',
  added_at:     'INTEGER',
  play_count:   'INTEGER',
  played_at:    'INTEGER',
  year:         'INTEGER',
  genre:        'TEXT',
  track_number: 'INTEGER',
  rating:       'INTEGER',
  album_artist: 'TEXT',
  composer:     'TEXT',
  track_total:  'INTEGER',
  disc_number:  'INTEGER',
  disc_total:   'INTEGER',
  bpm:          'REAL',
  comment:      'TEXT',
  lyrics:       'TEXT',
  publisher:    'TEXT',
  copyright:    'TEXT',
  isrc:         'TEXT',
  encoded_by:   'TEXT',
  language:     'TEXT',
  mood:         'TEXT',
  grouping:     'TEXT',
  bitrate:      'INTEGER',
  sample_rate:  'INTEGER',
  channels:     'INTEGER',
} as const

/** When the file had last been changed, as of when it was read. */
export const MTIME_COLUMN = 'mtime_ms'

/** One of {@link ART_FROM}. */
export const ART_FROM_COLUMN = 'art_from'

/** Whose cover a track has. Only what nobody chose is replaced by what lies in the folder. */
export const ART_FROM = { file: 0, folder: 1, user: 2 } as const

const BOOKKEEPING = {
  [MTIME_COLUMN]:    'INTEGER NOT NULL DEFAULT 0',
  [ART_FROM_COLUMN]: 'INTEGER NOT NULL DEFAULT 0',
} as const

export const TRACK_COLUMN_NAMES = Object.keys(TRACK_COLUMNS)

/**
 * Columns a list row leaves out.
 *
 * Lyrics are a page of text per track and are only ever read for the one that
 * is playing, so they are fetched with the full row instead of riding along
 * with every row in the library.
 */
const LAZY_COLUMNS: readonly string[] = [ 'lyrics' ]

/** Columns streamed to the renderer's track list. See {@link LAZY_COLUMNS}. */
export const LIST_COLUMN_NAMES = TRACK_COLUMN_NAMES.filter(name =>
  !LAZY_COLUMNS.includes(name))

/** Where covers lived before `artwork`: a base64 copy on every single track. */
export const LEGACY_ARTWORK_COLUMN = 'album_art'

/** Bumped whenever {@link migrate} has something new to do. */
export const SCHEMA_VERSION = 6

const CAMEL_BY_COLUMN = new Map(TRACK_COLUMN_NAMES.map(column =>
  [ column, toCamel(column) ]))

/** Columns that outlive a file being read again. */
const LIBRARY_COLUMNS = TRACK_COLUMN_NAMES.filter(column =>
  (LIBRARY_FIELDS as readonly string[]).includes(toCamel(column)))

/** A `WHERE` fragment and the parameters it binds. See {@link rootScopeClause}. */
export interface RootScope {
  readonly sql:    string
  readonly params: readonly string[]
}

interface SqliteLike {
  exec (sql: string): unknown
  prepare (sql: string): { all (): unknown[] }
}

type SqlValue = string | number | null

/** What crosses the bridge of one: `gain` is `null` if it was never measured. */
export interface WaveformRecord {
  readonly bars: Uint8Array
  readonly gain: number | null
}

/** `cover_color` → `coverColor`. */
function toCamel (column: string): string {
  return column.replace(/_([a-z])/g, (_, c: string) =>
    c.toUpperCase())
}

/**
 * `WHERE` fragment matching every row that lives under one of `roots`.
 *
 * A root matches itself or anything beneath it. The comparison is on a literal
 * prefix rather than `LIKE`, because a folder called `100%_live` is a perfectly
 * good folder and two of its characters are `LIKE` wildcards. Both separators
 * are accepted, since the paths are whatever the host platform writes.
 *
 * Empty `roots` yields `0`, not an empty string: a scope clause that vanishes
 * turns `DELETE FROM tracks WHERE …` into an unconditional delete, and this
 * function is used on exactly that statement.
 */
export function rootScopeClause (roots: readonly string[]): RootScope {
  if (roots.length === 0)
    return { sql: '0', params: []}

  return {
    sql: roots.map(() =>
      '(path = ? OR substr(path, 1, length(?) + 1) IN (? || \'/\', ? || \'\\\'))').join(' OR '),
    params: roots.map(root =>
      root.replace(/[/\\]+$/, '')).flatMap(root =>
      [ root, root, root, root ]),
  }
}

/** `CREATE TABLE` for a fresh database, bookkeeping included. */
export function createTableSql (): string {
  const columns = [
    ...TRACK_COLUMN_NAMES.map(name =>
      `  ${name} ${TRACK_COLUMNS[name as keyof typeof TRACK_COLUMNS]}`),
    ...Object.entries(BOOKKEEPING).map(([ name, type ]) =>
      `  ${name} ${type}`),
  ].join(',\n')

  return `CREATE TABLE IF NOT EXISTS tracks (\n${columns}\n);
CREATE INDEX IF NOT EXISTS idx_tracks_path ON tracks(path);
CREATE TABLE IF NOT EXISTS artwork (
  id TEXT PRIMARY KEY,
  mime TEXT NOT NULL,
  data BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS folder_art (
  file TEXT PRIMARY KEY,
  mtime_ms INTEGER NOT NULL,
  art_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS mounts (
  folder TEXT PRIMARY KEY,
  is_mount INTEGER NOT NULL,
  seen_at INTEGER
);
CREATE TABLE IF NOT EXISTS track_waveform (
  track_id TEXT PRIMARY KEY,
  source_mtime_ms INTEGER NOT NULL,
  bars BLOB NOT NULL,
  gain REAL
);
CREATE TRIGGER IF NOT EXISTS delete_track_waveform
AFTER DELETE ON tracks
BEGIN
  DELETE FROM track_waveform WHERE track_id = OLD.id;
END;`
}

/** The names a table actually has on disk. */
function existingColumns (db: SqliteLike, table: 'tracks' | 'track_waveform' | 'mounts' = 'tracks'): ReadonlySet<string> {
  return new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(row =>
    row.name))
}

/** Covers still waiting to be moved into `artwork` — see `scanner-worker.ts`. */
export function hasLegacyArtwork (db: SqliteLike): boolean {
  return existingColumns(db).has(LEGACY_ARTWORK_COLUMN)
}

/**
 * Bring an on-disk database up to the running build's schema.
 *
 * Inside one immediate transaction, because every worker opens the library for
 * itself and they start together: whoever loses the race finds the work done.
 * The version check keeps the ordinary launch down to a single `PRAGMA` read.
 */
export function migrate (db: SqliteLike): void {
  const [ row ] = db.prepare('PRAGMA user_version').all() as { user_version: number }[]
  if ((row?.user_version ?? 0) >= SCHEMA_VERSION)
    return

  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(createTableSql())
    db.exec(createAnalysisTableSql())

    const existing = existingColumns(db)
    for (const [ name, type ] of Object.entries({ ...TRACK_COLUMNS, ...BOOKKEEPING })) {
      if (existing.has(name))
        continue

      // SQLite cannot add a PRIMARY KEY, or a NOT NULL column with no default,
      // to a table that already has rows.
      db.exec(`ALTER TABLE tracks ADD COLUMN ${name} ${type.replace(/ (PRIMARY KEY|NOT NULL)/g, '')}`)
    }

    if (!existingColumns(db, 'track_waveform').has('gain'))
      db.exec('ALTER TABLE track_waveform ADD COLUMN gain REAL')

    // Whatever there is by now may have been on any of them.
    if (!existingColumns(db, 'mounts').has('seen_at'))
      db.exec(`ALTER TABLE mounts ADD COLUMN seen_at INTEGER;
        UPDATE mounts SET seen_at = max(${Date.now()}, (SELECT coalesce(max(added_at), 0) FROM tracks))`)

    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    db.exec('COMMIT')
  }
  catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

/**
 * Which columns a renderer DTO actually speaks to.
 *
 * **A key that is absent means "leave this column alone"; an explicit
 * `undefined` or `null` means "clear it".** List rows do not carry every
 * column, so a write that assumed they did would blank the rest.
 */
export function dtoColumns (dto: Readonly<Record<string, unknown>>): string[] {
  return TRACK_COLUMN_NAMES.filter(column =>
    Object.hasOwn(dto, CAMEL_BY_COLUMN.get(column)!))
}

/**
 * `INSERT … ON CONFLICT DO UPDATE` over the scanner's columns.
 *
 * What only the library knows keeps the value it already has: re-parsing a file whose
 * tags changed does not make it new, or one that was never played. A cover that somebody
 * chose stays, and a rating is only replaced by another one: few programs write them, and
 * most are given here.
 */
export function upsertSql (): string {
  const names       = [ ...TRACK_COLUMN_NAMES, ...Object.keys(BOOKKEEPING) ]
  const assignments = names
    .filter(name =>
      name !== 'id')
    .map(name => {
      if (LIBRARY_COLUMNS.includes(name))
        return `    ${name} = coalesce(tracks.${name}, excluded.${name})`
      if (name === 'art_id' || name === ART_FROM_COLUMN)
        return `    ${name} = iif(tracks.${ART_FROM_COLUMN} = ${ART_FROM.user}, tracks.${name}, excluded.${name})`
      return name === 'rating'
        ? '    rating = coalesce(excluded.rating, tracks.rating)'
        : `    ${name} = excluded.${name}`
    })
    .join(',\n')

  return `INSERT INTO tracks (${names.join(', ')})
  VALUES (${names.map(name =>
    `@${name}`).join(', ')})
  ON CONFLICT(id) DO UPDATE SET\n${assignments}`
}

/**
 * `UPDATE` for renderer-originated writes (the tag editor), over only the
 * columns the DTO carries. Deliberately leaves `mtime_ms` alone: it still
 * reflects the file on disk, so the next scan sees "unchanged", serves the row
 * from the DB, and the user's edit survives instead of being re-parsed away.
 */
export function updateSql (columns: readonly string[]): string {
  const assignments = columns
    .filter(name =>
      name !== 'id')
    .map(name =>
      `${name} = @${name}`)
    .join(', ')

  return `UPDATE tracks SET ${assignments} WHERE id = @id`
}

/** DB row → renderer DTO: camelCase keys, `null` columns dropped. */
export function rowToDto (
  row: Readonly<Record<string, unknown>>,
  columns: readonly string[] = TRACK_COLUMN_NAMES
): Record<string, unknown> {
  const dto: Record<string, unknown> = {}
  for (const column of columns) {
    const value = row[column]
    if (value !== null && value !== undefined)
      dto[CAMEL_BY_COLUMN.get(column)!] = value
  }
  return dto
}

/** As {@link rowToDto}, minus {@link LAZY_COLUMNS}. Used for every list row. */
export function rowToListDto (row: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return rowToDto(row, LIST_COLUMN_NAMES)
}

/** Renderer DTO → bound statement parameters; missing fields bind as `null`. */
export function dtoToParams (
  dto: Readonly<Record<string, unknown>>,
  columns: readonly string[]
): Record<string, SqlValue> {
  const params: Record<string, SqlValue> = {}
  for (const column of columns)
    params[column] = (dto[CAMEL_BY_COLUMN.get(column)!] ?? null) as SqlValue
  return params
}
