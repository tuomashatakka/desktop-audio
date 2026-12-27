/**
 * Renderer preload — the curated bridge between the page and the main process.
 *
 * Exposes one `electronAPI` object; its type is declared once in `global.d.ts`.
 * Audio and artwork are not here: those load over `media://` (see
 * `main/media-protocol.ts`) without crossing this bridge at all.
 */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ElectronAPI } from './global'


const api: ElectronAPI = {
  // Library. `load` and `scan` answer through `onLibraryEvent`, not by returning.
  loadLibrary: () =>
    ipcRenderer.send('library:load'),
  scanLibrary: roots =>
    ipcRenderer.send('library:scan', roots),
  onLibraryEvent: listener => {
    const handler = (_event: unknown, event: Parameters<typeof listener>[0]) =>
      listener(event)

    ipcRenderer.on('library:event', handler)
    return () => {
      ipcRenderer.removeListener('library:event', handler)
    }
  },

  findFiles: paths =>
    ipcRenderer.invoke('library:find-files', paths),
  describeFiles: files =>
    ipcRenderer.invoke('library:describe-files', files),
  readTrack: trackId =>
    ipcRenderer.invoke('library:track', trackId),
  updateTracks: (trackIds, patch, toFile) =>
    ipcRenderer.invoke('library:update-tracks', trackIds, patch, toFile),
  setArtwork: (trackIds, picture, toFile) =>
    ipcRenderer.invoke('library:set-artwork', trackIds, picture, toFile),
  forgetRoots: (roots, remaining) =>
    ipcRenderer.invoke('library:forget-roots', roots, remaining),
  forgetTracks: trackIds =>
    ipcRenderer.invoke('library:forget-tracks', trackIds),
  releaseDrives: starts =>
    ipcRenderer.invoke('library:release-drives', starts),
  readWaveform: trackId =>
    ipcRenderer.invoke('library:waveform', trackId),
  saveWaveform: (trackId, waveform) =>
    ipcRenderer.invoke('library:save-waveform', trackId, waveform),
  analyzeTrack: trackId =>
    ipcRenderer.invoke('library:analysis', trackId),
  saveAnalysis: (trackId, analysis) =>
    ipcRenderer.invoke('library:save-analysis', trackId, analysis),

  // Files
  selectDirectory: () =>
    ipcRenderer.invoke('file:select'),
  getMusicDir: () =>
    ipcRenderer.invoke('file:music-dir'),
  revealFile: filePath =>
    ipcRenderer.send('file:reveal', filePath),
  pathOf: file =>
    webUtils.getPathForFile(file),
  onFilesOpened: listener => {
    const take = async () => {
      const paths = await ipcRenderer.invoke('files:take') as readonly string[]
      if (paths.length > 0)
        listener(paths)
    }

    ipcRenderer.on('files:opened', take)
    void take()
    return () => {
      ipcRenderer.removeListener('files:opened', take)
    }
  },

  // Window
  minimizeWindow: () =>
    ipcRenderer.send('window:minimize'),
  maximizeWindow: () =>
    ipcRenderer.send('window:maximize'),
  closeWindow: () =>
    ipcRenderer.send('window:close'),
  isMaximized: () =>
    ipcRenderer.invoke('window:is-maximized'),
  setWindowSize: (width, height) =>
    ipcRenderer.send('window:set-size', width, height),
  setOnTop: onTop =>
    ipcRenderer.send('window:set-on-top', onTop),

  getVersion: () =>
    ipcRenderer.invoke('app:version'),
  hasGpu: () =>
    ipcRenderer.invoke('app:has-gpu'),
}

contextBridge.exposeInMainWorld('electronAPI', api)
