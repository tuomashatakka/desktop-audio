/**
 * The Electron data source: SQLite and the scanner on the other side of
 * `window.electronAPI`, audio and covers over `media://`.
 *
 * A track's id is its path, which is what makes both URL forms derivable here
 * without asking the main process anything.
 */
import type { ElectronAPI } from '../../global'
import type { ArtworkOutcome, TrackAnalysis, TrackPatch } from '../services/types'
import { disposable } from '../utils/events'
import { portionsOf } from '../utils/list'
import { noop } from '../utils/noop'
import { runInSlices } from '../utils/schedule'
import type { Steps } from '../utils/schedule'
import type { DataListener, DataSource, MediaHandle, StoredWaveform, Subscription, TrackDTO, Waveform } from './DataSource'


/** One message may name this many tracks; more of them take long enough to pass on to be felt. */
const IDS_AT_ONCE = 5000

/** Files to know about before the first can be played, and then at a time. */
const FIRST_FILES = 8
const MORE_FILES  = 200

export class IpcDataSource implements DataSource {
  private readonly ipc: ElectronAPI

  constructor (ipc: ElectronAPI | undefined = window.electronAPI) {
    if (!ipc)
      throw new Error('IpcDataSource needs the Electron preload bridge')
    this.ipc = ipc
  }

  async addRoot (): Promise<string | null> {
    return await this.ipc.selectDirectory()
  }

  load (): void {
    this.ipc.loadLibrary()
  }

  scan (rootIds: readonly string[]): void {
    this.ipc.scanLibrary(rootIds)
  }

  async forgetRoots (roots: readonly string[], remaining: readonly string[]): Promise<void> {
    if (roots.length > 0)
      await this.ipc.forgetRoots(roots, remaining)
  }

  async forgetTracks (trackIds: readonly string[]): Promise<void> {
    await inPortions(trackIds, async ids =>
      await this.ipc.forgetTracks(ids))
  }

  subscribe (listener: DataListener): Subscription {
    return disposable(this.ipc.onLibraryEvent(listener))
  }

  async openMedia (trackId: string): Promise<MediaHandle> {
    return { url: `media://track/${encodeURIComponent(trackId)}`, dispose: noop }
  }

  artworkUrl (artId: string): string {
    return `media://artwork/${encodeURIComponent(artId)}`
  }

  async* openPaths (paths: readonly string[]): AsyncIterable<readonly TrackDTO[]> {
    const files = await this.ipc.findFiles(paths)

    for (let start = 0, count = FIRST_FILES; start < files.length; start += count, count = MORE_FILES)
      yield await this.ipc.describeFiles(files.slice(start, start + count))
  }

  async readTrack (trackId: string): Promise<TrackDTO | null> {
    return await this.ipc.readTrack(trackId)
  }

  async updateTracks (trackIds: readonly string[], patch: TrackPatch, toFile = false): Promise<void> {
    await inPortions(trackIds, async ids =>
      await this.ipc.updateTracks(ids, patch, toFile))
  }

  async setArtwork (trackIds: readonly string[], image: Blob | null, toFile = false): Promise<ArtworkOutcome> {
    const picture  = image && { mime: image.type, data: new Uint8Array(await image.arrayBuffer()) }
    const outcomes = await inPortions(trackIds, async ids =>
      await this.ipc.setArtwork(ids, picture, toFile))

    return {
      artId:   outcomes[0]?.artId ?? null,
      problem: outcomes.find(({ problem }) =>
        problem !== null)?.problem ?? null,
    }
  }

  async readWaveform (trackId: string): Promise<StoredWaveform | null> {
    const stored = await this.ipc.readWaveform(trackId)

    // Copied out, because a view into the transferred bytes is not guaranteed
    // to start on the four-byte boundary a Float32Array needs.
    return stored && { bars: new Float32Array(stored.bars.slice().buffer), gain: stored.gain }
  }

  async saveWaveform (trackId: string, { bars, gain }: Waveform): Promise<void> {
    await this.ipc.saveWaveform(trackId, { bars: new Uint8Array(bars.buffer, bars.byteOffset, bars.byteLength), gain })
  }

  async analyzeTrack (trackId: string): Promise<TrackAnalysis | null> {
    return await this.ipc.analyzeTrack(trackId)
  }

  async saveAnalysis (trackId: string, analysis: TrackAnalysis): Promise<void> {
    await this.ipc.saveAnalysis(trackId, analysis)
  }
}

/**
 * Send a message for every so many ids. All of them are sent before any is answered:
 * the app may be closed at any moment, and only what has been sent is safe by then.
 */
async function inPortions<T> (trackIds: readonly string[], send: (ids: readonly string[]) => Promise<T>): Promise<readonly T[]> {
  const replies: Promise<T>[] = []

  function* sendAll (): Steps<void> {
    for (const ids of portionsOf(trackIds, IDS_AT_ONCE)) {
      const reply = send(ids)
      reply.catch(noop)
      replies.push(reply)
      yield
    }
  }

  await runInSlices(sendAll())
  // Whatever went wrong with some is no reason not to wait for the rest.
  await Promise.allSettled(replies)
  return await Promise.all(replies)
}
