/**
 * The Electron data source: SQLite and the scanner on the other side of
 * `window.electronAPI`, audio and covers over `media://`.
 *
 * A track's id is its path, which is what makes both URL forms derivable here
 * without asking the main process anything.
 */
import type { ElectronAPI } from '../../global'
import type { TrackAnalysis, TrackPatch } from '../services/types'
import { disposable } from '../utils/events'
import { noop } from '../utils/noop'
import type { DataListener, DataSource, MediaHandle, Subscription, TrackDTO } from './DataSource'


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
    if (trackIds.length > 0)
      await this.ipc.forgetTracks(trackIds)
  }

  subscribe (listener: DataListener): Subscription {
    return disposable(this.ipc.onLibraryEvent(listener))
  }

  async openMedia (trackId: string): Promise<MediaHandle> {
    return { url: `media://track/${encodeURIComponent(trackId)}`, dispose: noop }
  }

  artworkUrl (artId: string): string {
    return `media://artwork/${artId}`
  }

  async readTrack (trackId: string): Promise<TrackDTO | null> {
    return await this.ipc.readTrack(trackId)
  }

  async updateTrack (trackId: string, patch: TrackPatch, toFile = false): Promise<void> {
    await this.ipc.updateTrack(trackId, patch, toFile)
  }

  async setArtwork (trackId: string, image: Blob | null, toFile = false): Promise<string | null> {
    return await this.ipc.setArtwork(trackId, image && {
      mime: image.type,
      data: new Uint8Array(await image.arrayBuffer()),
    }, toFile)
  }

  async readWaveform (trackId: string): Promise<Float32Array | null> {
    const bytes = await this.ipc.readWaveform(trackId)

    // Copied out, because a view into the transferred bytes is not guaranteed
    // to start on the four-byte boundary a Float32Array needs.
    return bytes ? new Float32Array(bytes.slice().buffer) : null
  }

  async saveWaveform (trackId: string, bars: Float32Array): Promise<void> {
    await this.ipc.saveWaveform(trackId, new Uint8Array(bars.buffer, bars.byteOffset, bars.byteLength))
  }

  async analyzeTrack (trackId: string): Promise<TrackAnalysis | null> {
    return await this.ipc.analyzeTrack(trackId)
  }

  async saveAnalysis (trackId: string, analysis: TrackAnalysis): Promise<void> {
    await this.ipc.saveAnalysis(trackId, analysis)
  }
}
