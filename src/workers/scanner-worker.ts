/**
 * Library scanner — keeps the database in step with the folders on disk.
 *
 * It reports **differences**. The renderer already has the library from the
 * hydrate, so a scan of an unchanged folder says nothing at all; only files
 * that are new, changed or gone travel. Re-sending every row on every launch
 * was six thousand re-renders' worth of work to arrive back where it started.
 *
 * One scan runs at a time. A newer request aborts the one in flight, because
 * the newest set of folders is by definition the one the user means.
 *
 * Everything is announced with `push` rather than as replies: a scan the file
 * watcher started has no request to reply to, and the renderer should not be
 * able to tell the two apart.
 */
import { workerData } from 'node:worker_threads'
import { access, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { answering, NoAnswer } from './answering'
import { createArtworkStore } from './artwork-store'
import { forEachConcurrent } from '../shared/concurrency'
import { messageOf } from '../shared/errors'
import { beingWritten, isMark, lazyLibrary, noticeDamage, transaction } from './database'
import type { LibraryWorkerData } from './database'
import { innermost, isWithin } from './drives'
import { describeUnread, readFileTags } from './file-tags'
import type { FileTags } from './file-tags'
import { createFolderArt, readFolderCover } from './folder-art'
import type { FolderArt } from './folder-art'
import { createFolderWatch } from './folder-watch'
import { breathe, moveLegacyArtwork } from './legacy-artwork'
import { walkAudioFiles } from './library-walk'
import type { Walk } from './library-walk'
import { drivesOf, knownMounts, rememberMounts } from './mounts'
import { push, serve } from './rpc'
import { isAudioFile } from '../shared/audio-files'
import { isCoverFile } from '../shared/cover-files'
import { LOOSE_ART } from '../shared/loose-art'
import {
  ART_FROM, ART_FROM_COLUMN, dtoToParams, LIST_COLUMN_NAMES, MTIME_COLUMN,
  rootScopeClause, rowToListDto, TRACK_COLUMN_NAMES, upsertSql,
} from './track-schema'
import { isOurs, wasToBe } from './unfinished'


/** Files parsed at once. Mostly disk wait, so more than there are cores. */
const PARSE_CONCURRENCY = 8

/** Parsed files are written and announced in groups, or after this long. */
const BATCH_SIZE        = 50
const BATCH_INTERVAL_MS = 250

/** The longest that anything found is kept, should nothing else be. */
const FOUND_INTERVAL_MS = 1000

/** How long the disk has to be quiet before a change is acted on. */
const WATCH_DEBOUNCE_MS = 1500

/**
 * How much of what is known to be on a drive has to be where it would be for that to be where
 * the music is now. Some of it may lie there from before there was a drive.
 */
const MOVED_IN = 0.9

/** `2` before `10`. */
const NATURAL_ORDER = new Intl.Collator(undefined, { numeric: true })

const started   = workerData as LibraryWorkerData
const library   = lazyLibrary(started)
const onFailure = noticeDamage(started)

const BEING_WRITTEN = beingWritten(started)

/** Every scan running or waiting to, so a newer request can cut them short. */
const active = new Set<AbortController>()

/** Scans queue behind each other; an aborted one leaves the queue at once. */
let queue: Promise<unknown> = Promise.resolve()

const watching = createFolderWatch({
  onChange:  noticeChange,
  onTrouble: (folder, error) =>
    log(`not watching ${folder} — ${messageOf(error)}`),
  ask: async (location, question) => {
    const driveOf = await drivesOf(library())
    return await answering(await driveOf(location), question)
  },
})

/** Folders something changed in since the last rescan. */
const dirtyFolders = new Set<string>()

/** Where somebody has been asked already if the drive that had been there is coming back. */
const askedAbout = new Set<string>()

/** What changed as well, and is probably of no interest. */
const suspectChanges = new Set<string>()

/** The folders the library is made of, as of the last time somebody said. */
let libraryRoots: readonly string[] = []

let rescanTimer: ReturnType<typeof setTimeout> | null = null

interface ParsedFile extends FileTags {
  readonly path:    string
  readonly size:    number
  readonly mtimeMs: number

  /** What lies beside it, if it has no picture itself. */
  readonly folderArt: string | null

  /** When it had been changed, as far as the library knew. */
  readonly known: number | undefined
}

/** What a pass over the files has come across. */
interface Findings {
  readonly seen: ReadonlySet<string>

  /** Those that an app was to write into that went away before it had, or at least before it said so. */
  readonly settled: readonly string[]
}

const log = (message: string) =>
  console.log(`ⓘ [scanner] ${message}`)

/** Every stored file under `roots`, and when it had been changed: that decides whether it is stale. */
function knownFiles (roots: readonly string[]): Map<string, number> {
  const scope = rootScopeClause(roots)
  const rows  = library()
    .prepare(`SELECT path, ${MTIME_COLUMN} AS mtimeMs FROM tracks WHERE ${scope.sql}`)
    .all(...scope.params) as unknown as { path: string; mtimeMs: number }[]

  return new Map(rows.map(({ path: file, mtimeMs }) =>
    [ file, mtimeMs ]))
}

/** Write a batch, one transaction for the lot, and return it as it is now stored, as list rows. */
function store (batch: readonly ParsedFile[]): Record<string, unknown>[] {
  const db      = library()
  const artwork = createArtworkStore(db)
  const upsert  = db.prepare(`${upsertSql()} RETURNING *`)
  const current = db.prepare(`SELECT ${MTIME_COLUMN} AS mtimeMs FROM tracks WHERE id = ?`)
  const addedAt = Date.now()

  // One that somebody has got to in the meantime was changed by an edit that went into the
  // file as well, and everything there is to know about it is in the library already.
  const isOvertaken = ({ path: file, known }: ParsedFile) =>
    (current.get(file) as { mtimeMs: number } | undefined)?.mtimeMs !== known

  return transaction(db, () =>
    batch.filter(file =>
      !isOvertaken(file)).map(({ path: file, size, mtimeMs, tags, picture, folderArt }) => {
      const params = dtoToParams({
        ...tags,
        id:    file,
        path:  file,
        size,
        artId: picture ? artwork.put(picture) : folderArt,
        addedAt,
      }, TRACK_COLUMN_NAMES)
      const artFrom = picture || !folderArt ? ART_FROM.file : ART_FROM.folder

      return rowToListDto(upsert.get({ ...params, [MTIME_COLUMN]: mtimeMs, [ART_FROM_COLUMN]: artFrom }) ?? params)
    }))
}

function forget (files: readonly string[]): void {
  library().prepare('DELETE FROM tracks WHERE path IN (SELECT value FROM json_each(?))')
    .run(JSON.stringify(files))
}

/**
 * The app went away while it was writing an edit into this file. The edit is in the library,
 * whether or not it got into the file, so it is that which holds.
 */
function settleEdit (file: string, mtimeMs: number, left: number): void {
  library().prepare(`UPDATE tracks SET ${MTIME_COLUMN} = ? WHERE id = ? AND ${MTIME_COLUMN} = ?`)
    .run(Math.round(mtimeMs), file, left)
}

/** Whether nothing can be said about a file, for want of looking where it is. */
const isUnreadable = ({ unreadable }: Walk, file: string): boolean =>
  innermost(unreadable, file) !== undefined

/** Whether the drive that a file is on is not there. What goes by its name now may be another one. */
const isAway = ({ away }: Walk, file: string): boolean =>
  innermost(away.keys(), file) !== undefined

/** A picture that cannot be read is as good as none, but for one that may be there yet. */
const artBeside = async (file: string, folderArt: FolderArt, { driveOf }: Walk): Promise<string | null> =>
  await answering(driveOf(file), () =>
    folderArt.of(path.dirname(file))).catch((error: unknown) => {
    if (error instanceof NoAnswer)
      throw error
    return null
  })

/**
 * Tracks that were there before, and whose folder has another cover than it had, or a first
 * one, or none any more. Their files have not changed, so nothing else would notice.
 */
async function updateFolderArt (roots: readonly string[], walk: Walk, folderArt: FolderArt, signal: AbortSignal): Promise<void> {
  const db    = library()
  const scope = rootScopeClause(roots)

  // Asked again when it is written: somebody may have chosen one since.
  const isOpen = `(${ART_FROM_COLUMN} = ${ART_FROM.folder} OR ${ART_FROM_COLUMN} = ${ART_FROM.file} AND art_id IS NULL)`
  const rows   = db.prepare(`SELECT path, art_id AS artId FROM tracks WHERE (${scope.sql}) AND ${isOpen}`)
    .all(...scope.params) as unknown as { path: string; artId: string | null }[]
  const update = db.prepare(`UPDATE tracks SET art_id = ?, ${ART_FROM_COLUMN} = ? WHERE id = ? AND ${isOpen} RETURNING *`)

  const changed: { file: string; artId: string | null }[] = []
  const flush                                             = () => {
    const tracks = transaction(db, () =>
      changed.splice(0).flatMap(({ file, artId }) => {
        const row = update.get(artId, artId ? ART_FROM.folder : ART_FROM.file, file)
        return row ? [ rowToListDto(row) ] : []
      }))
    if (tracks.length > 0)
      push({ type: 'patch', tracks, removed: []})
  }

  await forEachConcurrent(rows, PARSE_CONCURRENCY, async ({ path: file, artId: before }) => {
    if (signal.aborted || isUnreadable(walk, file) || isAway(walk, file))
      return

    // What cannot be told now stays as it is.
    const artId = await artBeside(file, folderArt, walk).catch(() =>
      before)
    if (artId === before)
      return

    changed.push({ file, artId })
    if (changed.length >= BATCH_SIZE) {
      flush()
      await breathe()
    }
  })
  flush()
}

/** What there is to know about a file that has changed since the library last heard of it. */
async function readChanged (file: string, previous: number | undefined, walk: Walk, folderArt: FolderArt): Promise<ParsedFile | 'settled' | null> {
  const drive             = walk.driveOf(file)
  const { mtimeMs, size } = await answering(drive, () =>
    stat(file))

  // Ours, and what there is to know about it is in the library.
  if (previous !== undefined && isMark(previous)) {
    if (previous === BEING_WRITTEN)
      return null
    settleEdit(file, mtimeMs, previous)
    return 'settled'
  }

  // Rounded, because older builds stored the fraction and SQLite's INTEGER affinity keeps
  // it — an exact comparison would re-parse, and so overwrite, every tag the user had edited.
  if (previous !== undefined && Math.round(previous) === Math.round(mtimeMs))
    return null

  const read = await answering(drive, () =>
    readFileTags(file))
  return {
    ...read,
    path:      file,
    size,
    mtimeMs:   Math.round(mtimeMs),
    folderArt: read.picture ? null : await artBeside(file, folderArt, walk),
    known:     previous,
  }
}

/** Everything found on this pass that the database did not already say. */
async function parseChanges (
  walk: Walk,
  known: ReadonlyMap<string, number>,
  folderArt: FolderArt,
  signal: AbortSignal
): Promise<Findings> {
  const seen                 = new Set<string>()
  const settled: string[]    = []
  const parsed: ParsedFile[] = []
  let lastFlush = Date.now()
  let mounts    = 0

  const flush = () => {
    lastFlush = Date.now()
    push({ type: 'scan-progress', seen: seen.size })

    // Before anything that is on them, or being interrupted would leave tracks of which nobody
    // knows that their drive may be away.
    if (walk.mounts.size > mounts)
      rememberMounts(library(), walk.mounts)
    mounts = walk.mounts.size
    if (parsed.length > 0)
      push({ type: 'patch', tracks: store(parsed.splice(0)), removed: []})
  }

  // The walk may be waiting for a drive, which is no reason to keep what there is already.
  let failure: unknown
  const pulse = setInterval(() => {
    try {
      if (parsed.length > 0)
        flush()
    }
    catch (error) {
      // Nobody would catch it here, and it would end the thread.
      failure ??= error
    }
  }, FOUND_INTERVAL_MS)

  await forEachConcurrent(walk.files, PARSE_CONCURRENCY, async file => {
    if (failure !== undefined)
      throw failure
    // Two roots can overlap, and then both walks find the same file.
    if (signal.aborted || seen.has(file))
      return
    seen.add(file)
    if (known.has(file) && isAway(walk, file))
      return

    try {
      const found = await readChanged(file, known.get(file), walk, folderArt)
      if (found === 'settled')
        settled.push(file)
      else if (found)
        parsed.push(found)
    }
    catch (error) {
      log(`skipped ${file} — ${messageOf(error)}`)
    }

    if (parsed.length >= BATCH_SIZE || Date.now() - lastFlush > BATCH_INTERVAL_MS)
      flush()
  }).finally(() =>
    clearInterval(pulse))

  if (!signal.aborted)
    flush()
  return { seen, settled }
}

/**
 * Lets go of a drive once what had been on it is in the folder that it had been at, which is
 * where it is from now on, or asks whether to where it is not all there. Only somebody who has
 * seen all of that folder can tell, and anything in it that was on the drive as well.
 */
function noteReplaced (walk: Walk, known: ReadonlyMap<string, number>, seen: ReadonlySet<string>): void {
  for (const [ folder, { start, isWhole }] of walk.away) {
    const before = [ ...known.keys() ].filter(file =>
      isWithin(file, folder))
    const there = before.filter(file =>
      seen.has(file))
    if (!isWhole || there.length === 0)
      continue

    if (there.length >= before.length * MOVED_IN)
      releaseDrives([ folder, start ])
    else if (!askedAbout.has(folder)) {
      askedAbout.add(folder)
      push({ type: 'drive-replaced', folder, starts: [ folder, start ], missing: before.length - there.length })
    }
  }
}

/** Has folders be looked at like any other from the next time on. */
function releaseDrives (folders: readonly string[]): void {
  rememberMounts(library(), new Map(folders.map(folder =>
    [ folder, false ])))
}

/** Forgets what is gone, which only that can be whose folder was actually read. */
function forgetMissing (walk: Walk, known: ReadonlyMap<string, number>, seen: ReadonlySet<string>): number {
  const removed = [ ...known.keys() ].filter(file =>
    !seen.has(file) && !isUnreadable(walk, file) && !isAway(walk, file))
  if (removed.length > 0) {
    forget(removed)
    push({ type: 'patch', tracks: [], removed })
  }
  return removed.length
}

/**
 * Whether what is left of a file that was being written can go: the file itself has to be whole.
 *
 * Ours only ever takes its place. `music-metadata`'s may also have been copied into it, when it
 * had several names, and then that is the only copy until all of it has been. But as long as it
 * is shorter it was not even complete itself, and nobody had begun to.
 */
async function isLeftover (left: string, file: string): Promise<boolean> {
  return isOurs(left) || (await stat(left)).size < (await stat(file)).size
}

/** Tidies up behind an app that went away while it was writing, and says what became of that. */
async function settleUnfinished ({ unfinished, driveOf }: Walk, settled: readonly string[]): Promise<void> {
  for (const left of unfinished) {
    const file = settled.find(one =>
      wasToBe(left, one))
    if (file)
      await answering(driveOf(left), async () => {
        if (await isLeftover(left, file))
          await rm(left, { force: true })
      }).catch((error: unknown) =>
        log(`could not remove ${left} — ${messageOf(error)}`))
  }

  if (settled.length > 0) {
    const what = settled.length === 1 ? path.basename(settled[0]!) : `${settled.length} files`
    push({ type: 'error', message: `the app was closed before ${what} could be written. What was changed there is in the library only` })
  }
}

async function scanFolders (roots: readonly string[], signal: AbortSignal): Promise<void> {
  const startedAt = Date.now()
  push({ type: 'scan-start' })

  await moveLegacyArtwork(library(), signal)

  const known = knownFiles(roots)
  const walk  = walkAudioFiles(roots, {
    signal, libraryRoots, knownMounts: knownMounts(library()), onEnter: watching.enter,
  })
  const folderArt         = createFolderArt(library(), walk.covers)
  const { seen, settled } = await parseChanges(walk, known, folderArt, signal)

  if (signal.aborted)
    return

  noteReplaced(walk, known, seen)

  const removed = forgetMissing(walk, known, seen)
  watching.drop(folder =>
    innermost(roots, folder) !== undefined && !walk.covers.has(folder) && !isUnreadable(walk, folder))
  await settleUnfinished(walk, settled)

  await updateFolderArt(roots, walk, folderArt, signal)
  if (signal.aborted)
    return

  rememberMounts(library(), walk.mounts)

  const artwork = createArtworkStore(library())
  artwork.pruneFolders()
  artwork.prune()

  for (const folder of walk.silent.values())
    push({ type: 'error', message: `${folder} does not answer, and was left out. What is on it stays in the library` })
  log(`scanned ${seen.size} files · ${removed} removed · ${walk.unreadable.size} unreadable · ${Date.now() - startedAt}ms`)
  push({ type: 'scan-done', totalCount: seen.size })
}

/** Run one scan after whatever is running, unless something newer replaces it. */
function enqueueScan (roots: readonly string[]): Promise<void> {
  const controller = new AbortController()
  active.add(controller)

  const run = queue.then(async () => {
    try {
      if (!controller.signal.aborted)
        await scanFolders(roots, controller.signal)
    }
    catch (error) {
      onFailure(error)
      push({ type: 'error', message: messageOf(error) })
    }
    finally {
      active.delete(controller)
    }
  })

  queue = run
  return run
}

/** The closest folder to `folder` that still exists, no higher than its root. */
async function existingFolder (folder: string, drive: string): Promise<string | null> {
  const root = innermost(libraryRoots, folder)

  for (let candidate = folder; root && isWithin(candidate, root); candidate = path.dirname(candidate))
    try {
      await answering(drive, () =>
        access(candidate))
      return candidate
    }
    catch (error) {
      if (error instanceof NoAnswer)
        return null
      // Deleted, so the change belongs to whatever contained it.
    }

  return null
}

/**
 * The folder a change belongs to, if it was to one after all: what is called `Vol. 2` may
 * be one, and only the disk can tell — or, once it has gone, what was known to be in it.
 */
async function folderOfSuspect (location: string, drive: string): Promise<string | null> {
  const stats = await answering(drive, () =>
    stat(location)).catch(() =>
    null)
  const scope = rootScopeClause([ location ])
  const isOne = stats
    ? stats.isDirectory()
    : library().prepare(`SELECT 1 FROM tracks WHERE ${scope.sql} LIMIT 1`)
      .get(...scope.params) !== undefined
  return isOne ? path.dirname(location) : null
}

async function rescanDirty (): Promise<void> {
  rescanTimer = null

  // Taken before anything is waited for, or what comes in meanwhile would go with them.
  const dirty    = [ ...dirtyFolders ]
  const suspects = [ ...suspectChanges ]
  dirtyFolders.clear()
  suspectChanges.clear()

  const driveOf = await drivesOf(library())
  await forEachConcurrent(suspects, PARSE_CONCURRENCY, async location => {
    const suspect = await folderOfSuspect(location, await driveOf(location))
    if (suspect !== null)
      dirty.push(suspect)
  })

  // Not all at once, however many there are: a drive that does not answer keeps each of them.
  const existing = new Set<string>()
  await forEachConcurrent(new Set(dirty), PARSE_CONCURRENCY, async location => {
    const folder = await existingFolder(location, await driveOf(location))
    if (folder !== null)
      existing.add(folder)
  })

  const folders = [ ...existing ]
  const topmost = folders.filter(folder =>
    !folders.some(other =>
      other !== folder && isWithin(folder, other)))

  if (topmost.length > 0)
    await enqueueScan(topmost)
}

/** Whether a changed name is one that matters: audio, its cover, or what looks like a folder. */
function isRelevant (name: string): boolean {
  const base = path.basename(name)
  return isAudioFile(base) || isCoverFile(base) || !path.extname(name)
}

function noticeChange (location: string): void {
  const matters = isRelevant(location)

  if (matters)
    dirtyFolders.add(libraryRoots.includes(location) ? location : path.dirname(location))
  else
    suspectChanges.add(location)

  // What does not matter for certain does not get to put it off: a log is never quiet.
  if (rescanTimer && !matters)
    return
  clearTimeout(rescanTimer ?? undefined)
  rescanTimer = setTimeout(() => {
    rescanDirty().catch((error: unknown) => {
      onFailure(error)
      log(`could not look at what changed — ${messageOf(error)}`)
    })
  }, WATCH_DEBOUNCE_MS)
}

/** Asks about something that somebody waits for, and may be on any drive. What else is asked of that is another matter. */
const askAt = async <T>(location: string, ask: () => Promise<T>): Promise<T> => {
  const driveOf = await drivesOf(library())
  return await answering(`${await driveOf(location)} for somebody`, ask)
}

/** The audio files behind a path: itself, or all of a folder in order. Nothing, if there is nothing there. */
async function audioFilesAt (location: string): Promise<readonly string[]> {
  const stats = await askAt(location, () =>
    stat(location)).catch(() =>
    null)
  if (!stats?.isDirectory())
    return stats && isAudioFile(path.basename(location)) ? [ location ] : []

  const files: string[] = []
  for await (const file of walkAudioFiles([ location ], { signal: new AbortController().signal }).files)
    files.push(file)
  return files.sort(NATURAL_ORDER.compare)
}

/** A file from outside the library, as if it were in it. Nothing of it is stored. */
async function describeLoose (file: string): Promise<Record<string, unknown>> {
  const [ size, { tags, picture }] = await Promise.all([
    askAt(file, () =>
      stat(file)).then(stats =>
      stats.size, () =>
      0),
    askAt(file, () =>
      readFileTags(file)).catch(() =>
      describeUnread(file)),
  ])
  const hasCover                      = picture ?? await askAt(file, () =>
    readFolderCover(path.dirname(file))).catch(() =>
    null)
  return { ...tags, id: file, path: file, size, artId: hasCover ? LOOSE_ART + file : undefined }
}

/** Some files as tracks, the way the library has them or the way they say themselves. */
async function describeFiles (files: readonly string[]): Promise<readonly Record<string, unknown>[]> {
  const rows  = library()
    .prepare(`SELECT ${LIST_COLUMN_NAMES.join(', ')} FROM tracks WHERE path IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(files))
  const found = new Map(rows.map(row =>
    [ row.path as string, rowToListDto(row) ]))

  await forEachConcurrent(files.filter(file =>
    !found.has(file)), PARSE_CONCURRENCY, async file => {
    found.set(file, await describeLoose(file))
  })
  return files.map(file =>
    found.get(file)!)
}

serve({
  'scan': async (roots: readonly string[]) => {
    for (const controller of active)
      controller.abort()

    // Watching first: what arrives while the first scan is still going has been walked past.
    libraryRoots = roots

    void watching.follow(roots)
    await enqueueScan(roots)
  },

  // In two steps, because the first is quick and the second takes a while for a big folder.
  'find': async (paths: readonly string[]) =>
    (await Promise.all(paths.map(audioFilesAt))).flat(),
  'describe': describeFiles,

  /** Somebody has said that a drive is not coming back. */
  'release-drives': async (folders: readonly string[]) => {
    releaseDrives(folders)
    await enqueueScan(libraryRoots)
  },

  'cover': async (file: string) =>
    (await askAt(file, () =>
      readFileTags(file)).catch(() =>
      describeUnread(file))).picture ?? await askAt(file, () =>
      readFolderCover(path.dirname(file))),
}, onFailure)
