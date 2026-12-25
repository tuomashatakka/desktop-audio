/**
 * Tags in an AIFF file, which are those of an MP3 in a chunk of their own.
 *
 * What writes them for an MP3 knows nothing of AIFF, so it is given an MP3: the tags
 * there are, with a moment of silence behind them. What comes of that goes back into the
 * AIFF.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { chunksOf } from '../shared/as-wav/aiff'
import type { RandomAccess } from '../shared/as-wav'
import { beginsWith, copyRange, rewrite } from './rewrite'


const TAG_CHUNK = 'ID3 '

/** What the audio is, and the audio. */
const ESSENTIAL = [ 'COMM', 'SSND' ]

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

/** Writes to `output` what is in `file`, with `edit` made to its tags. */
async function copyEdited (file: RandomAccess, output: FileHandle, edit: (filePath: string) => Promise<void>): Promise<void> {
  const chunks = await Array.fromAsync(chunksOf(file))
  const old    = chunks.find(({ name }) =>
    name === TAG_CHUNK)
  const kept = chunks.filter(chunk =>
    chunk !== old)

  // What is not all there, or not one of these at all, is not to be written over.
  const isWhole = ESSENTIAL.every(name =>
    kept.some(chunk =>
      chunk.name === name)) && kept.every(({ start, length }) =>
    start + length <= file.size)
  if (!isWhole)
    throw new Error('the file is damaged')

  const tag  = await editTag(old ? await file.read(old.start, old.length) : new Uint8Array(), edit)
  const size = [ ...kept, tag ].reduce((sum, { length }) =>
    sum + 8 + padded(length), 4)

  await output.writeFile(Buffer.concat([ chunkHeader('FORM', size), await file.read(8, 4) ]))
  for (const chunk of kept) {
    await output.writeFile(chunkHeader(chunk.name, chunk.length))
    await copyRange(file, [ chunk.start, chunk.start + chunk.length ], output)
    await output.writeFile(Buffer.alloc(chunk.length % 2))
  }
  await output.writeFile(Buffer.concat([ chunkHeader(TAG_CHUNK, tag.length), tag, Buffer.alloc(tag.length % 2) ]))
}

/** Whether a file is an AIFF, whatever it is called. */
export const isAiff = async (filePath: string): Promise<boolean> =>
  await beginsWith(filePath, /^FORM[^]{4}AIF[FC]$/, 12)

/** @param edit Changes the tags of the file it is given, which is an MP3. */
export async function editAiffTags (filePath: string, edit: (filePath: string) => Promise<void>): Promise<void> {
  await rewrite(filePath, async (file, output) =>
    await copyEdited(file, output, edit))
}
