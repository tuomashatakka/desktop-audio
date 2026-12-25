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
import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import path from 'node:path'
import { answering, NoAnswer } from './answering'
import { createArtworkStore, parseDataUrl } from './artwork-store'
import { forEachConcurrent } from '../shared/concurrency'
import { messageOf } from '../shared/errors'
import { beingWritten, lazyLibrary, noticeDamage, transaction } from './database'
import type { LibraryWorkerData } from './database'
import { describeUnread, readFileTags } from './file-tags'
import type { FileTags } from './file-tags'
import { createFolderArt, readFolderCover } from './folder-art'
import type { FolderArt } from './folder-art'
import { isWithin, walkAudioFiles } from './library-walk'
import type { Walk } from './library-walk'
import { push, serve } from './rpc'
import { isAudioFile } from '../shared/audio-files'
import { isCoverFile } from '../shared/cover-files'
import { LOOSE_ART } from '../shared/loose-art'
import {
  ART_FROM, ART_FROM_COLUMN, dtoToParams, hasLegacyArtwork, LEGACY_ARTWORK_COLUMN, LIST_COLUMN_NAMES, MTIME_COLUMN,
  rootScopeClause, rowToListDto, TRACK_COLUMN_NAMES, upsertSql,
} from './track-schema'


/** Files parsed at once. Mostly disk wait, so more than there are cores. */
const PARSE_CONCURRENCY = 8

/** Parsed files are written and announced in groups, or after this long. */
const BATCH_SIZE        = 50
const BATCH_INTERVAL_MS = 250

/** Rows of legacy base64 artwork converted per transaction. */
const ARTWORK_BATCH_SIZE = 100

/** How long the disk has to be quiet before a change is acted on. */
const WATCH_DEBOUNCE_MS = 1500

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

const watchers = new Map<string, FSWatcher>()

/** Folders something changed in since the last rescan. */
const dirtyFolders = new Set<string>()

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

const log = (message: string) =>
  console.log(`ⓘ [scanner] ${message}`)

/** Let queued messages in between two long synchronous stretches. */
const breathe = async (): Promise<void> =>
  await new Promise(resolve =>
    setImmediate(resolve))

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

/**
 * Move covers out of the track rows an older build left them in.
 *
 * In slices, each announced as it lands, so covers appear progressively on the
 * one launch that has to do this. `VACUUM` afterwards is what actually gives
 * the disk space back — the duplicates were most of the file.
 */
async function moveLegacyArtwork (signal: AbortSignal): Promise<void> {
  const db = library()
  if (!hasLegacyArtwork(db))
    return

  log('moving cover images into their own table')

  const artwork = createArtworkStore(db)
  const next    = db.prepare(
    `SELECT ${LIST_COLUMN_NAMES.join(', ')}, ${LEGACY_ARTWORK_COLUMN} FROM tracks
     WHERE ${LEGACY_ARTWORK_COLUMN} IS NOT NULL LIMIT ${ARTWORK_BATCH_SIZE}`
  )
  const move = db.prepare(`UPDATE tracks SET art_id = ?, ${LEGACY_ARTWORK_COLUMN} = NULL WHERE id = ?`)

  for (let rows = next.all(); rows.length > 0; rows = next.all()) {
    if (signal.aborted)
      return

    const tracks = transaction(db, () =>
      rows.map(row => {
        const picture = parseDataUrl(String(row[LEGACY_ARTWORK_COLUMN]))
        const artId   = picture ? artwork.put(picture) : null
        move.run(artId, row.id as string)
        return rowToListDto({ ...row, art_id: artId })
      }))

    push({ type: 'patch', tracks, removed: []})
    await breathe()
  }

  db.exec(`ALTER TABLE tracks DROP COLUMN ${LEGACY_ARTWORK_COLUMN}`)
  db.exec('VACUUM')
}

/** Whether nothing can be said about a file, for want of looking where it is. */
const isUnreadable = ({ unreadable }: Walk, file: string): boolean =>
  unreadable.some(folder =>
    isWithin(file, folder))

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
    if (signal.aborted || isUnreadable(walk, file))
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

/** Everything found on this pass that the database did not already say. */
async function parseChanges (
  walk: Walk,
  known: ReadonlyMap<string, number>,
  folderArt: FolderArt,
  signal: AbortSignal
): Promise<ReadonlySet<string>> {
  const seen                 = new Set<string>()
  const parsed: ParsedFile[] = []
  let lastFlush               = Date.now()

  const flush = () => {
    lastFlush = Date.now()
    push({ type: 'scan-progress', seen: seen.size })
    if (parsed.length > 0)
      push({ type: 'patch', tracks: store(parsed.splice(0)), removed: []})
  }

  await forEachConcurrent(walk.files, PARSE_CONCURRENCY, async file => {
    // Two roots can overlap, and then both walks find the same file.
    if (signal.aborted || seen.has(file))
      return
    seen.add(file)

    try {
      const drive             = walk.driveOf(file)
      const { mtimeMs, size } = await answering(drive, () =>
        stat(file))

      // Rounded, because older builds stored the fraction and SQLite's INTEGER
      // affinity keeps it — an exact comparison would re-parse, and so
      // overwrite, every tag the user had edited.
      const previous = known.get(file)
      if (previous !== undefined && previous < 0) {
        // Ours, and what there is to know about it is in the library.
        if (previous !== BEING_WRITTEN)
          settleEdit(file, mtimeMs, previous)
      }
      else if (previous === undefined || Math.round(previous) !== Math.round(mtimeMs)) {
        const read = await answering(drive, () =>
          readFileTags(file))
        parsed.push({
          ...read,
          path:      file,
          size,
          mtimeMs:   Math.round(mtimeMs),
          folderArt: read.picture ? null : await artBeside(file, folderArt, walk),
          known:     previous,
        })
      }
    }
    catch (error) {
      log(`skipped ${file} — ${messageOf(error)}`)
    }

    if (parsed.length >= BATCH_SIZE || Date.now() - lastFlush > BATCH_INTERVAL_MS)
      flush()
  })

  if (!signal.aborted)
    flush()
  return seen
}

function knownMounts (): ReadonlyMap<string, boolean> {
  const rows = library().prepare('SELECT folder, is_mount AS isMount FROM mounts')
    .all() as { folder: string; isMount: number }[]
  return new Map(rows.map(({ folder, isMount }) =>
    [ folder, isMount === 1 ]))
}

function rememberMounts (mounts: ReadonlyMap<string, boolean>): void {
  const db       = library()
  const remember = db.prepare('INSERT OR REPLACE INTO mounts (folder, is_mount) VALUES (?, ?)')
  transaction(db, () => {
    for (const [ folder, isMount ] of mounts)
      remember.run(folder, isMount ? 1 : 0)
  })
}

async function scanFolders (roots: readonly string[], signal: AbortSignal): Promise<void> {
  const startedAt = Date.now()
  push({ type: 'scan-start' })

  await moveLegacyArtwork(signal)

  const known     = knownFiles(roots)
  const walk      = walkAudioFiles(roots, { signal, libraryRoots, knownMounts: knownMounts() })
  const folderArt = createFolderArt(library(), walk.covers)
  const seen      = await parseChanges(walk, known, folderArt, signal)

  if (signal.aborted)
    return

  // Only a file whose folder was actually read can be missing from it.
  const removed = [ ...known.keys() ].filter(file =>
    !seen.has(file) && !isUnreadable(walk, file))

  if (removed.length > 0) {
    forget(removed)
    push({ type: 'patch', tracks: [], removed })
  }
  await updateFolderArt(roots, walk, folderArt, signal)
  if (signal.aborted)
    return

  rememberMounts(walk.mounts)

  const artwork = createArtworkStore(library())
  artwork.pruneFolders()
  artwork.prune()

  for (const folder of walk.silent)
    push({ type: 'error', message: `${folder} does not answer, and was left out. What is on it stays in the library` })
  log(`scanned ${seen.size} files · ${removed.length} removed · ${walk.unreadable.length} unreadable · ${Date.now() - startedAt}ms`)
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

const watchedRootOf = (location: string): string | undefined =>
  [ ...watchers.keys() ].find(root =>
    isWithin(location, root))

/** The closest folder to `folder` that still exists, no higher than its root. */
async function existingFolder (folder: string): Promise<string | null> {
  const root = watchedRootOf(folder)

  for (let candidate = folder; root && isWithin(candidate, root); candidate = path.dirname(candidate))
    try {
      await answering(root, () =>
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
async function folderOfSuspect (location: string): Promise<string | null> {
  const stats = await answering(watchedRootOf(location) ?? location, () =>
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

  await forEachConcurrent(suspects, PARSE_CONCURRENCY, async location => {
    const suspect = await folderOfSuspect(location)
    if (suspect !== null)
      dirty.push(suspect)
  })

  // Not all at once, however many there are: a drive that does not answer keeps each of them.
  const existing = new Set<string>()
  await forEachConcurrent(new Set(dirty), PARSE_CONCURRENCY, async location => {
    const folder = await existingFolder(location)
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

function noticeChange (root: string, name: string | null): void {
  const location = name === null ? root : path.join(root, name)
  const matters  = name === null || isRelevant(name)

  if (matters)
    dirtyFolders.add(name === null ? root : path.dirname(location))
  else
    suspectChanges.add(location)

  // What does not matter for certain does not get to put it off: a log is never quiet.
  if (rescanTimer && !matters)
    return
  clearTimeout(rescanTimer ?? undefined)
  rescanTimer = setTimeout(() => {
    rescanDirty().catch((error: unknown) =>
      log(`could not look at what changed — ${messageOf(error)}`))
  }, WATCH_DEBOUNCE_MS)
}

async function watchFolder (root: string): Promise<void> {
  // A folder that cannot be watched — missing, on a network share, past the
  // system's watch limit — is still scanned on launch and on request.
  const stop = (error: unknown) => {
    log(`not watching ${root} — ${messageOf(error)}`)
    watchers.get(root)?.close()
    watchers.delete(root)
  }

  try {
    // To watch one it is gone through on this very thread, which would not come back from a
    // drive that has nothing to say.
    await answering(root, () =>
      stat(root))
    if (watchers.has(root) || !libraryRoots.includes(root))
      return

    const watcher = watch(root, { recursive: true }, (_event, name) =>
      noticeChange(root, name))
    watchers.set(root, watcher.on('error', stop))
  }
  catch (error) {
    stop(error)
  }
}

/** Watch exactly `roots` — dropping watchers for folders no longer configured. */
async function watchFolders (roots: readonly string[]): Promise<void> {
  for (const [ root, watcher ] of watchers)
    if (!roots.includes(root)) {
      watcher.close()
      watchers.delete(root)
    }

  await Promise.all(roots.filter(root =>
    !watchers.has(root)).map(watchFolder))
}

/** The audio files behind a path: itself, or all of a folder in order. Nothing, if there is nothing there. */
async function audioFilesAt (location: string): Promise<readonly string[]> {
  const stats = await stat(location).catch(() =>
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
    stat(file).then(stats =>
      stats.size, () =>
      0),
    readFileTags(file).catch(() =>
      describeUnread(file)),
  ])
  const hasCover                      = picture ?? await readFolderCover(path.dirname(file))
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
  scan: async (roots: readonly string[]) => {
    for (const controller of active)
      controller.abort()

    // Watching first: what arrives while the first scan is still going has been walked past.
    libraryRoots = roots

    const scan   = enqueueScan(roots)
    void watchFolders(roots)
    await scan
  },

  // In two steps, because the first is quick and the second takes a while for a big folder.
  find: async (paths: readonly string[]) =>
    (await Promise.all(paths.map(audioFilesAt))).flat(),
  describe: describeFiles,

  cover: async (file: string) =>
    (await readFileTags(file).catch(() =>
      describeUnread(file))).picture ?? await readFolderCover(path.dirname(file)),
}, onFailure)
