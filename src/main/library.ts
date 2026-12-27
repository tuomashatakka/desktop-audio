/**
 * The library's background threads, and the IPC surface in front of them.
 *
 * Nothing in here does work: every handler forwards to a worker and relays what
 * comes back. The main process also routes input to the window, so anything
 * slow on this thread is a frozen app however idle the renderer is.
 */
import { access, rename } from 'node:fs/promises'
import path from 'node:path'
import { app, ipcMain } from 'electron'
import type { WebContents } from 'electron'
import type { ArtworkOutcome, TrackAnalysis } from '../app/services/types'
import type { LibraryWorkerData } from '../workers/database'
import { createLock } from '../workers/lock'
import type { WaveformRecord } from '../workers/track-schema'
import { messageOf } from '../shared/errors'
import type { Artwork, MediaSources } from './media-protocol'
import { LOOSE_ART } from '../shared/loose-art'
import { createWorkerClient } from './worker-client'
import type { WorkerName } from './worker-client'


/** The one channel every library event reaches the renderer on. */
const EVENT_CHANNEL = 'library:event'

const DATABASE_FILE = 'library.db'

/** SQLite's own companions, which have to move with the database or not at all. */
const DATABASE_SUFFIXES = [ '-wal', '-shm', '' ] as const

export interface Library {

  /** What `media://` is served from. */
  readonly media: MediaSources

  /** Resolves once nothing is being written any more. */
  readonly settled: () => Promise<void>

  /** Stops the workers. Resolves with whether they have. */
  readonly close: () => Promise<boolean>
}

/**
 * Where the database lives, bringing along the one an older build left loose in
 * the shared application-support folder.
 */
async function resolveDatabasePath (): Promise<string> {
  const target = path.join(app.getPath('userData'), DATABASE_FILE)
  const legacy = path.join(app.getPath('appData'), DATABASE_FILE)

  const exists = async (file: string) =>
    await access(file).then(() =>
      true, () =>
      false)

  if (!await exists(target) && await exists(legacy))
    for (const suffix of DATABASE_SUFFIXES)
      if (await exists(legacy + suffix))
        await rename(legacy + suffix, target + suffix)

  return target
}

/** Where the optional audio-processing-tools analyzer is, if it is installed. */
function analyzerPaths (projectRoot: string): Record<string, string> {
  const resources = app.isPackaged ? process.resourcesPath : app.getAppPath()

  return {
    analyzerRoot: path.join(projectRoot, 'analyzer'),
    pythonPath:   process.platform === 'win32'
      ? path.join(projectRoot, '.venv', 'Scripts', 'python.exe')
      : path.join(projectRoot, '.venv', 'bin', 'python'),
    resolverPath: path.join(resources, 'resources', 'resolve-harmony.py'),
  }
}

async function analyzerWorkerData (): Promise<Record<string, string>> {
  const sibling = path.resolve(app.getAppPath(), '..', 'audio-processing-tools')
  const home    = path.join(app.getPath('home'), 'Documents', 'Projects', 'audio-processing-tools')

  return await access(path.join(sibling, 'analyzer')).then(() =>
    analyzerPaths(sibling), () =>
    analyzerPaths(home))
}

/** Start the library and answer for it over IPC. */
export async function openLibrary (send: (channel: string, event: unknown) => void): Promise<Library> {
  const [ dbPath, analyzer ] = await Promise.all([ resolveDatabasePath(), analyzerWorkerData() ])

  const announce = (event: unknown) =>
    send(EVENT_CHANNEL, event)

  // The same for all of them, one that is started again included.
  const started: LibraryWorkerData = { dbPath, session: Date.now(), opening: createLock() }
  const client                     = (name: WorkerName, extra: Record<string, unknown> = {}) =>
    createWorkerClient(name, {
      workerData: () =>
        ({ ...started, ...extra }),
      onPush: announce,
    })

  const scanner  = client('scanner-worker')
  const reader   = client('db-reader')
  const writer   = client('db-writer')
  const analysis = client('analysis-worker', analyzer)
  const wav      = client('wav-worker')

  const report = (error: unknown) =>
    announce({ type: 'error', message: messageOf(error) })

  const hydrate = async (sender: WebContents) => {
    const relay = (event: unknown) => {
      if (!sender.isDestroyed())
        sender.send(EVENT_CHANNEL, event)
    }

    // The terminal event is sent whatever happened: it is what retires the
    // loading state, and "nothing yet" must never look like "still loading".
    try {
      await reader.call('load', null, relay)
    }
    catch (error) {
      report(error)
    }
    relay({ type: 'hydrate-done' })
  }

  ipcMain.on('library:load', event => {
    void hydrate(event.sender)
  })

  ipcMain.on('library:scan', (_event, roots: readonly string[]) => {
    scanner.call('scan', roots).catch(report)
  })

  ipcMain.handle('library:find-files', (_event, paths: readonly string[]) =>
    scanner.call('find', paths))
  ipcMain.handle('library:describe-files', (_event, files: readonly string[]) =>
    scanner.call('describe', files))
  ipcMain.handle('library:track', (_event, trackId: string) =>
    reader.call('track', trackId))
  ipcMain.handle('library:waveform', (_event, trackId: string) =>
    reader.call('waveform', trackId))
  ipcMain.handle('library:save-waveform', (_event, trackId: string, waveform: WaveformRecord) =>
    writer.call('save-waveform', { trackId, ...waveform }))
  ipcMain.handle('library:update-tracks', (_event, trackIds: readonly string[], patch: Record<string, unknown>, toFile: boolean) =>
    writer.call('update-tracks', { trackIds, patch, toFile }))
  ipcMain.handle('library:set-artwork', (_event, trackIds: readonly string[], picture: Artwork | null, toFile: boolean) =>
    writer.call<ArtworkOutcome>('set-artwork', { trackIds, picture, toFile }))
  ipcMain.handle('library:forget-roots', (_event, roots: readonly string[], remaining: readonly string[]) =>
    writer.call('forget-roots', { roots, remaining }))
  ipcMain.handle('library:forget-tracks', (_event, trackIds: readonly string[]) =>
    writer.call('forget-tracks', trackIds))
  ipcMain.handle('library:release-drives', (_event, starts: readonly string[]) =>
    scanner.call('release-drives', starts))
  ipcMain.handle('library:analysis', (_event, trackId: string) =>
    analysis.call<TrackAnalysis | null>('analyze', { trackId, path: trackId }))
  ipcMain.handle('library:save-analysis', (_event, trackId: string, result: TrackAnalysis) =>
    analysis.call('save', { trackId, analysis: result }))

  return {
    media: {
      wav,
      readArtwork: artId =>
        artId.startsWith(LOOSE_ART)
          ? scanner.call<Artwork | null>('cover', artId.slice(LOOSE_ART.length))
          : reader.call<Artwork | null>('artwork', artId),
    },
    // Reading can be dropped; what is being written cannot.
    settled: writer.settled,
    close:   async () => {
      // The analyzer and ffmpeg are processes of their own, which outlive a worker that is
      // merely terminated.
      const stopped = await Promise.all([
        scanner.terminate(), reader.terminate(), writer.terminate(), wav.finish('stop'), analysis.finish('stop'),
      ])
      return stopped.every(Boolean)
    },
  }
}
