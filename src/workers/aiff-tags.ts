/**
 * Tags in an AIFF file, which are those of an MP3 in a chunk of their own.
 *
 * What writes them for an MP3 knows nothing of AIFF, so it is given an MP3: the tags
 * there are, with a moment of silence behind them. What comes of that goes back into the
 * AIFF. As with every other format the audio is copied as it is into a new file, which
 * then takes the place of the old one, so that being interrupted costs nothing.
 */
import { mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chunksOf } from '../shared/as-wav/aiff'
import type { Chunk } from '../shared/as-wav/aiff'
import type { RandomAccess } from '../shared/as-wav'
import { accessTo } from './file-access'


/** What a file goes by that is not there until it is complete. */
const UNFINISHED = '.desktop-audio-tmp'

const TAG_CHUNK = 'ID3 '

/** Bytes to copy at a time. */
const PORTION = 1024 ** 2

/** A few frames of an MP3 with nothing in it. */
const FRAME_SIZE = 417
const SILENCE    = Buffer.concat(Array.from({ length: 4 }, () =>
  Buffer.concat([ Buffer.of(0xff, 0xfb, 0x90, 0x00), Buffer.alloc(FRAME_SIZE - 4) ])))

/** `name`, how long it is, and room for nothing else. */
function chunkHeader (name: string, length: number): Buffer {
  const header = Buffer.alloc(8, name, 'latin1')
  header.writeUInt32BE(length, 4)
  return header
}

/** Chunks are padded to an even length, which theirs does not count. */
const padded = (length: number): number =>
  length + length % 2

/** Has `edit` change some tags, on their own. */
async function editTag (tag: Uint8Array, edit: (filePath: string) => Promise<void>): Promise<Buffer> {
  const folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-'))
  const file   = path.join(folder, 'tags.mp3')

  try {
    await writeFile(file, Buffer.concat([ tag, SILENCE ]))
    await edit(file)

    const edited = await readFile(file)
    return edited.subarray(0, edited.length - SILENCE.length)
  }
  finally {
    await rm(folder, { recursive: true, force: true })
  }
}

async function copy (from: RandomAccess, { start, length }: Omit<Chunk, 'name'>, to: FileHandle): Promise<void> {
  for (let copied = 0; copied < length;) {
    const portion = await from.read(start + copied, Math.min(PORTION, length - copied))
    if (portion.length === 0)
      throw new Error('the file ends too early')

    await to.writeFile(portion)
    copied += portion.length
  }
}

/** @param edit Changes the tags of the file it is given, which is an MP3. */
export async function editAiffTags (filePath: string, edit: (filePath: string) => Promise<void>): Promise<void> {
  const unfinished = filePath + UNFINISHED
  const handle     = await open(filePath)

  try {
    const { mode } = await handle.stat()
    const file     = await accessTo(handle)
    const chunks   = await Array.fromAsync(chunksOf(file))
    const old      = chunks.find(({ name }) =>
      name === TAG_CHUNK)
    const kept = chunks.filter(chunk =>
      chunk !== old)

    if (kept.some(({ start, length }) =>
      start + length > file.size))
      throw new Error('the file is damaged')

    const tag  = await editTag(old ? await file.read(old.start, old.length) : new Uint8Array(), edit)
    const size = [ ...kept, tag ].reduce((sum, { length }) =>
      sum + 8 + padded(length), 4)

    const output = await open(unfinished, 'w', mode)
    try {
      await output.writeFile(Buffer.concat([ chunkHeader('FORM', size), await file.read(8, 4) ]))
      for (const chunk of kept) {
        await output.writeFile(chunkHeader(chunk.name, chunk.length))
        await copy(file, chunk, output)
        await output.writeFile(Buffer.alloc(chunk.length % 2))
      }
      await output.writeFile(Buffer.concat([ chunkHeader(TAG_CHUNK, tag.length), tag, Buffer.alloc(tag.length % 2) ]))
      await output.sync()
    }
    finally {
      await output.close()
    }
  }
  catch (error) {
    await rm(unfinished, { force: true })
    throw error
  }
  finally {
    await handle.close()
  }

  await rename(unfinished, filePath)
}
