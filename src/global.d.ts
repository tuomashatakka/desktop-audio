import type { DataEvent } from './app/data/DataSource'
import type { ArtworkOutcome, TrackAnalysis, TrackDTO, TrackPatch } from './app/services/types'
import type { WaveformRecord } from './workers/track-schema'


/** An image as it crosses the bridge: raw bytes and what they are. */
interface PictureBytes {
  readonly mime: string
  readonly data: Uint8Array
}

/** What `src/preload.ts` exposes. The one description of the bridge. */
interface ElectronAPI {
  readonly loadLibrary:    () => void
  readonly scanLibrary:    (roots: readonly string[]) => void
  readonly onLibraryEvent: (listener: (event: DataEvent) => void) => () => void

  /** The audio files among some paths, and in them where they are folders. */
  readonly findFiles: (paths: readonly string[]) => Promise<readonly string[]>

  /** Files as tracks, whether or not they are in the library. */
  readonly describeFiles: (files: readonly string[]) => Promise<readonly TrackDTO[]>

  /** One whole row, lyrics included; list rows leave the heavy columns out. */
  readonly readTrack: (trackId: string) => Promise<TrackDTO | null>

  /** `toFile` writes the edit into the audio file as well as the library. */
  readonly updateTracks: (trackIds: readonly string[], patch: TrackPatch, toFile: boolean) => Promise<void>

  /** Replace or clear one cover; resolves to the id it is now loaded by. */
  readonly setArtwork:   (trackIds: readonly string[], picture: PictureBytes | null, toFile: boolean) => Promise<ArtworkOutcome>
  readonly forgetRoots:  (roots: readonly string[], remaining: readonly string[]) => Promise<void>
  readonly forgetTracks: (trackIds: readonly string[]) => Promise<void>

  /** Folders where drives had begun, and are not to be waited for any longer. */
  readonly releaseDrives: (starts: readonly string[]) => Promise<void>
  readonly readWaveform:  (trackId: string) => Promise<WaveformRecord | null>
  readonly saveWaveform:  (trackId: string, waveform: WaveformRecord) => Promise<void>

  /** `null` when no external analyzer is installed on this machine. */
  readonly analyzeTrack: (trackId: string) => Promise<TrackAnalysis | null>
  readonly saveAnalysis: (trackId: string, analysis: TrackAnalysis) => Promise<void>

  readonly selectDirectory: () => Promise<string | null>
  readonly getMusicDir:     () => Promise<string | null>
  readonly revealFile:      (path: string) => void

  /** The path behind a dropped `File`; the page itself cannot see one. */
  readonly pathOf: (file: File) => string

  /** Hears of files opened with the app, those from before it listened included. */
  readonly onFilesOpened: (listener: (paths: readonly string[]) => void) => () => void

  readonly minimizeWindow: () => void
  readonly maximizeWindow: () => void
  readonly closeWindow:    () => void
  readonly isMaximized:    () => Promise<boolean>
  readonly setWindowSize:  (width: number, height: number) => void
  readonly setOnTop:       (onTop: boolean) => void
  readonly getVersion:     () => Promise<string>
  readonly hasGpu:         () => Promise<boolean>
}

declare global {

  /* Which device it plays through: Chromium's, and not in TypeScript's own description yet. */
  interface AudioContext {
    setSinkId (deviceId: string): Promise<void>
  }

  interface AudioContextOptions {
    sinkId?: string
  }

  interface Window {

    /** Absent in the browser build, hence the optional chaining everywhere. */
    electronAPI?: ElectronAPI
  }
}

export type { ElectronAPI, PictureBytes }
