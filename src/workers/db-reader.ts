/**
 * DB reader — everything that comes *out* of the library, on its own thread.
 *
 * The track list is walked with a cursor and posted in fixed-size batches, so
 * rows reach the renderer while the read is still going. Covers, waveforms and
 * full rows are single lookups made as something on screen asks for them.
 */
import { workerData } from 'node:worker_threads'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { createArtworkStore } from './artwork-store'
import type { ArtworkStore, Picture } from './artwork-store'
import { lazyLibrary, noticeDamage } from './database'
import type { LibraryWorkerData } from './database'
import { serve, Transfer } from './rpc'
import type { Emit } from './rpc'
import { LIST_COLUMN_NAMES, rowToDto, rowToListDto } from './track-schema'
import type { WaveformRecord } from './track-schema'


// Rows per `batch` event. Small enough to paint early, large enough that the
//  postMessage overhead stays negligible on a big library.
const READ_BATCH_SIZE = 200

/**
 * Tracks come out title-ordered so the first batch is already presentable, and
 * the columns are named so nothing lazy leaves SQLite on this path.
 */
const SELECT_ALL_TRACKS =
  `SELECT ${LIST_COLUMN_NAMES.join(', ')} FROM tracks ORDER BY title COLLATE NOCASE`

const started = workerData as LibraryWorkerData | null ?? { dbPath: ':memory:' }
const library = lazyLibrary(started)

let artwork: ArtworkStore | null = null

type SqliteRow = Readonly<Record<string, unknown>>

/**
 * Chunks a row cursor into DTO batches.
 *
 * A generator rather than a callback: the SQLite cursor is lazy, and yielding
 * keeps it that way — one batch is materialised at a time, whatever the size
 * of the table, and the caller drives the pace.
 */
export function* batchRows (
  rows: Iterable<SqliteRow>,
  batchSize: number = READ_BATCH_SIZE
): Generator<Record<string, unknown>[]> {
  let batch: Record<string, unknown>[] = []

  for (const row of rows) {
    batch.push(rowToListDto(row))

    if (batch.length >= batchSize) {
      yield batch
      batch = []
    }
  }

  // The tail: whatever did not fill a whole batch.
  if (batch.length > 0)
    yield batch
}

function streamTracks (emit: Emit): number {
  let totalCount = 0

  for (const tracks of batchRows(library().prepare(SELECT_ALL_TRACKS)
    .iterate())) {
    totalCount += tracks.length
    emit({ type: 'hydrate-batch', tracks })
  }

  return totalCount
}

/** The blob is moved to the main thread, not copied — some run to megabytes. */
function readArtwork (artId: string): Transfer<Picture | null> {
  artwork ??= createArtworkStore(library())

  const picture = artwork.get(artId)
  return new Transfer(picture, picture ? [ picture.data.buffer as ArrayBuffer ] : [])
}

/** Lyrics kept beside the file rather than inside it: `song.lrc` for `song.mp3`. */
async function sidecarLyrics (trackPath: string): Promise<string | undefined> {
  const { dir, name } = path.parse(trackPath)

  try {
    return (await readFile(path.join(dir, `${name}.lrc`), 'utf8')).trim() || undefined
  }
  catch {
    return undefined
  }
}

/** One whole row, {@link LAZY_COLUMNS} included. */
async function readTrack (trackId: string): Promise<Record<string, unknown> | null> {
  const row = library().prepare('SELECT * FROM tracks WHERE id = ?')
    .get(trackId)
  if (!row)
    return null

  const dto   = rowToDto(row)
  dto.lyrics ??= await sidecarLyrics(String(row.path))
  return dto
}

/** What was measured of a file, unless it has changed since. */
async function readWaveform (trackId: string): Promise<Transfer<WaveformRecord | null>> {
  const row = library().prepare(`SELECT w.bars, w.gain, w.source_mtime_ms, t.path
    FROM track_waveform w JOIN tracks t ON t.id = w.track_id
    WHERE w.track_id = ?`)
    .get(trackId) as WaveformRecord & { source_mtime_ms: number; path: string } | undefined

  if (!row || Math.round((await stat(row.path)).mtimeMs) !== row.source_mtime_ms)
    return new Transfer(null, [])

  return new Transfer({ bars: row.bars, gain: row.gain }, [ row.bars.buffer as ArrayBuffer ])
}

serve({
  load: (_: null, emit: Emit) =>
    streamTracks(emit),
  artwork:  readArtwork,
  track:    readTrack,
  waveform: readWaveform,
}, noticeDamage(started))
