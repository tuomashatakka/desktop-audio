/**
 * A folder dropped anywhere on the window joins the library.
 *
 * Every other drop from outside is refused rather than ignored: the browser's
 * own answer to a stray file is to navigate to it.
 */
import { useEffect } from 'react'
import { useSettings } from '../contexts'
import { useHost } from '../data'
import { notify } from '../services/notices'
import { basename } from '../utils/paths'
import { listenAll } from '../utils/events'


/** Real folders among what was dropped, as paths. */
function droppedFolders (transfer: DataTransfer, pathOf: (file: File) => string): readonly string[] {
  return Array.from(transfer.items).flatMap(item => {
    const file = item.getAsFile()
    return item.webkitGetAsEntry()?.isDirectory && file ? [ pathOf(file) ] : []
  })
}

const isFromOutside = (transfer: DataTransfer | null): transfer is DataTransfer =>
  transfer?.types.includes('Files') ?? false

export function useFolderDrop (): void {
  const { pathOf }         = useHost()
  const { addLibraryPath } = useSettings()

  // eslint-disable-next-line react-strict/prefer-no-use-effect -- Binds drag listeners on `window`, where a drop with no target of its own ends up.
  useEffect(() => {
    const drops = listenAll(window, {
      dragover: event => {
        const { dataTransfer } = event as DragEvent
        if (!isFromOutside(dataTransfer))
          return

        event.preventDefault()
        dataTransfer.dropEffect = pathOf ? 'copy' : 'none'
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
      },
    })

    return () =>
      drops.dispose()
  }, [ pathOf, addLibraryPath ])
}
