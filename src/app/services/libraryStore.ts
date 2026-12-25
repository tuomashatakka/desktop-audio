/**
 * The library in memory, kept in step with a {@link DataSource}.
 *
 * Framework-free: it owns the track map, listens to the source's events and
 * publishes immutable snapshots. Streams arrive far faster than anyone can read
 * a list, so publishing is throttled — the first rows appear at once, the rest
 * a few times a second.
 */
import { messageOf } from '../../shared/errors'
import type { DataEvent, DataSource, Subscription, DriveReplaced } from '../data/DataSource'
import { isWithinAny, removedRoots } from '../utils/paths'
import { createLatest, createThrottle, runInSlices, runNow, SMALL, STEP } from '../utils/schedule'
import type { Latest, Steps } from '../utils/schedule'
import { createSignal } from '../utils/signal'
import { folderTreeSteps, openFolders, revealFolder, toggleFolder } from './folderTree'
import type { FolderNode, Track, TrackPatch } from './types'


const PUBLISH_INTERVAL_MS = 250

/**
 * How long a removed folder's tracks stay stored, in case that was a mistake.
 * A little longer than the notice offering to undo it is on screen.
 */
const FORGET_AFTER_MS = 12_000

const EMPTY_LIBRARY: LibrarySnapshot = {
  tracks:    [],
  trackById: new Map(),
  folders:   [],
  hydrated:  false,
  scanning:  false,
  scanned:   0,
}

export interface LibrarySnapshot {
  readonly tracks:    readonly Track[]
  readonly trackById: ReadonlyMap<string, Track>
  readonly folders:   readonly FolderNode[]

  /** False until what was stored has been read back; an empty list means nothing before then. */
  readonly hydrated: boolean

  /** Whether a scan is running, and how many files it has been past so far. */
  readonly scanning: boolean
  readonly scanned:  number
}

interface GrownTree {
  readonly folders: readonly FolderNode[]

  /** The tree there was when it began to grow. */
  readonly before: readonly FolderNode[]
}

interface LibraryStoreOptions {
  readonly onError?: (message: string) => void

  /** Only some of what had been on a drive is where that was. `release` lets go of the rest. */
  readonly onDriveReplaced?: (event: DriveReplaced, release: () => void) => void
}

export class LibraryStore {
  private snapshot: LibrarySnapshot = EMPTY_LIBRARY
  private tracks = new Map<string, Track>()

  /** Whether tracks came or went since the last publish, and so did folders. */
  private placesChanged = false

  /** `null` until settings are final; see {@link LibraryStore.setRoots}. */
  /** Whether what is stored was ever asked for. */
  private isLoaded = false

  private roots: readonly string[] | null = null

  /** Folders just removed, and the timers that will forget what was in them. */
  private readonly doomed = new Map<string, ReturnType<typeof setTimeout>>()

  private readonly changed = createSignal()
  private readonly publisher = createThrottle(() =>
    this.publishTracks(), PUBLISH_INTERVAL_MS)

  private readonly planter: Latest<readonly Track[]> = createLatest(async (tracks: readonly Track[], signal) =>
    await this.growTree(tracks, signal), tree =>
    this.plant(tree))

  private readonly subscription: Subscription

  readonly subscribe = this.changed.subscribe

  readonly getSnapshot = (): LibrarySnapshot =>
    this.snapshot

  readonly rescan = (): void => {
    if (this.roots && this.roots.length > 0)
      this.data.scan(this.roots)
  }

  /** Edit tracks: on its way to the disk and on screen at once, and done when the write lands. */
  readonly updateTracks = async (trackIds: readonly string[], patch: TrackPatch, toFile = false): Promise<void> => {
    await Promise.all([ this.data.updateTracks(trackIds, patch, toFile), this.change(trackIds, patch) ])
  }

  /** Replace or clear the cover of tracks: on screen as soon as the library has it. */
  readonly setArtwork = async (trackIds: readonly string[], image: Blob | null, toFile = false): Promise<void> => {
    const { artId, problem } = await this.data.setArtwork(trackIds, image, toFile)

    await this.change(trackIds, { artId: artId ?? undefined })
    if (problem)
      throw new Error(problem)
  }

  readonly toggleFolder = (path: string): void =>
    this.publish({ folders: toggleFolder(this.snapshot.folders, path) })

  readonly revealFolder = (path: string): void => {
    const folders = revealFolder(this.snapshot.folders, path)
    if (folders !== this.snapshot.folders)
      this.publish({ folders })
  }

  constructor (
    private readonly data: DataSource,
    private readonly options: LibraryStoreOptions = {}
  ) {
    this.subscription = data.subscribe(event =>
      this.receive(event))
  }

  private publish (change: Partial<LibrarySnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change }
    this.changed.emit()
  }

  private* changeSteps (trackIds: readonly string[], patch: TrackPatch): Steps<void> {
    for (const [ i, id ] of trackIds.entries()) {
      const track = this.tracks.get(id)
      if (track)
        this.tracks.set(id, { ...track, ...patch })
      if (i % STEP === 0)
        yield
    }
  }

  /** Apply `patch` to the tracks there are, and show it: at once, unless they are very many. */
  private async change (trackIds: readonly string[], patch: TrackPatch): Promise<void> {
    const steps = this.changeSteps(trackIds, patch)
    if (trackIds.length <= SMALL)
      runNow(steps)
    else
      await runInSlices(steps)
    this.publisher.flush()
  }

  private publishTracks (change: Partial<LibrarySnapshot> = {}): void {
    const tracks  = [ ...this.tracks.values() ]
    const isSmall = tracks.length <= SMALL

    // One that is still growing is of tracks there no longer are.
    if (this.placesChanged && isSmall)
      this.planter.cancel()

    const folders = this.placesChanged && isSmall
      ? runNow(this.treeSteps(tracks))
      : this.snapshot.folders

    // A big one follows a moment later, and never at the cost of a frame.
    if (this.placesChanged && !isSmall)
      this.planter.request(tracks)

    this.placesChanged = false
    this.publish({ tracks, folders, trackById: new Map(this.tracks), ...change })
  }

  /** The very first tree opens its roots; every later one opens what was open. */
  private treeSteps (tracks: readonly Track[]): Steps<readonly FolderNode[]> {
    const { folders } = this.snapshot

    return tracks.length > 0
      ? folderTreeSteps(this.roots ?? [], tracks, folders.length > 0 ? openFolders(folders) : null)
      : folderTreeSteps([], [], null)
  }

  private async growTree (tracks: readonly Track[], signal: AbortSignal): Promise<GrownTree> {
    const before = this.snapshot.folders
    return { before, folders: await runInSlices(this.treeSteps(tracks), signal) }
  }

  /** Put a finished tree up — unless someone opened a folder while it was growing. */
  private plant ({ before, folders }: GrownTree): void {
    if (before === this.snapshot.folders)
      this.publish({ folders })
    else
      this.planter.request(this.snapshot.tracks)
  }

  private receive (event: DataEvent): void {
    switch (event.type) {
      case 'hydrate-batch':
        // A scan can overtake the hydrate, and what it says is newer.
        this.merge(event.tracks.filter(track =>
          !this.tracks.has(track.id)))
        this.publisher.request()
        break
      case 'hydrate-done':
        this.discardStrays()
        this.publisher.cancel()
        this.publishTracks({ hydrated: true })
        break
      case 'patch':
        this.merge(event.tracks)
        this.drop(event.removed)
        this.publisher.request()
        break
      case 'scan-start':
        this.publish({ scanning: true, scanned: 0 })
        break
      case 'scan-progress':
        this.publish({ scanned: event.seen })
        break
      case 'scan-done':
        this.publisher.cancel()
        this.publishTracks({ scanning: false, scanned: event.totalCount })
        break
      case 'error':
        this.publish({ scanning: false })
        this.options.onError?.(event.message)
        break
      case 'drive-replaced':
        this.options.onDriveReplaced?.(event, () =>
          this.report(this.data.releaseDrives?.(event.starts) ?? Promise.resolve()))
        break
    }
  }

  /** Whether a track is in a folder that was taken out a moment ago. A scan that was under way may still tell of it. */
  private isDoomed (id: string): boolean {
    return this.doomed.size > 0 && isWithinAny(id, [ ...this.doomed.keys() ]) && !isWithinAny(id, this.roots ?? [])
  }

  private merge (tracks: readonly Track[]): void {
    for (const track of tracks) {
      if (this.isDoomed(track.id))
        continue
      this.placesChanged ||= !this.tracks.has(track.id)
      this.tracks.set(track.id, track)
    }
  }

  private drop (trackIds: readonly string[]): void {
    for (const id of trackIds)
      this.placesChanged = this.tracks.delete(id) || this.placesChanged
  }

  /**
   * Let go of stored tracks no configured folder covers any more, and forget
   * them — unless that is *every* track. Then the folders and the paths are
   * more likely speaking different languages than the user is to have emptied
   * their library, so what is stored stays stored.
   */
  private discardStrays (): void {
    const { roots } = this
    if (!roots || roots.length === 0)
      return

    const strays = [ ...this.tracks.keys() ].filter(id =>
      !isWithinAny(id, roots))
    const isEverything = strays.length === this.tracks.size
    this.drop(strays)

    const forgotten = strays.filter(id =>
      !this.isDoomed(id))
    if (forgotten.length > 0 && !isEverything)
      this.report(this.data.forgetTracks(forgotten))
  }

  private report (work: Promise<unknown>): void {
    work.catch((error: unknown) =>
      this.options.onError?.(messageOf(error)))
  }

  /** Forget what a removed folder held, unless it comes back first. */
  private doom (root: string): void {
    this.doomed.set(root, setTimeout(() => {
      this.doomed.delete(root)
      this.report(this.data.forgetRoots([ root ], this.roots ?? []))
    }, FORGET_AFTER_MS))
  }

  /** Whether `root` was about to be forgotten; it no longer is. */
  private reprieve (root: string): boolean {
    clearTimeout(this.doomed.get(root))
    return this.doomed.delete(root)
  }

  /**
   * The folders the library is made of. The first there are loads what is stored: a scan
   * says nothing of what it finds unchanged. Each call after that lets go of what
   * disappeared and scans what is left.
   */
  setRoots (roots: readonly string[]): void {
    const removed   = removedRoots(this.roots, roots)
    const returning = roots.filter(root =>
      this.reprieve(root))
    const isFirst = this.roots === null
    this.roots    = [ ...roots ]

    // With no folders there is nothing to show, whatever is still stored.
    if (isFirst && roots.length === 0)
      this.publish({ hydrated: true })
    else if (!this.isLoaded && roots.length > 0 || returning.length > 0) {
      this.isLoaded = true
      this.data.load()
    }

    if (removed.length > 0) {
      this.placesChanged = true
      this.planter.cancel()
      this.drop([ ...this.tracks.keys() ].filter(id =>
        isWithinAny(id, removed) && !isWithinAny(id, roots)))
      this.publisher.flush()

      for (const root of removed)
        this.doom(root)
    }

    this.rescan()
  }

  dispose (): void {
    for (const timer of this.doomed.values())
      clearTimeout(timer)
    this.publisher.cancel()
    this.planter.cancel()
    this.subscription.dispose()
    this.changed.clear()
  }
}
