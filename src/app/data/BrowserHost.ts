import { noop } from '../utils/noop'
import type { HostBridge } from './HostBridge'


/**
 * Browser host adapter for non-Electron environments.
 *
 * A null object: a tab has no window chrome to drive, and a page may not resize
 * its own viewport. `hasWindowControls` is what the titlebar reads to leave the
 * dead buttons out rather than offering three that do nothing.
 */
export class BrowserHost implements HostBridge {
  readonly hasWindowControls = false
  readonly minimizeWindow = noop
  readonly maximizeWindow = noop
  readonly closeWindow = noop
  readonly setWindowSize = noop

  /** A page cannot know where anyone keeps their music. */
  readonly getMusicDir = async (): Promise<null> =>
    null

  readonly getVersion = async (): Promise<string> =>
    __APP_VERSION__
}
