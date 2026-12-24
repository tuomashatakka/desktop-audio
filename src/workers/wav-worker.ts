/**
 * Decodes, for `media://`, the files Chromium cannot play by itself.
 *
 * On a thread of its own because it is the one every sample passes through on its way
 * to being heard: a scan or a long query must not be able to make it late.
 */
import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { openAsWav } from '../shared/as-wav'
import type { RandomAccess } from '../shared/as-wav'
import { serve, Transfer } from './rpc'


/** What the page is reading at the moment. */
const files = new Map<number, OpenFile>()

let nextId = 0

interface OpenFile {
  readonly handle: FileHandle
  readonly wav:    RandomAccess
}

interface ReadRequest {
  readonly id:       number
  readonly position: number
  readonly length:   number
}

async function openWav (filePath: string): Promise<{ id: number; size: number } | null> {
  const handle = await open(filePath)

  try {
    const { size } = await handle.stat()
    const wav      = await openAsWav(filePath, {
      size,
      read: async (position, length) => {
        const { buffer, bytesRead } = await handle.read(new Uint8Array(length), 0, length, position)
        return buffer.subarray(0, bytesRead)
      },
    })

    if (wav) {
      const id = nextId++
      files.set(id, { handle, wav })
      return { id, size: wav.size }
    }
  }
  catch {
    // Damaged, or a kind there is no decoder for: the page gets the file as it is.
  }

  await handle.close()
  return null
}

serve({
  open: openWav,

  read: async ({ id, position, length }: ReadRequest) => {
    const bytes = await files.get(id)?.wav.read(position, length) ?? new Uint8Array()
    return new Transfer(bytes, [ bytes.buffer ])
  },

  close: async (id: number) => {
    const file = files.get(id)
    files.delete(id)
    await file?.handle.close()
  },
})
