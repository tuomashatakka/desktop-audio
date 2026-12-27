/**
 * Data access abstraction.
 *
 * `DataSource` describes everything the renderer needs to manage library
 * roots, scan for tracks, and read/write track data. Implementations exist
 * for Electron (IPC + SQLite, see {@link IpcDataSource}) and the browser
 * (File System Access API + IndexedDB, see {@link WebFsDataSource}). Host
 * concerns (window controls, revealing a file) live separately on
 * {@link HostBridge}.
 */
import type { ArtworkOutcome, TrackAnalysis, TrackDTO, TrackPatch } from '../services/types'
import type { Subscription } from '../utils/events'


/** Top-level scannable folder registered by the user. */
export interface LibraryRoot {
  readonly id:    string
  readonly label: string
}

/**
 * Everything a source says about the library, as it happens.
 *
 * `hydrate-*` replays what was already stored. After that, `patch` is the only
 * thing that changes the library: a scan reports the *differences* it found,
 * and so does a file the watcher noticed on its own. An unchanged folder
 * produces no patch at all.
 */
export interface DriveReplaced {
  readonly type: 'drive-replaced'

  /** Where there had been a drive, and only some of what was on it is there now. */
  readonly folder:  string
  readonly missing: number

  /** What to pass to {@link DataSource.releaseDrives} if it is not coming back. */
  readonly starts: readonly string[]
}

export type DataEvent =
  | { readonly type: 'hydrate-batch'; readonly tracks: readonly TrackDTO[] } |
  { readonly type: 'hydrate-done' } |
  { readonly type: 'patch'; readonly tracks: readonly TrackDTO[]; readonly removed: readonly string[] } |
  { readonly type: 'scan-start' } |
  { readonly type: 'scan-progress'; readonly seen: number } |
  { readonly type: 'scan-done'; readonly totalCount: number } |
  { readonly type: 'error'; readonly message: string } |
  DriveReplaced

/** Subscriber for {@link DataEvent}s. Subscribe via {@link DataSource.subscribe}. */
export type DataListener = (event: DataEvent) => void

/** What decoding a track from end to end finds out about it. */
export interface Waveform {

  /** Loudness over time, 0–1, for the seek bar. */
  readonly bars: Float32Array

  /** Decibels that bring it to the level every track is evened out to. */
  readonly gain: number
}

/** One measured before gains were, has everything but that. */
export type StoredWaveform = Pick<Waveform, 'bars'> & { readonly gain: number | null }

/** A URL a media element can load, and the release of whatever backs it. */
export interface MediaHandle extends Subscription {
  readonly url: string
}

/** See module docstring. */
export interface DataSource {
  readonly addRoot: () => Promise<string | null>

  /** Fire-and-forget: what they find arrives as events. */
  readonly load: () => void
  readonly scan: (rootIds: readonly string[]) => void

  /**
   * Discard every persisted track under `roots` — folders the user removed —
   * except under any of `remaining`, which can be nested inside them.
   *
   * Phrased as "forget these roots" rather than "keep only the configured
   * ones" on purpose: the caller passes the roots it just saw *disappear*, so
   * an empty list is a no-op. The inverse phrasing reads current settings,
   * which hydrate asynchronously, and would wipe the library if it lost that
   * race.
   */
  readonly forgetRoots: (roots: readonly string[], remaining: readonly string[]) => Promise<void>

  /**
   * Discard an explicit set of tracks — the reconciliation half of
   * {@link DataSource.forgetRoots}. Named ids rather than "everything outside
   * the configured roots", so no hydration ordering can widen it.
   */
  readonly forgetTracks: (trackIds: readonly string[]) => Promise<void>

  /** Take it that drives are not coming back, for a source that knows of any: see {@link DriveReplaced}. */
  readonly releaseDrives?: (starts: readonly string[]) => Promise<void>

  /** Dispose the returned handle to unsubscribe — safe to call more than once. */
  readonly subscribe: (listener: DataListener) => Subscription

  /**
   * A URL to play a track from. Always a stream or a file reference, never the
   * file's contents: playback starts on the first few kilobytes.
   */
  readonly openMedia: (trackId: string) => Promise<MediaHandle>

  /**
   * The URL of a cover, from the `artId` a track names. Synchronous where the
   * host can address artwork directly, so an `<img>` needs no second render.
   */
  readonly artworkUrl: (artId: string) => string | Promise<string | null>

  /**
   * The tracks behind files, or folders of them, a few at a time — for a source that
   * can get at any path. One that is not in the library does not join it, and has no
   * row to read.
   */
  readonly openPaths?: (paths: readonly string[]) => AsyncIterable<readonly TrackDTO[]>

  /** One whole row, including what list rows leave out — lyrics above all. */
  readonly readTrack: (trackId: string) => Promise<TrackDTO | null>

  /**
   * Store an edit of some tracks. `toFile` asks for it in the audio files too,
   * which a source with no way to write files is free to ignore; if one cannot be
   * written this rejects, with the edit stored all the same.
   */
  readonly updateTracks: (trackIds: readonly string[], patch: TrackPatch, toFile?: boolean) => Promise<void>

  /** Replace or clear the cover of some tracks. */
  readonly setArtwork: (trackIds: readonly string[], image: Blob | null, toFile?: boolean) => Promise<ArtworkOutcome>

  /** What was measured of a file, if it has ever been. */
  readonly readWaveform: (trackId: string) => Promise<StoredWaveform | null>
  readonly saveWaveform: (trackId: string, waveform: Waveform) => Promise<void>

  /** The stored harmony analysis, or a fresh one from the host's own analyzer. */
  readonly analyzeTrack: (trackId: string) => Promise<TrackAnalysis | null>
  readonly saveAnalysis: (trackId: string, analysis: TrackAnalysis) => Promise<void>
}

export type { Subscription, TrackDTO, TrackPatch }
