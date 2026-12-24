import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { RandomAccess } from '../../src/shared/as-wav'


/** One of the recordings in `tests/fixtures/audio`. */
export const fixturePath = (name: string): string =>
  path.resolve('tests/fixtures/audio', name)

export const randomAccessTo = (content: Uint8Array): RandomAccess =>
  ({
    size: content.length,
    read: async (position, length) =>
      Uint8Array.from(content.subarray(position, position + length)),
  })

export const openFixture = async (name: string): Promise<RandomAccess> =>
  randomAccessTo(await readFile(fixturePath(name)))
