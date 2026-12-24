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
      this.emit({ type: 'scan-progress', seen: seen.size })
      if (patch.length > 0)
        this.emit({ type: 'patch', tracks: patch.splice(0), removed: []})
    }

    for (const rootId of rootIds) {
      const folder = await this.openRoot(rootId)
      if (!folder)
        continue
      readRoots.push(rootId)

      await forEachConcurrent(folder.files(), PARSE_CONCURRENCY, async ([ relativePath, file ]) => {
        if (signal.aborted)
          return

        const id = `${rootId}/${relativePath}`
        seen.add(id)

        const previous = known.get(id)
        if (previous?.modified === file.lastModified)
          return

        patch.push(await this.readFile(id, file))
        if (patch.length >= PATCH_SIZE)
          flush()
      })
    }

    if (signal.aborted)
      return
    flush()

    // A root that could not be opened says nothing about its files.
    const removed = [ ...known.keys() ].filter(id =>
      !seen.has(id) && isWithinAny(id, readRoots))

    if (removed.length > 0) {
      await this.forgetTracks(removed)
      this.emit({ type: 'patch', tracks: [], removed })
    }
    this.emit({ type: 'scan-done', totalCount: seen.size })
  }

  private async readFile (id: string, file: File): Promise<TrackDTO> {
    const { tags, picture } = await readTags({ path: id, file })

    let track: TrackDTO = {
      ...tags,
      id,
      path: id,
      size: file.size,
      ...picture ? { artId: await this.storeArtwork(picture) } : {},
    }

    // As it is by now: it may have been listened to since the scan began.
    await idbUpdate<StoredTrack>('tracks', id, stored => {
      const { addedAt = Date.now(), playCount, playedAt } = stored?.track ?? {}
      track                                               = { ...track, addedAt, playCount, playedAt }
      return { track, modified: file.lastModified }
    })
    return toListRow(track)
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
    await Promise.all(trackIds.map(async trackId =>
      await idbUpdate<StoredTrack>('tracks', trackId, stored =>
        stored && { ...stored, track: { ...stored.track, ...patch }})))
  }

  async setArtwork (trackIds: readonly string[], image: Blob | null): Promise<ArtworkOutcome> {
    const artId = image && await this.storeArtwork(image)
    await this.updateTracks(trackIds, { artId: artId ?? undefined })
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

/** List rows leave the lyrics out, exactly as the SQLite reader's do. */
function toListRow ({ lyrics: _, ...track }: TrackDTO): TrackDTO {
  return track
}
