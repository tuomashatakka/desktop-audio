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
import { createArtworkStore, parseDataUrl } from './artwork-store'
import { forEachConcurrent } from '../shared/concurrency'
import { lazyLibrary, transaction } from './database'
import { readFileTags } from './file-tags'
import type { FileTags } from './file-tags'
import { walkAudioFiles } from './library-walk'
import { messageOf, push, serve } from './rpc'
import { isAudioFile } from '../shared/audio-files'
import { LOOSE_ART } from '../shared/loose-art'
import {
  dtoToParams, hasLegacyArtwork, LEGACY_ARTWORK_COLUMN, LIST_COLUMN_NAMES, MTIME_COLUMN,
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

const library = lazyLibrary((workerData as { dbPath: string }).dbPath)

/** Every scan running or waiting to, so a newer request can cut them short. */
const active = new Set<AbortController>()

/** Scans queue behind each other; an aborted one leaves the queue at once. */
let queue: Promise<unknown> = Promise.resolve()

const watchers = new Map<string, FSWatcher>()

/** Folders something changed in since the last rescan. */
const dirtyFolders = new Set<string>()

let rescanTimer: ReturnType<typeof setTimeout> | null = null

interface KnownFile {
  readonly mtimeMs: number
  readonly addedAt: number | null
}

interface ParsedFile extends FileTags {
  readonly path:    string
  readonly size:    number
  readonly mtimeMs: number
}

const log = (message: string) =>
  console.log(`ⓘ [scanner] ${message}`)

/** Let queued messages in between two long synchronous stretches. */
const breathe = async (): Promise<void> =>
  await new Promise(resolve =>
    setImmediate(resolve))

function isWithin (child: string, folder: string): boolean {
  return child === folder || child.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep)
}

/** Every stored file under `roots`, with what decides whether it is stale. */
function knownFiles (roots: readonly string[]): Map<string, KnownFile> {
  const scope = rootScopeClause(roots)
  const rows  = library()
    .prepare(`SELECT path, ${MTIME_COLUMN} AS mtimeMs, added_at AS addedAt FROM tracks WHERE ${scope.sql}`)
    .all(...scope.params) as unknown as (KnownFile & { path: string })[]

  return new Map(rows.map(({ path: file, ...known }) =>
    [ file, known ]))
}

/** Write a batch, one transaction for the lot, and return it as list rows. */
function store (batch: readonly ParsedFile[], known: ReadonlyMap<string, KnownFile>): Record<string, unknown>[] {
  const db      = library()
  const artwork = createArtworkStore(db)
  const upsert  = db.prepare(upsertSql())
  const now     = Date.now()

  return transaction(db, () =>
    batch.map(({ path: file, size, mtimeMs, tags, picture }) => {
      const params = dtoToParams({
        ...tags,
        id:      file,
        path:    file,
        size,
        artId:   picture ? artwork.put(picture) : null,
        addedAt: known.get(file)?.addedAt ?? now,
      }, TRACK_COLUMN_NAMES)

      upsert.run({ ...params, [MTIME_COLUMN]: mtimeMs })
      return rowToListDto(params)
    }))
}

function forget (files: readonly string[]): void {
  library().prepare('DELETE FROM tracks WHERE path IN (SELECT value FROM json_each(?))')
    .run(JSON.stringify(files))
  createArtworkStore(library()).prune()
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

/** Everything found on this pass that the database did not already say. */
async function parseChanges (
  files: AsyncIterable<string>,
  known: ReadonlyMap<string, KnownFile>,
  signal: AbortSignal
): Promise<ReadonlySet<string>> {
  const seen                 = new Set<string>()
  const parsed: ParsedFile[] = []
  let lastFlush               = Date.now()

  const flush = () => {
    lastFlush = Date.now()
    push({ type: 'scan-progress', seen: seen.size })
    if (parsed.length > 0)
      push({ type: 'patch', tracks: store(parsed.splice(0), known), removed: []})
  }

  await forEachConcurrent(files, PARSE_CONCURRENCY, async file => {
    // Two roots can overlap, and then both walks find the same file.
    if (signal.aborted || seen.has(file))
      return
    seen.add(file)

    try {
      const { mtimeMs, size } = await stat(file)

      // Rounded, because older builds stored the fraction and SQLite's INTEGER
      // affinity keeps it — an exact comparison would re-parse, and so
      // overwrite, every tag the user had edited.
      const previous = known.get(file)?.mtimeMs
      if (previous === undefined || Math.round(previous) !== Math.round(mtimeMs))
        parsed.push({ path: file, size, mtimeMs: Math.round(mtimeMs), ...await readFileTags(file) })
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

async function scanFolders (roots: readonly string[], signal: AbortSignal): Promise<void> {
  const startedAt = Date.now()
  push({ type: 'scan-start' })

  await moveLegacyArtwork(signal)

  const known = knownFiles(roots)
  const walk  = walkAudioFiles(roots, signal)
  const seen  = await parseChanges(walk.files, known, signal)

  if (signal.aborted)
    return

  // Only a file whose folder was actually read can be missing from it.
  const removed = [ ...known.keys() ].filter(file =>
    !seen.has(file) && !walk.unreadable.some(folder =>
      isWithin(file, folder)))

  if (removed.length > 0) {
    forget(removed)
    push({ type: 'patch', tracks: [], removed })
  }

  log(`scanned ${seen.size} files · ${removed.length} removed · ${walk.unreadable.length} unreadable folders · ${Date.now() - startedAt}ms`)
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
async function existingFolder (folder: string): Promise<string | null> {
  const root = [ ...watchers.keys() ].find(candidate =>
    isWithin(folder, candidate))

  for (let candidate = folder; root && isWithin(candidate, root); candidate = path.dirname(candidate))
    try {
      await access(candidate)
      return candidate
    }
    catch {
      // Deleted, so the change belongs to whatever contained it.
    }

  return null
}

async function rescanDirty (): Promise<void> {
  const changed = await Promise.all([ ...dirtyFolders ].map(existingFolder))
  dirtyFolders.clear()

  const folders = [ ...new Set(changed.filter(folder =>
    folder !== null)) ]
  const topmost = folders.filter(folder =>
    !folders.some(other =>
      other !== folder && isWithin(folder, other)))

  if (topmost.length > 0)
    await enqueueScan(topmost)
}

/** Whether a changed name could matter: audio, or something that may be a folder. */
function isRelevant (name: string): boolean {
  return isAudioFile(path.basename(name)) || !path.extname(name)
}

function noticeChange (root: string, name: string | null): void {
  if (name !== null && !isRelevant(name))
    return

  dirtyFolders.add(name === null ? root : path.dirname(path.join(root, name)))

  if (rescanTimer)
    clearTimeout(rescanTimer)
  rescanTimer = setTimeout(() => {
    void rescanDirty()
  }, WATCH_DEBOUNCE_MS)
}

/** Watch exactly `roots` — dropping watchers for folders no longer configured. */
function watchFolders (roots: readonly string[]): void {
  for (const [ root, watcher ] of watchers)
    if (!roots.includes(root)) {
      watcher.close()
      watchers.delete(root)
    }

  for (const root of roots) {
    if (watchers.has(root))
      continue

    // A folder that cannot be watched — missing, on a network share, past the
    // system's watch limit — is still scanned on launch and on request.
    const stop = (error: unknown) => {
      log(`not watching ${root} — ${messageOf(error)}`)
      watchers.get(root)?.close()
      watchers.delete(root)
    }

    try {
      const watcher = watch(root, { recursive: true }, (_event, name) =>
        noticeChange(root, name))
      watchers.set(root, watcher.on('error', stop))
    }
    catch (error) {
      stop(error)
    }
  }
}

/** The audio files behind a path: itself, or all of a folder in order. Nothing, if there is nothing there. */
async function audioFilesAt (location: string): Promise<readonly string[]> {
  const stats = await stat(location).catch(() =>
    null)
  if (!stats?.isDirectory())
    return stats && isAudioFile(path.basename(location)) ? [ location ] : []

  const files: string[] = []
  for await (const file of walkAudioFiles([ location ], new AbortController().signal).files)
    files.push(file)
  return files.sort(NATURAL_ORDER.compare)
}

/** A file from outside the library, as if it were in it. Nothing of it is stored. */
async function describeLoose (file: string): Promise<Record<string, unknown>> {
  const [{ size }, { tags, picture }] = await Promise.all([ stat(file), readFileTags(file) ])
  return { ...tags, id: file, path: file, size, artId: picture ? LOOSE_ART + file : undefined }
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

    await enqueueScan(roots)
    watchFolders(roots)
  },

  // In two steps, because the first is quick and the second takes a while for a big folder.
  find: async (paths: readonly string[]) =>
    (await Promise.all(paths.map(audioFilesAt))).flat(),
  describe: describeFiles,

  cover: async (file: string) =>
    (await readFileTags(file)).picture,
})
