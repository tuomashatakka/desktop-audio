import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import {
  createTableSql, dtoColumns, dtoToParams, ART_FROM_COLUMN, LIST_COLUMN_NAMES, migrate, MTIME_COLUMN,
  rootScopeClause, rowToDto, rowToListDto, SCHEMA_VERSION, TRACK_COLUMN_NAMES, updateSql, upsertSql,
} from '../../src/workers/track-schema'


const columnsOf = (db: DatabaseSync, table = 'tracks') =>
  db.prepare(`PRAGMA table_info(${table})`).all()
    .map(({ name }) =>
      name)

function library (): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  migrate(db)
  return db
}

const row = (path: string, extra: Record<string, unknown> = {}) =>
  ({
    ...dtoToParams({
      id: path, path, title: 'Title', artist: 'Artist', album: 'Album', duration: 1, format: 'MP3', size: 1, coverColor: '', ...extra,
    }, TRACK_COLUMN_NAMES),
    [MTIME_COLUMN]:    1,
    [ART_FROM_COLUMN]: 0,
  })

describe('migrate', () => {
  it('builds a fresh library', () => {
    const db = library()

    expect(columnsOf(db)).toEqual([ ...TRACK_COLUMN_NAMES, MTIME_COLUMN, ART_FROM_COLUMN ])
    expect(columnsOf(db, 'artwork')).toEqual([ 'id', 'mime', 'data' ])
    expect(columnsOf(db, 'track_analysis')).toContain('result_json')
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: SCHEMA_VERSION })
  })

  it('adds what an older library is missing and keeps every row', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE tracks (id TEXT PRIMARY KEY, path TEXT NOT NULL, title TEXT NOT NULL, artist TEXT, album TEXT, album_art TEXT)')
    db.exec('INSERT INTO tracks VALUES (\'/a.mp3\', \'/a.mp3\', \'A\', \'X\', \'Y\', \'data:\')')

    migrate(db)
    migrate(db)

    expect(columnsOf(db)).toEqual(expect.arrayContaining([ ...TRACK_COLUMN_NAMES, MTIME_COLUMN ]))
    expect(db.prepare('SELECT title, album_art, mtime_ms FROM tracks').get())
      .toEqual({ title: 'A', album_art: 'data:', mtime_ms: 0 })
  })

  it('keeps the waveforms it has, as ones whose gain is still to be measured', () => {
    const db = library()
    db.exec('ALTER TABLE track_waveform DROP COLUMN gain')
    db.exec('INSERT INTO track_waveform VALUES (\'/a.mp3\', 1, x\'00\')')
    db.exec('PRAGMA user_version = 2')

    migrate(db)
    expect(db.prepare('SELECT track_id, gain FROM track_waveform').all()).toEqual([{ track_id: '/a.mp3', gain: null }])
  })

  it('takes a track\'s waveform and analysis away with it', () => {
    const db = library()
    db.prepare(upsertSql()).run(row('/a.mp3'))
    db.exec('INSERT INTO track_waveform VALUES (\'/a.mp3\', 1, x\'00\', -3)')
    db.exec('INSERT INTO track_analysis VALUES (\'/a.mp3\', 1, 1, \'{}\', 1)')
    db.exec('DELETE FROM tracks')

    for (const table of [ 'track_waveform', 'track_analysis' ])
      expect(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 })
  })
})

describe('writing rows', () => {
  it('updates a rescanned file but remembers when it was first seen', () => {
    const db     = library()
    const upsert = db.prepare(upsertSql())
    upsert.run(row('/a.mp3', { addedAt: 100 }))
    upsert.run(row('/a.mp3', { addedAt: 999, title: 'New' }))

    expect(db.prepare('SELECT title, added_at FROM tracks').all()).toEqual([{ title: 'New', added_at: 100 }])
  })

  it('remembers how often a rescanned file was played', () => {
    const db     = library()
    const upsert = db.prepare(upsertSql())
    upsert.run(row('/a.mp3', { playCount: 7, playedAt: 100 }))
    upsert.run(row('/a.mp3', { title: 'New' }))

    expect(db.prepare('SELECT title, play_count, played_at FROM tracks').all())
      .toEqual([{ title: 'New', play_count: 7, played_at: 100 }])
  })

  // A renderer write must never touch a column it did not carry: list rows
  // arrive without the heavy ones, and a writer that assumed otherwise would
  // blank them on every edit.
  it('changes only the columns a patch carries', () => {
    const db    = library()
    db.prepare(upsertSql()).run(row('/a.mp3', { genre: 'Jazz', lyrics: 'la la' }))

    const patch   = { id: '/a.mp3', title: 'New', genre: undefined }
    const columns = dtoColumns(patch)
    db.prepare(updateSql(columns)).run(dtoToParams(patch, columns))

    expect(columns).toEqual([ 'id', 'title', 'genre' ])
    expect(db.prepare('SELECT title, genre, lyrics, mtime_ms FROM tracks').get())
      .toEqual({ title: 'New', genre: null, lyrics: 'la la', mtime_ms: 1 })
  })
})

describe('reading rows', () => {
  it('is camelCase, without nulls, and without lyrics in a list', () => {
    const stored = { id: 'a', album_artist: 'X', year: null, lyrics: 'la la' }

    expect(rowToDto(stored)).toEqual({ id: 'a', albumArtist: 'X', lyrics: 'la la' })
    expect(rowToListDto(stored)).toEqual({ id: 'a', albumArtist: 'X' })
    expect(LIST_COLUMN_NAMES).not.toContain('lyrics')
    expect(createTableSql()).toContain('lyrics')
  })
})

/* Being wrong here means deleting the wrong rows. */
describe('rootScopeClause', () => {
  const PATHS = [
    '/music/a.mp3', '/music-old/b.mp3', '/music/100%_live/c.mp3', '/music/100xylive/d.mp3', 'C:\\Music\\e.mp3',
  ]

  function under (...roots: readonly string[]) {
    const db     = library()
    const upsert = db.prepare(upsertSql())
    for (const path of PATHS)
      upsert.run(row(path))

    const { sql, params } = rootScopeClause(roots)
    return db.prepare(`SELECT path FROM tracks WHERE ${sql} ORDER BY path`).all(...params)
      .map(({ path }) =>
        path)
  }

  it('matches a folder and what is beneath it, but no sibling sharing its name', () => {
    expect(under('/music')).toEqual([ '/music/100%_live/c.mp3', '/music/100xylive/d.mp3', '/music/a.mp3' ])
    expect(under('/music/')).toHaveLength(3)
    expect(under('C:\\Music')).toEqual([ 'C:\\Music\\e.mp3' ])
  })

  it('takes wildcards in a folder\'s name literally', () => {
    expect(under('/music/100%_live')).toEqual([ '/music/100%_live/c.mp3' ])
  })

  it('covers several folders, and nothing at all when given none', () => {
    expect(under('/music-old', 'C:\\Music')).toHaveLength(2)
    expect(under()).toEqual([])
  })
})
