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
