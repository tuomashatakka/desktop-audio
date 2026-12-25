/**
 * What Matroska is made of: elements within elements, each with a number for what it is, how
 * long it is, and that much of whatever it holds.
 */

export const ID = {
  header:          0x1a45dfa3,
  segment:         0x18538067,
  seekHead:        0x114d9b74,
  seek:            0x4dbb,
  seekId:          0x53ab,
  seekPosition:    0x53ac,
  info:            0x1549a966,
  title:           0x7ba9,
  tracks:          0x1654ae6b,
  chapters:        0x1043a770,
  cluster:         0x1f43b675,
  cues:            0x1c53bb6b,
  tags:            0x1254c367,
  tag:             0x7373,
  targets:         0x63c0,
  targetTypeValue: 0x68ca,
  simpleTag:       0x67c8,
  tagName:         0x45a3,
  tagString:       0x4487,
  attachments:     0x1941a469,
  attachedFile:    0x61a7,
  fileName:        0x466e,
  fileMimeType:    0x4660,
  fileData:        0x465c,
  fileUid:         0x46ae,
  gap:             0xec,
  checksum:        0xbf,
} as const

/** The longest that what an element is and how long it is can be. */
export const LONGEST_HEAD = 12

/** What a length is written with where there is no telling how much it may have to grow. */
const WIDEST = 8

export interface Head {
  readonly id:     number
  readonly length: number

  /** Whether whoever wrote it did not know its length, and left that open. */
  readonly isOpen: boolean

  /** How long the head itself is. */
  readonly size: number
}

/** An element that is in memory. */
export interface Part {
  readonly id:   number
  readonly raw:  Uint8Array
  readonly body: Uint8Array
}

function numberAt (bytes: Uint8Array, at: number, isId: boolean) {
  const width = Math.clz32(bytes[at] ?? 0) - 23
  if (width > WIDEST || at + width > bytes.length)
    throw new Error('the file is damaged')

  const first = isId ? bytes[at]! : bytes[at]! & 0xff >> width
  const value = bytes.subarray(at + 1, at + width).reduce((sum, byte) =>
    sum * 256 + byte, first)
  return { width, value, isOpen: value === 2 ** (7 * width) - 1 }
}

export function headAt (bytes: Uint8Array, at: number): Head {
  const { width, value: id }                          = numberAt(bytes, at, true)
  const { width: lengthWidth, value: length, isOpen } = numberAt(bytes, at + width, false)
  return { id, length, isOpen, size: width + lengthWidth }
}

export function partsOf (bytes: Uint8Array): Part[] {
  const parts: Part[] = []
  for (let at = 0; at < bytes.length;) {
    const { id, length, size } = headAt(bytes, at)
    const end                  = at + size + length
    if (end > bytes.length)
      throw new Error('the file is damaged')

    parts.push({ id, raw: bytes.subarray(at, end), body: bytes.subarray(at + size, end) })
    at = end
  }
  return parts
}

/** Big-endian, in as few bytes as it takes. */
export function bytesOf (value: number | bigint): Buffer {
  const hex = value.toString(16)
  return Buffer.from(hex.padStart(hex.length + hex.length % 2, '0'), 'hex')
}

/** How wide it is, is told by the first bit that is set. All the others being so has a meaning of its own. */
export function lengthOf (length: number, atLeast = 1): Buffer {
  let width = atLeast
  while (length >= 2 ** (7 * width) - 1)
    width++
  return bytesOf(1n << BigInt(7 * width) | BigInt(length)).subarray(-width)
}

export function element (id: number, ...holds: readonly (Uint8Array | string)[]): Buffer {
  const body = Buffer.concat(holds.map(part =>
    typeof part === 'string' ? Buffer.from(part) : part))
  return Buffer.concat([ bytesOf(id), lengthOf(body.length), body ])
}

/** Nothing, for so many bytes. There is none of just one. */
export function gap (size: number): Buffer {
  if (size === 0)
    return Buffer.alloc(0)

  const head = size - 2 < 127 ? lengthOf(size - 2) : lengthOf(size - 1 - WIDEST, WIDEST)
  return Buffer.concat([ bytesOf(ID.gap), head, Buffer.alloc(size - 1 - head.length) ])
}

/** An element with nothing behind it, of exactly that size altogether; `null` if it is larger. */
export function fitted (id: number, holds: readonly Uint8Array[], size: number): Buffer | null {
  const whole = element(id, ...holds)
  const left  = size - whole.length
  if (left < 0)
    return null
  if (left !== 1)
    return Buffer.concat([ whole, gap(left) ])

  // Its length takes up the odd byte.
  const body = Buffer.concat(holds)
  return Buffer.concat([ bytesOf(id), lengthOf(body.length, lengthOf(body.length).length + 1), body ])
}

export const textOf = (parts: readonly Part[], id: number): string =>
  Buffer.from(parts.find(part =>
    part.id === id)?.body ?? []).toString()
    .replace(/\0+$/, '')

export const numberIn = (parts: readonly Part[], id: number): number | undefined => {
  const body = parts.find(part =>
    part.id === id)?.body
  return body && Buffer.from(body).readUIntBE(0, body.length)
}
