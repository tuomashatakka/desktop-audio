/** As much of MP4 as it takes to find the packets of an Apple Lossless track. */
import { nameAt, viewOf } from './random-access'
import type { RandomAccess } from './random-access'


/** From the start of an audio sample entry to the boxes inside it, by QuickTime's version of it. */
const ENTRY_SIZES = [ 36, 52, 72 ]

/** What is in a box, without its header. */
interface Box {
  readonly name:  string
  readonly start: number
  readonly end:   number
}

export interface PacketTable {

  /** The decoder's configuration, as Apple's own describes it. */
  readonly config: DataView

  /** Where each packet is, and how long. */
  readonly offsets: readonly number[]
  readonly sizes:   readonly number[]

  /** How many samples each channel has in all. */
  readonly frames: number
}

async function* boxesIn (file: RandomAccess, { start, end }: Omit<Box, 'name'>): AsyncGenerator<Box> {
  for (let position = start; position + 8 <= end;) {
    const header = await viewOf(file, position, 16)
    const short  = header.getUint32(0)
    // 1 says that the size is a long one, and 0 that this is the last box.
    const size       = short === 1 ? Number(header.getBigUint64(8)) : short || end - position
    const headerSize = short === 1 ? 16 : 8
    if (size < headerSize)
      return

    yield { name: nameAt(header, 4), start: position + headerSize, end: Math.min(position + size, end) }
    position += size
  }
}

/** The first box at the end of `path`. */
async function find (file: RandomAccess, within: Omit<Box, 'name'>, path: readonly string[]): Promise<Box | null> {
  const [ name, ...rest ] = path
  for await (const box of boxesIn(file, within))
    if (box.name === name)
      return rest.length > 0 ? await find(file, box, rest) : box
  return null
}

const contentsOf = async (file: RandomAccess, box: Box | null): Promise<DataView | null> =>
  box && await viewOf(file, box.start, box.end - box.start)

/** The rows of a table that has its length right before it. */
function rowsOf<T> (table: DataView | null, rowSize: number, read: (at: number, table: DataView) => T, countAt = 4): readonly T[] {
  const start = countAt + 4
  return table
    ? Array.from({ length: Math.min(table.getUint32(countAt), Math.floor((table.byteLength - start) / rowSize)) }, (_, i) =>
      read(start + i * rowSize, table))
    : []
}

const readUint32 = (at: number, table: DataView) =>
  table.getUint32(at)

/** The configuration in a track's sample description, if that says it is Apple Lossless. */
async function readConfig (file: RandomAccess, description: Box | null): Promise<DataView | null> {
  if (!description)
    return null

  const entry = description.start + 8
  const head  = await viewOf(file, entry, 18)
  if (nameAt(head, 4) !== 'alac')
    return null

  const inside = { start: entry + (ENTRY_SIZES[head.getUint16(16)] ?? 0), end: description.end }
  const config = await contentsOf(file, await find(file, inside, [ 'alac' ]) ?? await find(file, inside, [ 'wave', 'alac' ]))

  // Behind its own version and flags.
  return config && new DataView(config.buffer, config.byteOffset + 4)
}

/** Packets are kept in chunks, and only the chunks say where they are. */
function placePackets (sizes: readonly number[], chunks: readonly number[], runs: readonly (readonly [ number, number ])[]): readonly number[] {
  const offsets: number[] = []
  let run                 = 0

  for (const [ i, start ] of chunks.entries()) {
    // Each run says how many there are to a chunk, from its first chunk on.
    if (i + 1 === runs[run + 1]?.[0])
      run++

    let offset = start
    for (let left = runs[run]?.[1] ?? 0; left > 0 && offsets.length < sizes.length; left--) {
      offsets.push(offset)
      offset += sizes[offsets.length - 1]!
    }
  }

  return offsets
}

async function readPackets (file: RandomAccess, table: Box, config: DataView): Promise<PacketTable> {
  const read = async (name: string) =>
    await contentsOf(file, await find(file, table, [ name ]))

  const [ sizeTable, runTable, timeTable, nearChunks, farChunks ] =
    await Promise.all([ 'stsz', 'stsc', 'stts', 'stco', 'co64' ].map(read))

  const fixedSize = sizeTable?.getUint32(4)
  const sizes     = fixedSize
    ? Array.from({ length: sizeTable!.getUint32(8) }, () =>
      fixedSize)
    : rowsOf(sizeTable!, 4, readUint32, 8)

  const chunks = nearChunks
    ? rowsOf(nearChunks, 4, readUint32)
    : rowsOf(farChunks!, 8, (at, view) =>
      Number(view.getBigUint64(at)))

  const runs = rowsOf(runTable!, 12, (at, view) =>
    [ view.getUint32(at), view.getUint32(at + 4) ] as const)

  const frames = rowsOf(timeTable!, 8, (at, view) =>
    view.getUint32(at) * view.getUint32(at + 4))
    .reduce((a, b) =>
      a + b, 0)

  return { config, sizes, frames, offsets: placePackets(sizes, chunks, runs) }
}

/** `null` when there is no Apple Lossless in it. */
export async function findAlacPackets (file: RandomAccess): Promise<PacketTable | null> {
  const movie = await find(file, { start: 0, end: file.size }, [ 'moov' ])
  if (!movie)
    return null

  for await (const track of boxesIn(file, movie)) {
    const table  = track.name === 'trak' ? await find(file, track, [ 'mdia', 'minf', 'stbl' ]) : null
    const config = table && await readConfig(file, await find(file, table, [ 'stsd' ]))
    if (config)
      return await readPackets(file, table, config)
  }

  return null
}
