/**
 * Folders as a browser can hand them over.
 *
 * Chromium grants a durable directory handle; everything else only offers a
 * one-off list of files through `<input webkitdirectory>`. Both come out of
 * here as a {@link WebFolder}: something that can be walked, and asked for one
 * file by its path.
 */
import { isAudioFile } from '../../shared/audio-files'
import { isCoverFile } from '../../shared/cover-files'
import { isNamed } from '../utils/errors'


export interface WebFolder {
  readonly name: string

  /** Present only when the folder can be reopened in a later session. */
  readonly handle?: FileSystemDirectoryHandle

  /** Every audio file and whatever may be a cover, by path relative to the folder. */
  readonly files: () => AsyncIterable<readonly [path: string, file: File]>
  readonly file:  (path: string) => Promise<File>
}

type DirectoryPicker = (options?: { mode?: 'read' }) => Promise<FileSystemDirectoryHandle>

type PermissionedHandle = FileSystemDirectoryHandle & {
  readonly queryPermission?:   (descriptor: { mode: 'read' }) => Promise<PermissionState>
  readonly requestPermission?: (descriptor: { mode: 'read' }) => Promise<PermissionState>
}

const isOfInterest = (name: string): boolean =>
  isAudioFile(name) || isCoverFile(name)

const directoryPicker = () =>
  (window as unknown as { showDirectoryPicker?: DirectoryPicker }).showDirectoryPicker

async function* walk (directory: FileSystemDirectoryHandle, prefix = ''): AsyncGenerator<readonly [string, File]> {
  for await (const [ name, entry ] of directory.entries())
    if (entry.kind === 'directory')
      yield* walk(entry as FileSystemDirectoryHandle, `${prefix}${name}/`)
    else if (isOfInterest(name))
      yield [ prefix + name, await (entry as FileSystemFileHandle).getFile() ]
}

export function folderFromHandle (handle: FileSystemDirectoryHandle): WebFolder {
  return {
    name:  handle.name,
    handle,
    files: () =>
      walk(handle),
    file: async path => {
      const segments = path.split('/')
      const fileName = segments.pop() ?? ''

      let directory = handle
      for (const segment of segments)
        directory = await directory.getDirectoryHandle(segment)

      return await (await directory.getFileHandle(fileName)).getFile()
    },
  }
}

/** `webkitRelativePath` leads with the picked folder's own name. */
function folderFromFiles (picked: readonly File[]): WebFolder {
  const byPath = new Map(picked
    .filter(file =>
      isOfInterest(file.name))
    .map(file =>
      [ file.webkitRelativePath.split('/').slice(1)
        .join('/') || file.name, file ]))

  return {
    name:  picked[0]?.webkitRelativePath.split('/')[0] || 'Library',
    files: async function* () {
      yield* byPath
    },
    file: async path => {
      const file = byPath.get(path)
      if (!file)
        throw new Error(`${path} is no longer available`)
      return file
    },
  }
}

function pickWithInput (): Promise<WebFolder | null> {
  return new Promise(resolve => {
    const input           = document.createElement('input')
    input.type            = 'file'
    input.multiple        = true
    input.webkitdirectory = true
    input.hidden          = true

    const settle = () => {
      const files = Array.from(input.files ?? [])
      input.remove()
      resolve(files.length > 0 ? folderFromFiles(files) : null)
    }

    input.addEventListener('change', settle)
    input.addEventListener('cancel', settle)
    document.body.append(input)
    input.click()
  })
}

/** Ask for a folder; `null` when the user changes their mind. */
export async function pickFolder (): Promise<WebFolder | null> {
  const pick = directoryPicker()
  if (!pick)
    return await pickWithInput()

  try {
    return folderFromHandle(await pick.call(window, { mode: 'read' }))
  }
  catch (error) {
    if (isNamed(error, 'AbortError'))
      return null
    throw error
  }
}

/**
 * Whether a stored handle may be read. A browser forgets the grant between
 * visits, and only shows the prompt to renew it in answer to a click — hence
 * `ask`, which is only worth passing from inside one.
 */
export async function canRead (handle: FileSystemDirectoryHandle, ask = false): Promise<boolean> {
  const { queryPermission, requestPermission } = handle as PermissionedHandle
  const request                                = ask ? requestPermission : queryPermission

  return !request || await request.call(handle, { mode: 'read' }) === 'granted'
}
