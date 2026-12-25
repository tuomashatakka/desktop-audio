import type { ElectronAPI } from '../../global'
import type { HostBridge } from './HostBridge'


/** Electron host adapter: a thin pass-through onto the preload bridge. */
export class ElectronHost implements HostBridge {
  private readonly ipc: ElectronAPI

  readonly hasWindowControls = true

  readonly revealFile = (path: string): void =>
    this.ipc.revealFile(path)

  readonly setOnTop = (onTop: boolean): void =>
    this.ipc.setOnTop(onTop)

  readonly pathOf = (file: File): string =>
    this.ipc.pathOf(file)

  readonly onFilesOpened = (listener: (paths: readonly string[]) => void): () => void =>
    this.ipc.onFilesOpened(listener)

  readonly hasGpu = async (): Promise<boolean> =>
    await this.ipc.hasGpu()

  constructor (ipc: ElectronAPI | undefined = window.electronAPI) {
    if (!ipc)
      throw new Error('ElectronHost needs the Electron preload bridge')
    this.ipc = ipc
  }

  minimizeWindow (): void {
    this.ipc.minimizeWindow()
  }

  maximizeWindow (): void {
    this.ipc.maximizeWindow()
  }

  closeWindow (): void {
    this.ipc.closeWindow()
  }

  setWindowSize (width: number, height: number): void {
    this.ipc.setWindowSize(width, height)
  }

  async getMusicDir (): Promise<string | null> {
    return await this.ipc.getMusicDir()
  }

  async getVersion (): Promise<string> {
    return await this.ipc.getVersion()
  }
}
