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
import { portionsOf } from '../shared/portions'
import { answering } from './answering'
import { createArtworkStore } from './artwork-store'
import type { Picture } from './artwork-store'
import { beingWritten, isMark, lazyLibrary, noticeDamage, transaction } from './database'
import type { LibraryWorkerData } from './database'
import { drivesOf } from './mounts'
import { serve } from './rpc'
import type { Emit } from './rpc'
import { writePicture, writeTags } from './tag-writer'
import {
  ART_FROM, ART_FROM_COLUMN, dtoColumns, dtoToParams, MTIME_COLUMN, rootScopeClause, updateSql,
} from './track-schema'
import type { WaveformRecord } from './track-schema'


const started   = workerData as LibraryWorkerData
const library   = lazyLibrary(started)
const onFailure = noticeDamage(started)

/** Longer than the page takes to hear that a cover has been replaced. */
const PRUNE_AFTER_MS = 5000

/** Of how many files at a time to find out where they are. */
const LOOKUPS = 64

/** How often to say that something is going on. */
const SIGN_MS = 1000

const BEING_WRITTEN = beingWritten(started)

let pruning: NodeJS.Timeout | undefined

/** The last of the requests that write files on each of the drives, done or not. */
const lastInLine = new Map<string, Promise<unknown>>()

/** Finding out which drives a request is about, one after another: that is the order they line up in. */
let lastLookup: Promise<unknown> = Promise.resolve()

/** What is still to be written, by how many requests, and when it had last been changed. */
const underway = new Map<string, { changedAt: number; times: number }>()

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
  pruning = setTimeout(() => {
    try {
      createArtworkStore(library()).prune()
    }
    catch (error) {
      // Nobody has asked for this who could be told, and it would end the thread.
      onFailure(error)
    }
  }, PRUNE_AFTER_MS)
  pruning.unref()
}

/** Some tracks by the drives that they are on, found out for one request after another. */
async function byDrive (trackIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>> {
  const lookup = lastLookup.then(async () => {
    const driveOf = await drivesOf(library())
    const drives  = new Map<string, string[]>()
    for (const portion of portionsOf(trackIds, LOOKUPS))
      for (const [ i, drive ] of (await Promise.all(portion.map(driveOf))).entries()) {
        const files = drives.get(drive) ?? []
        files.push(portion[i]!)
        drives.set(drive, files)
      }
    return drives
  })
  lastLookup = lookup.catch(() => {
    // Whoever asked is told.
  })
  return await lookup
}

/**
 * The files on a drive are written one request at a time, in the order they were made: two at
 * once would take turns, and an earlier edit could be the one that is left in a file. A drive
 * that takes long, or does not answer, is no reason for another to wait.
 */
async function inLine (drive: string, work: () => Promise<void>): Promise<void> {
  const turn = (lastInLine.get(drive) ?? Promise.resolve()).then(work)
  lastInLine.set(drive, turn)
  await turn
}

/**
 * Marks files as about to be written, all at once: a scan may find any of them changed, and
 * that it was by us has to show first. If the app goes away before then, that is how the next
 * one knows of it.
 */
function announce (trackIds: readonly string[]): void {
  const db       = library()
  const mark     = db.prepare(`UPDATE tracks SET ${MTIME_COLUMN} = ? WHERE id = ?`)
  const recorded = db.prepare(`SELECT ${MTIME_COLUMN} AS mtimeMs FROM tracks WHERE id = ?`)

  transaction(db, () => {
    for (const trackId of trackIds) {
      const { changedAt, times } = underway.get(trackId) ??
        { changedAt: (recorded.get(trackId) as { mtimeMs: number } | undefined)?.mtimeMs ?? 0, times: 0 }
      underway.set(trackId, { changedAt, times: times + 1 })
      mark.run(BEING_WRITTEN, trackId)
    }
  })
}

/** Whether a file that is about to be written is as the library knows it. */
function isAsRecorded (trackId: string, mtimeMs: number): boolean {
  const { changedAt = 0 } = underway.get(trackId) ?? {}
  return isMark(changedAt) || Math.round(changedAt) === Math.round(mtimeMs)
}

/**
 * Records when a file was changed, unless that is about to happen again. The time is that of
 * our own write, or the next scan would take it for someone else's and read every tag back.
 */
function settle (trackId: string, change?: number): void {
  const { changedAt, times } = underway.get(trackId)!
  const latest               = change ?? changedAt
  if (times > 1) {
    underway.set(trackId, { changedAt: latest, times: times - 1 })
    return
  }

  underway.delete(trackId)
  library().prepare(`UPDATE tracks SET ${MTIME_COLUMN} = ? WHERE id = ?`)
    .run(latest, trackId)
}

/**
 * Carry an edit that is already in the library over to the files. One that cannot be written
 * does not keep the others from it.
 *
 * @returns What went wrong, phrased for whoever asked, or `null`.
 */
async function writeFiles (
  trackIds: readonly string[],
  write: (trackId: string) => Promise<void>,
  emit: Emit
): Promise<string | null> {
  const failures: string[] = []
  let lastSign             = 0

  // Quitting waits for as long as there is any of this.
  const sign = () => {
    if (Date.now() - lastSign < SIGN_MS)
      return
    lastSign = Date.now()
    emit('writing')
  }

  // Goes on after it has been given up on, should its drive wake up again.
  const writeOne = async (trackId: string) => {
    try {
      const isOurs = isAsRecorded(trackId, (await stat(trackId)).mtimeMs)
      await write(trackId)
      // What somebody else has changed about it is still to be read.
      settle(trackId, isOurs ? Math.round((await stat(trackId)).mtimeMs) : undefined)
    }
    catch (error) {
      settle(trackId)
      throw error
    }
  }

  announce(trackIds)

  await Promise.all([ ...await byDrive(trackIds) ].map(async ([ drive, files ]) =>
    await inLine(drive, async () => {
      for (const trackId of files) {
        let isAsked = false
        try {
          await answering(drive, async () => {
            isAsked = true
            await writeOne(trackId)
          }, sign)
        }
        catch (error) {
          failures.push(messageOf(error))
          if (!isAsked)
            settle(trackId)
        }
        sign()
      }
    })))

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
  const driveOf     = await drivesOf(library())
  const { mtimeMs } = await answering(await driveOf(trackId), () =>
    stat(trackId))
  const sourceMtimeMs = Math.round(mtimeMs)

  library().prepare('INSERT OR REPLACE INTO track_waveform (track_id, source_mtime_ms, bars, gain) VALUES (?, ?, ?, ?)')
    .run(trackId, sourceMtimeMs, bars, gain)
}

serve({
  'update-tracks': updateTracks,
  'set-artwork':   setArtwork,
  'forget-roots':  forgetRoots,
  'forget-tracks': forgetTracks,
  'save-waveform': saveWaveform,
}, onFailure)
