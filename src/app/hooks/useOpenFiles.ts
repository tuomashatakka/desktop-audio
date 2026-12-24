import { useCallback, useEffect } from 'react'
import { messageOf } from '../../shared/errors'
import { usePlaybackEngine } from '../contexts'
import { useData, useHost } from '../data'
import { notify } from '../services/notices'


/**
 * Plays files by their path, whether or not they are in the library. They do not join
 * it by that.
 *
 * The first of them starts at once, and a folder's others are added as they are read —
 * for as long as it is still what is being played.
 */
export function useOpenFiles (): (paths: readonly string[]) => void {
  const data   = useData()
  const engine = usePlaybackEngine()

  return useCallback(paths => {
    const open = async () => {
      let firstId: string | null = null

      for await (const tracks of data.openPaths?.(paths) ?? [])
        if (firstId === null) {
          firstId = tracks[0]?.id ?? null
          engine.playQueue(tracks)
        }
        else if (engine.getState().queue.some(({ id }) =>
          id === firstId))
          engine.enqueue(tracks)
        else
          return

      if (firstId === null)
        throw new Error('There is nothing in there to play')
    }

    open().catch((error: unknown) =>
      notify({ tone: 'error', message: messageOf(error) }))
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
