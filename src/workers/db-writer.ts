/**
 * DB writer — the only path renderer-originated edits take to disk.
 *
 * Runs on its own thread so a tag save never waits on a scan and never blocks
 * the main process. `path` and `id` are not editable from here: a track's id is
 * its path, and rewriting either would orphan every playlist that names it.
 */
import { workerData } from 'node:worker_threads'
import { stat } from 'node:fs/promises'
import { createArtworkStore } from './artwork-store'
import type { Picture } from './artwork-store'
import { lazyLibrary } from './database'
import { messageOf, serve } from './rpc'
import { writePicture, writeTags } from './tag-writer'
import { dtoColumns, dtoToParams, MTIME_COLUMN, rootScopeClause, updateSql } from './track-schema'
import type { WaveformRecord } from './track-schema'


const library = lazyLibrary((workerData as { dbPath: string }).dbPath)

/** Columns a renderer write may never touch. */
const IMMUTABLE_COLUMNS: readonly string[] = [ 'path', 'added_at' ]

interface TrackUpdate {
  readonly trackId: string

  /** Only the fields being changed; see `dtoColumns` for what absence means. */
  readonly patch: Readonly<Record<string, unknown>>

  /** Write the edit into the audio file as well. */
  readonly toFile: boolean
}

interface ArtworkUpdate {
  readonly trackId: string
  readonly picture: Picture | null
  readonly toFile:  boolean
}

interface RootRemoval {
  readonly roots: readonly string[]

  /** Folders that are staying, which can be nested inside the ones that go. */
  readonly remaining: readonly string[]
}

interface WaveformWrite extends WaveformRecord {
  readonly trackId: string
}

/**
 * Carry an edit that is already in the library over to the file.
 *
 * The file's new modification time is recorded with it, or the next scan would
 * take our own write for someone else's and read every tag back again.
 */
async function alsoInFile (trackId: string, write: () => Promise<void>): Promise<void> {
  try {
    await write()
  }
  catch (error) {
    throw new Error(`saved to the library, but the file itself could not be written: ${messageOf(error)}`)
  }

  library().prepare(`UPDATE tracks SET ${MTIME_COLUMN} = ? WHERE id = ?`)
    .run(Math.round((await stat(trackId)).mtimeMs), trackId)
}

async function updateTrack ({ trackId, patch, toFile }: TrackUpdate): Promise<void> {
  const dto     = { ...patch, id: trackId }
  const columns = dtoColumns(dto).filter(column =>
    !IMMUTABLE_COLUMNS.includes(column))

  // `id` alone means the patch named nothing storable.
  if (columns.length > 1)
    library().prepare(updateSql(columns))
      .run(dtoToParams(dto, columns))

  if (toFile)
    await alsoInFile(trackId, () =>
      writeTags(trackId, patch))
}

/** Replace or clear one track's cover; returns the id the renderer loads by. */
async function setArtwork ({ trackId, picture, toFile }: ArtworkUpdate): Promise<string | null> {
  const store = createArtworkStore(library())
  const artId = picture ? store.put(picture) : null

  library().prepare('UPDATE tracks SET art_id = ? WHERE id = ?')
    .run(artId, trackId)
  store.prune()

  if (toFile)
    await alsoInFile(trackId, () =>
      writePicture(trackId, picture))
  return artId
}

/**
 * Discard every track under `roots` — library folders the user removed.
 *
 * Phrased as "delete inside these roots" rather than "delete outside the
 * configured ones": the latter reads the *current* settings, which hydrate
 * asynchronously, so losing that race would delete the whole library.
 */
function forgetRoots ({ roots, remaining }: RootRemoval): number {
  const doomed      = rootScopeClause(roots)
  const spared      = rootScopeClause(remaining)
  const { changes } = library().prepare(`DELETE FROM tracks WHERE (${doomed.sql}) AND NOT (${spared.sql})`)
    .run(...doomed.params, ...spared.params)
  createArtworkStore(library()).prune()

  return Number(changes)
}

/**
 * Discard an explicit set of tracks. `json_each` keeps it one statement and one
 * bound parameter however long the list is — an `IN` list of six thousand ids
 * would exceed SQLite's expression depth limit.
 */
function forgetTracks (trackIds: readonly string[]): number {
  const { changes } = library().prepare('DELETE FROM tracks WHERE id IN (SELECT value FROM json_each(?))')
    .run(JSON.stringify(trackIds))
  createArtworkStore(library()).prune()

  return Number(changes)
}

/** Keep what was measured, stamped with the version of the file it describes. */
async function saveWaveform ({ trackId, bars, gain }: WaveformWrite): Promise<void> {
  const sourceMtimeMs = Math.round((await stat(trackId)).mtimeMs)

  library().prepare('INSERT OR REPLACE INTO track_waveform (track_id, source_mtime_ms, bars, gain) VALUES (?, ?, ?, ?)')
    .run(trackId, sourceMtimeMs, bars, gain)
}

serve({
  'update-track':  updateTrack,
  'set-artwork':   setArtwork,
  'forget-roots':  forgetRoots,
  'forget-tracks': forgetTracks,
  'save-waveform': saveWaveform,
})
