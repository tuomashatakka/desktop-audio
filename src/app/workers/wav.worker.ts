/** Converts, for the browser build, a file the browser cannot play: whole, there being no `media://` to ask for parts of it. */
import { openAsWav } from '../../shared/as-wav'
import { serveTask } from './task'


/** Bytes at a time. */
const PIECE = 1024 ** 2

serveTask<File, Blob | null>(async (file, { signal }) => {
  const wav = await openAsWav(file.name, {
    size: file.size,
    read: async (position, length) =>
      new Uint8Array(await file.slice(position, position + length).arrayBuffer()),
  })
  if (!wav)
    return null

  const pieces: Uint8Array<ArrayBuffer>[] = []
  for (let position = 0; position < wav.size; position += pieces.at(-1)!.length) {
    signal.throwIfAborted()

    const piece = await wav.read(position, PIECE)
    if (piece.length === 0)
      throw new Error('the file ends too early')
    pieces.push(piece)
  }
  return new Blob(pieces, { type: 'audio/wav' })
})
