/**
 * Decodes, for `media://`, the files Chromium cannot play by itself.
 *
 * On a thread of its own because it is the one every sample passes through on its way
 * to being heard: a scan or a long query must not be able to make it late.
 */
import { open } from 'node:fs/promises'
import { openAsWav } from '../shared/as-wav'
import type { RandomAccess } from '../shared/as-wav'
import { needsFfmpeg } from '../shared/audio-files'
import { decodeExternally, stopDecoding } from './external-decoder'
import { accessTo } from './file-access'
import { serve, Transfer } from './rpc'


/** What the page is reading at the moment. */
const files = new Map<number, OpenFile>()

let nextId = 0

interface OpenFile {
  readonly wav:   RandomAccess
  readonly close: () => Promise<void>
}

interface ReadRequest {
  readonly id:       number
  readonly position: number
  readonly length:   number
}

async function decode (filePath: string): Promise<OpenFile | null> {
  if (needsFfmpeg(filePath)) {
    const { handle, release } = await decodeExternally(filePath)
    return { wav: await accessTo(handle), close: release }
  }

  const handle = await open(filePath)
  const close  = async () =>
    await handle.close()

  try {
    const wav = await openAsWav(filePath, await accessTo(handle))
    if (wav)
      return { wav, close }
  }
  catch (error) {
    await close()
    throw error
  }

  await close()
  return null
}

/** `null` for a file that is best left as it is — or would be, if only it could be decoded. */
async function openWav (filePath: string): Promise<{ id: number; size: number } | null> {
  const file = await decode(filePath).catch(() =>
    null)
  if (!file)
    return null

  const id = nextId++
  files.set(id, file)
  return { id, size: file.wav.size }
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
    await file?.close()
  },

  stop: stopDecoding,
})
