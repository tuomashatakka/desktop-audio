/**
 * The browser data source: folders the user grants access to, IndexedDB behind
 * them, and tags read in a worker.
 *
 * It keeps the same shape as the Electron one on purpose. A root is named by
 * its folder and a track by `<root>/<path inside it>`, so the folder tree, the
 * breadcrumbs and every "is this under that" question work on both without
 * knowing which they are looking at.
 */
import { mayNeedWav } from '../../shared/as-wav'
import { forEachConcurrent } from '../../shared/concurrency'
import { messageOf } from '../../shared/errors'
import type { ArtworkOutcome, TrackAnalysis, TrackPatch } from '../services/types'
import { disposable } from '../utils/events'
import { isWithinAny } from '../utils/paths'
import { createTaskClient } from '../workers/task'
import type { TagRequest, TagResult } from '../workers/tags.worker'
import type {
  DataEvent, DataListener, DataSource, MediaHandle, StoredWaveform, Subscription, TrackDTO, Waveform,
} from './DataSource'
import { FolderCovers } from './webCovers'
import type { CoverFile } from './webCovers'
import { idbDelete, idbGet, idbGetAll, idbSet, idbUpdate } from './idb'
import { canRead, folderFromHandle, pickFolder } from './webFolders'
import type { WebFolder } from './webFolders'


/** Files whose tags are read at once. */
const PARSE_CONCURRENCY = 4

/** Parsed files are announced in groups of this many. */
const PATCH_SIZE = 25

const toWav = createTaskClient<File, Blob | null>(() =>
  new Worker(new URL('../workers/wav.worker.ts', import.meta.url), { type: 'module' }))

const readTags = createTaskClient<TagRequest, TagResult>(() =>
  new Worker(new URL('../workers/tags.worker.ts', import.meta.url), { type: 'module' }))

interface StoredRoot {
  readonly id:     string
  readonly handle: FileSystemDirectoryHandle
}

interface StoredTrack {
  readonly track:    TrackDTO
  readonly modified: number

  /** Which picture beside it is its cover, and as of when; absent if the cover is not from there. */
  readonly beside?: string

  /** Whether somebody chose its cover, or that there be none. That stays. */
  readonly isArtChosen?: boolean
}

/** What a part of a scan has to know of the whole. */
interface Scan {
  readonly signal:   AbortSignal
  readonly announce: (track: TrackDTO) => void
}

export class WebFsDataSource implements DataSource {
  private readonly listeners = new Set<DataListener>()
  private readonly folders = new Map<string, WebFolder>()
  private readonly covers = new Map<string, Promise<string | null>>()

  /** Replaced by each scan, which aborts whatever the last one was doing. */
  private scanning = new AbortController()

  private emit (event: DataEvent): void {
    for (const listener of this.listeners)
      listener(event)
  }

  /** The folder's name, or `Music (2)` when there is a `Music` already. */
  private async uniqueRootId (name: string): Promise<string> {
    const taken = new Set([
      ...this.folders.keys(),
      ...(await idbGetAll<StoredRoot>('roots')).map(root =>
        root.id),
    ])

    let id = name
    for (let n = 2; taken.has(id); n++)
      id = `${name} (${n})`
    return id
  }

  private async openRoot (rootId: string, ask = false): Promise<WebFolder | null> {
    const open = this.folders.get(rootId)
    if (open)
      return open

    const stored = await idbGet<StoredRoot>('roots', rootId)
    if (!stored || !await canRead(stored.handle, ask))
      return null

    const folder = folderFromHandle(stored.handle)
    this.folders.set(rootId, folder)
    return folder
  }

  private async scanRoots (rootIds: readonly string[], signal: AbortSignal): Promise<void> {
    this.emit({ type: 'scan-start' })

    const known = new Map((await idbGetAll<StoredTrack>('tracks')).map(stored =>
      [ stored.track.id, stored ]))
    const seen                = new Set<string>()
    const readRoots: string[] = []
    const patch: TrackDTO[]   = []

    const flush = () => {
      if (!signal.aborted)
        this.emit({ type: 'scan-progress', seen: seen.size })
      if (patch.length > 0)
        this.emit({ type: 'patch', tracks: patch.splice(0), removed: []})
    }

    // What has been stored has to be said, whether or not there is a newer scan by now: that
    // one finds it stored, and says nothing of it.
    const announce = (track: TrackDTO) => {
      patch.push(track)
      if (patch.length >= PATCH_SIZE)
        flush()
    }

    for (const rootId of rootIds) {
      const folder = await this.openRoot(rootId)
      if (!folder)
        continue
      readRoots.push(rootId)

      const covers = new FolderCovers()
      await forEachConcurrent(folder.files(), PARSE_CONCURRENCY, async ([ relativePath, file ]) => {
        const id = `${rootId}/${relativePath}`
        if (signal.aborted || covers.note({ path: id, file }))
          return
        seen.add(id)

        const previous = known.get(id)
        if (previous?.modified === file.lastModified)
          return

        const stored = await this.readFile(id, file)
        known.set(id, stored)
        announce(toListRow(stored.track))
      })

      // Only now is it known what there is in every folder.
      if (!signal.aborted)
        await this.coverTracks(covers, [ ...known.values() ].filter(({ track }) =>
          seen.has(track.id) && isWithinAny(track.id, [ rootId ])), { signal, announce })
    }

    flush()
    if (signal.aborted)
      return

    // A root that could not be opened says nothing about its files.
    const removed = [ ...known.keys() ].filter(id =>
      !seen.has(id) && isWithinAny(id, readRoots))

    if (removed.length > 0) {
      await this.forgetTracks(removed)
      this.emit({ type: 'patch', tracks: [], removed })
    }
    this.emit({ type: 'scan-done', totalCount: seen.size })
  }

  /** Give what has no cover in it the one beside it, or take that away again where it has gone. */
  private async coverTracks (covers: FolderCovers, tracks: readonly StoredTrack[], { signal, announce }: Scan): Promise<void> {
    const artIds  = new Map<CoverFile, Promise<string>>()
    const artIdOf = (cover: CoverFile) => {
      const artId = artIds.get(cover) ?? this.storeArtwork(cover.file)
      artIds.set(cover, artId)
      return artId
    }

    await forEachConcurrent(tracks.filter(takesFolderArt), PARSE_CONCURRENCY, async ({ track: { id }, beside: before }) => {
      const cover  = covers.of(id)
      const beside = cover && `${cover.path}@${cover.file.lastModified}`
      if (signal.aborted || beside === before)
        return

      const artId                       = cover && await artIdOf(cover)
      let next: StoredTrack | undefined
      await idbUpdate<StoredTrack>('tracks', id, current => {
        next = current && takesFolderArt(current)
          ? { ...current, beside, track: { ...current.track, artId }}
          : undefined
        return next
      })
      if (next)
        announce(toListRow(next.track))
    })
  }

  private async readFile (id: string, file: File): Promise<StoredTrack> {
    const { tags, picture } = await readTags({ path: id, file })

    const artId             = picture ? await this.storeArtwork(picture) : undefined

    let next: StoredTrack = {
      track:    { ...tags, id, path: id, size: file.size, artId, addedAt: Date.now() },
      modified: file.lastModified,
    }

    // As it is by now: it may have been listened to since the scan began.
    await idbUpdate<StoredTrack>('tracks', id, stored => {
      next = { ...next, ...stored && kept(stored, next) }
      return next
    })
    return next
  }

  private async change (trackIds: readonly string[], patch: TrackPatch, extra?: Partial<StoredTrack>): Promise<void> {
    await Promise.all(trackIds.map(async trackId =>
      await idbUpdate<StoredTrack>('tracks', trackId, stored =>
        stored && { ...stored, ...extra, track: { ...stored.track, ...patch }})))
  }

  private async storeArtwork (image: Blob): Promise<string> {
    const artId = await contentHash(image)
    await idbSet('artwork', artId, image)
    return artId
  }

  subscribe (listener: DataListener): Subscription {
    this.listeners.add(listener)
    return disposable(() =>
      this.listeners.delete(listener))
  }

  async addRoot (): Promise<string | null> {
    const folder = await pickFolder()
    if (!folder)
      return null

    const id = await this.uniqueRootId(folder.name)
    this.folders.set(id, folder)
    if (folder.handle)
      await idbSet('roots', id, { id, handle: folder.handle } satisfies StoredRoot)
    return id
  }

  /**
   * Renew access to last session's folders. Has to be called from inside a user
   * gesture, which is the only time a browser will ask.
   */
  async resume (): Promise<void> {
    const roots  = await idbGetAll<StoredRoot>('roots')
    const closed = roots.filter(({ id }) =>
      !this.folders.has(id))

    for (const { id } of closed)
      await this.openRoot(id, true)

    if (closed.length > 0)
      this.scan(roots.map(root =>
        root.id))
  }

  load (): void {
    idbGetAll<StoredTrack>('tracks')
      .then(stored =>
        this.emit({ type:   'hydrate-batch',
          tracks: stored.map(({ track }) =>
            toListRow(track)) }))
      .catch((error: unknown) =>
        this.emit({ type: 'error', message: String(error) }))
      .finally(() =>
        this.emit({ type: 'hydrate-done' }))
  }

  scan (rootIds: readonly string[]): void {
    this.scanning.abort()
    this.scanning = new AbortController()

    this.scanRoots(rootIds, this.scanning.signal).catch((error: unknown) =>
      this.emit({ type: 'error', message: messageOf(error) }))
  }

  async forgetRoots (roots: readonly string[], remaining: readonly string[]): Promise<void> {
    const stored = await idbGetAll<StoredTrack>('tracks')

    await idbDelete('roots', roots)
    await this.forgetTracks(stored
      .map(({ track }) =>
        track.id)
      .filter(id =>
        isWithinAny(id, roots) && !isWithinAny(id, remaining)))

    for (const root of roots)
      this.folders.delete(root)
  }

  async forgetTracks (trackIds: readonly string[]): Promise<void> {
    await Promise.all(([ 'tracks', 'waveforms', 'analysis' ] as const).map(store =>
      idbDelete(store, trackIds)))
  }

  /** An object URL over a `File` is a reference to the disk, not a copy of it. */
  async openMedia (trackId: string): Promise<MediaHandle> {
    const [ rootId, ...rest ] = trackId.split('/')
    const folder              = await this.openRoot(rootId ?? '')
    if (!folder)
      throw new Error('this folder needs to be opened again')

    const file = await folder.file(rest.join('/'))
    const url  = URL.createObjectURL(mayNeedWav(file.name) && await toWav(file) || file)
    return { url,
      dispose: () =>
        URL.revokeObjectURL(url) }
  }

  artworkUrl (artId: string): Promise<string | null> {
    const known = this.covers.get(artId)
    if (known)
      return known

    const url = idbGet<Blob>('artwork', artId).then(image =>
      image ? URL.createObjectURL(image) : null)
    this.covers.set(artId, url)
    return url
  }

  async readTrack (trackId: string): Promise<TrackDTO | null> {
    return (await idbGet<StoredTrack>('tracks', trackId))?.track ?? null
  }

  async updateTracks (trackIds: readonly string[], patch: TrackPatch): Promise<void> {
    await this.change(trackIds, patch)
  }

  async setArtwork (trackIds: readonly string[], image: Blob | null): Promise<ArtworkOutcome> {
    const artId = image && await this.storeArtwork(image)
    await this.change(trackIds, { artId: artId ?? undefined }, { isArtChosen: true, beside: undefined })
    return { artId, problem: null }
  }

  async readWaveform (trackId: string): Promise<StoredWaveform | null> {
    // They used to be stored as nothing but their bars.
    const stored = await idbGet<Waveform | Float32Array>('waveforms', trackId) ?? null
    return stored instanceof Float32Array ? { bars: stored, gain: null } : stored
  }

  async saveWaveform (trackId: string, waveform: Waveform): Promise<void> {
    await idbSet('waveforms', trackId, waveform)
  }

  async analyzeTrack (trackId: string): Promise<TrackAnalysis | null> {
    return await idbGet<TrackAnalysis>('analysis', trackId) ?? null
  }

  async saveAnalysis (trackId: string, analysis: TrackAnalysis): Promise<void> {
    await idbSet('analysis', trackId, analysis)
  }
}

async function contentHash (image: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', await image.arrayBuffer())
  return Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, '0')).join('')
}

/** Whether what lies beside a track is its cover: not if it has one, nor if somebody decided that. */
const takesFolderArt = ({ track, beside, isArtChosen }: StoredTrack): boolean =>
  !isArtChosen && (beside !== undefined || !track.artId)

/** What stays of a track whose file has changed: everything no file knows, and its rating unless it says one. */
function kept (stored: StoredTrack, { track }: StoredTrack): Partial<StoredTrack> {
  const { addedAt = track.addedAt, playCount, playedAt, rating, artId } = stored.track
  const { isArtChosen, beside }                                         = stored
  const staysCovered                                                    = isArtChosen || beside !== undefined && !track.artId
  return {
    isArtChosen,
    beside: staysCovered ? beside : undefined,
    track:  { ...track,
      addedAt,
      playCount,
      playedAt,
      rating: track.rating ?? rating,
      artId:  staysCovered ? artId : track.artId },
  }
}

/** List rows leave the lyrics out, exactly as the SQLite reader's do. */
function toListRow ({ lyrics: _, ...track }: TrackDTO): TrackDTO {
  return track
}
