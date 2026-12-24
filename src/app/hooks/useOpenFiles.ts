import { useCallback, useEffect } from 'react'
import { usePlaybackEngine } from '../contexts'
import { useData, useHost } from '../data'
import { notify } from '../services/notices'


/** Plays files by their path, whether or not they are in the library. They do not join it by that. */
export function useOpenFiles (): (paths: readonly string[]) => void {
  const data   = useData()
  const engine = usePlaybackEngine()

  return useCallback(paths => {
    const open = async () => {
      const tracks = await data.openPaths?.(paths) ?? []
      if (tracks.length === 0)
        throw new Error('There is nothing in there to play')
      engine.playQueue(tracks)
    }

    open().catch((error: unknown) =>
      notify({ tone: 'error', message: error instanceof Error ? error.message : String(error) }))
  }, [ data, engine ])
}

/** Plays what is opened with the app from outside of it. */
export function useOpenedFiles (): void {
  const { onFilesOpened } = useHost()
  const openFiles         = useOpenFiles()

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Subscribes to the system handing over files.
  useEffect(() =>
    onFilesOpened?.(openFiles), [ onFilesOpened, openFiles ])
}
