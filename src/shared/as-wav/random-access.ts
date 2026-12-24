/** Something that can be read from anywhere: a file on disk, a `File`, or a file made up on the fly. */
export interface RandomAccess {
  readonly size: number

  /** Up to `length` bytes, in memory the caller may keep. Fewer only means to ask again; none, that it has ended. */
  readonly read: (position: number, length: number) => Promise<Uint8Array<ArrayBuffer>>
}

/** A piece of a file's structure. Shorter than asked for where the file ends. */
export async function viewOf (file: RandomAccess, position: number, length: number): Promise<DataView> {
  const { buffer, byteOffset, byteLength } = await file.read(position, length)
  return new DataView(buffer, byteOffset, byteLength)
}

/** The four letters that name a chunk, a box or a codec. */
export const nameAt = (view: DataView, offset: number): string =>
  String.fromCharCode(...Array.from({ length: 4 }, (_, i) =>
    view.getUint8(offset + i)))
