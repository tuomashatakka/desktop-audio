/**
 * Platform/host integration surface.
 *
 * What depends on the embedding shell rather than on data: window chrome,
 * revealing a file, picking a folder. Media keys and the OS "now playing"
 * panel are *not* here — `navigator.mediaSession` covers both on every
 * platform. Data access lives on {@link DataSource}.
 */

/** See module docstring. */
export interface HostBridge {

  /** Whether a window exists for the titlebar's controls to act on. */
  readonly hasWindowControls: boolean

  minimizeWindow (): void
  maximizeWindow (): void
  closeWindow (): void

  /** Resize the window's content area (matches `window.innerWidth/innerHeight`). */
  setWindowSize (width: number, height: number): void

  /** Keep the window above every other, or no longer; absent where there is none to keep. */
  readonly setOnTop?: (onTop: boolean) => void

  /** Show a file in the system's file manager; absent where there is none. */
  readonly revealFile?: (path: string) => void

  /** The folders behind a drop, for hosts that can see where a file lives. */
  readonly pathOf?: (file: File) => string

  /** Hears of files opened with the app from outside of it; returns how to stop. */
  readonly onFilesOpened?: (listener: (paths: readonly string[]) => void) => () => void

  /** Whether a graphics card draws the window, or the processor has to; absent where nobody can tell. */
  readonly hasGpu?: () => Promise<boolean>

  getMusicDir (): Promise<string | null>
  getVersion (): Promise<string>
}
