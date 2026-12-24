/**
 * A folder dropped anywhere on the window joins the library, a playlist file becomes
 * a playlist, and music is played.
 *
 * Every other drop from outside is refused rather than ignored: the browser's
 * own answer to a stray file is to navigate to it.
 */
import { useEffect } from 'react'
import { isAudioFile } from '../../shared/audio-files'
import { useSettings } from '../contexts'
import { useHost } from '../data'
import { notify } from '../services/notices'
import { basename } from '../utils/paths'
import { listenAll } from '../utils/events'
import { useOpenFiles } from './useOpenFiles'
import { usePlaylistFiles } from './usePlaylistFiles'


/** Real folders among what was dropped, as paths. */
function droppedFolders (transfer: DataTransfer, pathOf: (file: File) => string): readonly string[] {
  return Array.from(transfer.items).flatMap(item => {
    const file = item.getAsFile()
    return item.webkitGetAsEntry()?.isDirectory && file ? [ pathOf(file) ] : []
  })
}

const isFromOutside = (transfer: DataTransfer | null): transfer is DataTransfer =>
  transfer?.types.includes('Files') ?? false

export function useFileDrop (): void {
  const { pathOf }          = useHost()
  const { addLibraryPath }  = useSettings()
  const { importPlaylists } = usePlaylistFiles()
  const openFiles           = useOpenFiles()

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Binds drag listeners on `window`, where a drop with no target of its own ends up.
  useEffect(() => {
    const drops = listenAll(window, {
      dragover: event => {
        const { dataTransfer } = event as DragEvent
        if (!isFromOutside(dataTransfer))
          return

        event.preventDefault()
        dataTransfer.dropEffect = 'copy'
      },
      drop: event => {
        const { dataTransfer } = event as DragEvent
        if (!isFromOutside(dataTransfer))
          return

        event.preventDefault()
        for (const folder of pathOf ? droppedFolders(dataTransfer, pathOf) : []) {
          addLibraryPath(folder)
          notify({ message: `Added ${basename(folder)} to the library` })
        }

        const files = Array.from(dataTransfer.files)
        void importPlaylists(files)

        const music = files.filter(({ name }) =>
          isAudioFile(name))
        if (pathOf && music.length > 0)
          openFiles(music.map(pathOf))
      },
    })

    return () =>
      drops.dispose()
  }, [ pathOf, addLibraryPath, importPlaylists, openFiles ])
}
