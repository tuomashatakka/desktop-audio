import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import type { RandomAccess } from '../shared/as-wav'


/** An open file, as what the readers in `shared/as-wav` go by. */
export async function accessTo (handle: FileHandle): Promise<RandomAccess> {
  const { size } = await handle.stat()

  return {
    size,
    read: async (position, length) => {
      const { buffer, bytesRead } = await handle.read(new Uint8Array(length), 0, length, position)
      return buffer.subarray(0, bytesRead)
    },
  }
}

/** All of a file. By way of an open one, for that is heard while it takes. */
export async function readWhole (filePath: string): Promise<Uint8Array> {
  const handle = await open(filePath)
  try {
    const { size, read } = await accessTo(handle)
    return await read(0, size)
  }
  finally {
    await handle.close()
  }
}
