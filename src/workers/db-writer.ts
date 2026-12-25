/**
 * DB writer — the only path renderer-originated edits take to disk.
 *
 * Runs on its own thread so a tag save never waits on a scan and never blocks
 * the main process. `path` and `id` are not editable from here: a track's id is
 * its path, and rewriting either would orphan every playlist that names it.
 */
import { workerData } from 'node:worker_threads'
import { stat } from 'node:fs/promises'
import type { ArtworkOutcome } from '../app/services/types'
import { messageOf } from '../shared/errors'
import { createArtworkStore } from './artwork-store'
import type { Picture } from './artwork-store'
import { beingWritten, lazyLibrary, noticeDamage, transaction } from './database'
import type { LibraryWorkerData } from './database'
import { serve } from './rpc'
import type { Emit } from './rpc'
import { writePicture, writeTags } from './tag-writer'
import {
  ART_FROM, ART_FROM_COLUMN, dtoColumns, dtoToParams, MTIME_COLUMN, rootScopeClause, updateSql,
} from './track-schema'
import type { WaveformRecord } from './track-schema'


const started = workerData as LibraryWorkerData
const library = lazyLibrary(started)

/** Longer than the page takes to hear that a cover has been replaced. */
const PRUNE_AFTER_MS = 5000

const BEING_WRITTEN = beingWritten(started)

let pruning: NodeJS.Timeout | undefined

/** The last of the requests that write files, done or not. */
let lastInLine: Promise<unknown> = Promise.resolve()

/** Columns a renderer write may never touch. */
const IMMUTABLE_COLUMNS: readonly string[] = [ 'path', 'added_at' ]

interface Edit {
  readonly trackIds: readonly string[]

  /** Write it into the audio files as well. */
  readonly toFile: boolean
}

interface TagEdit extends Edit {

  /** Only the fields being changed; see `dtoColumns` for what absence means. */
  readonly patch: Readonly<Record<string, unknown>>
}

interface ArtworkEdit extends Edit {
  readonly picture: Picture | null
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
 * Drop the covers nothing uses any more — in a moment, as until it hears of the
 * change the page goes on showing them. If the app is closed before that, the next
 * time will do.
 */
function pruneSoon (): void {
  clearTimeout(pruning)
  pruning = setTimeout(() =>
    createArtworkStore(library()).prune(), PRUNE_AFTER_MS)
  pruning.unref()
}

/**
 * Files are written one request at a time, in the order they were made: two at once would
 * take turns, and an earlier edit could be the one that is left in a file.
 */
async function inLine<T> (work: () => Promise<T>): Promise<T> {
  const turn = lastInLine.then(work)
  lastInLine = turn.catch(() => {
    // Whoever asked for it is told.
  })
  return await turn
}

/**
 * Carry an edit that is already in the library over to the files.
 *
 * Each file's new modification time is recorded with it, or the next scan would
 * take our own write for someone else's and read every tag back again. One that
 * cannot be written does not keep the others from it.
 *
 * @returns What went wrong, phrased for whoever asked, or `null`.
 */
async function writeFiles (
  trackIds: readonly string[],
  write: (trackId: string) => Promise<void>,
  emit: Emit
): Promise<string | null> {
  const recordTime         = library().prepare(`UPDATE tracks SET ${MTIME_COLUMN} = ? WHERE id = ?`)
  const recorded           = library().prepare(`SELECT ${MTIME_COLUMN} AS mtimeMs FROM tracks WHERE id = ?`)
  const failures: string[] = []

  await inLine(async () => {
    for (const trackId of trackIds) {
      const before = (recorded.get(trackId) as { mtimeMs: number } | undefined)?.mtimeMs ?? 0
      try {
        // A scan may be about to find this file changed. That it was by us has to show first.
        recordTime.run(BEING_WRITTEN, trackId)
        await write(trackId)
        recordTime.run(Math.round((await stat(trackId)).mtimeMs), trackId)
      }
      catch (error) {
        failures.push(messageOf(error))
        recordTime.run(before, trackId)
      }
      // A sign of life: quitting waits for as long as there are any.
      emit('written')
    }
  })

  const which = trackIds.length === 1 ? 'the file itself' : `${failures.length} of ${trackIds.length} files`
  return failures.length === 0 ? null : `saved to the library, but ${which} could not be written: ${failures[0]}`
}

async function updateTracks ({ trackIds, patch, toFile }: TagEdit, emit: Emit): Promise<void> {
  const columns = dtoColumns({ ...patch, id: '' }).filter(column =>
    !IMMUTABLE_COLUMNS.includes(column))

  // `id` alone means the patch named nothing storable.
  if (columns.length > 1) {
    const update = library().prepare(updateSql(columns))
    transaction(library(), () => {
      for (const id of trackIds)
        update.run(dtoToParams({ ...patch, id }, columns))
    })
  }

  const problem = toFile
    ? await writeFiles(trackIds, async trackId =>
      await writeTags(trackId, patch), emit)
    : null
  if (problem)
    throw new Error(problem)
}

/**
 * Replace or clear the cover of some tracks.
 *
 * Trouble with the files comes back beside the result rather than instead of it:
 * the covers in the library have changed, and the page has to know to what.
 */
async function setArtwork ({ trackIds, picture, toFile }: ArtworkEdit, emit: Emit): Promise<ArtworkOutcome> {
  const artId = transaction(library(), () => {
    const store  = createArtworkStore(library())
    const update = library().prepare(`UPDATE tracks SET art_id = ?, ${ART_FROM_COLUMN} = ${ART_FROM.user} WHERE id = ?`)
    const id     = picture ? store.put(picture) : null

    for (const trackId of trackIds)
      update.run(id, trackId)
    return id
  })

  pruneSoon()

  return { artId,
    problem: toFile
      ? await writeFiles(trackIds, async trackId =>
        await writePicture(trackId, picture), emit)
      : null }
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
  pruneSoon()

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
  pruneSoon()

  return Number(changes)
}

/** Keep what was measured, stamped with the version of the file it describes. */
async function saveWaveform ({ trackId, bars, gain }: WaveformWrite): Promise<void> {
  const sourceMtimeMs = Math.round((await stat(trackId)).mtimeMs)

  library().prepare('INSERT OR REPLACE INTO track_waveform (track_id, source_mtime_ms, bars, gain) VALUES (?, ?, ?, ?)')
    .run(trackId, sourceMtimeMs, bars, gain)
}

serve({
  'update-tracks': updateTracks,
  'set-artwork':   setArtwork,
  'forget-roots':  forgetRoots,
  'forget-tracks': forgetTracks,
  'save-waveform': saveWaveform,
}, noticeDamage(started))
