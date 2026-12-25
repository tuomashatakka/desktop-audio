/**
 * A Matroska file with something changed about it.
 *
 * Places in it are counted from where the segment begins, so whatever was in front of
 * something has to stay as long as it was. What is new goes to the end, and what it replaces
 * becomes a gap — unless that was at the end as well, or the file would grow with every edit.
 */
import type { FileHandle } from 'node:fs/promises'
import type { RandomAccess } from '../shared/as-wav'
import { bytesOf, element, fitted, gap, headAt, ID, lengthOf, LONGEST_HEAD, numberIn, partsOf } from './ebml'
import { copyRange } from './rewrite'


/** What a segment is made of, and so what a cluster of unknown length ends at. */
const PARTS: ReadonlySet<number> = new Set([
  ID.seekHead, ID.info, ID.tracks, ID.chapters, ID.cluster, ID.cues, ID.tags, ID.attachments,
])

/** What nothing but the table of contents points at. */
const MOVABLE: ReadonlySet<number> = new Set([ ID.tags, ID.attachments ])

/** One element of a file, by offsets into it. */
interface Element {
  readonly id:    number
  readonly start: number

  /** Where what it holds begins. */
  readonly body: number
  readonly end:  number
}

/** The contents of a file as they are to be: what is new at the end, and what is changed further ahead. */
export class MatroskaFile {
  // What is put where something else was, by where that began. It is as long as that.
  private readonly changed = new Map<number, { readonly bytes: Uint8Array; readonly end: number }>()
  private readonly added: { readonly id: number; readonly bytes: Uint8Array }[] = []

  /** The kinds of which there is nothing left where it was. */
  private readonly replaced = new Set<number>()

  constructor (
    private readonly file: RandomAccess,
    private readonly segment: Element,
    private readonly elements: Element[]
  ) {}

  /**
   * What is at the end and of no use any more need not be there, not even as a gap. What else
   * is written there moves along, or there would be one gap more behind each of them in turn.
   */
  private async cutEnd (): Promise<number> {
    for (;;) {
      const last = this.elements.at(-1)
      if (!last)
        return this.segment.body

      const { id, start, end } = last
      if (id !== ID.gap && !this.changed.delete(start)) {
        if (!MOVABLE.has(id))
          return end
        this.added.unshift({ id, bytes: await this.file.read(start, end - start) })
        this.replaced.add(id)
      }
      this.elements.pop()
    }
  }

  /** Has the table of contents at the beginning say where the new parts are, if it has room for that. */
  private async pointAt (end: number): Promise<void> {
    const at   = this.elements.findIndex(({ id }) =>
      id === ID.seekHead)
    const head = this.elements[at]
    if (!head)
      return

    // What is left after it is meant for this.
    const next = this.elements[at + 1]
    const room = (next?.id === ID.gap ? next.end : head.end) - head.start
    const kept = partsOf(await this.file.read(head.body, head.end - head.body))
      .filter(({ id, body }) =>
        id === ID.seek && !this.replaced.has(numberIn(partsOf(body), ID.seekId) ?? 0))
      .map(({ raw }) =>
        raw)

    let position = end - this.segment.body
    const seeks = this.added.map(({ id, bytes }) => {
      const seek = element(ID.seek, element(ID.seekId, bytesOf(id)), element(ID.seekPosition, bytesOf(position)))
      position += bytes.length
      return seek
    })
    const bytes = fitted(ID.seekHead, [ ...kept, ...seeks ], room) ?? fitted(ID.seekHead, kept, room)
    if (bytes)
      this.changed.set(head.start, { bytes, end: head.start + room })
  }

  /** What all elements of a kind hold together. */
  async bodyOf (id: number): Promise<Uint8Array> {
    const bodies = this.elements.filter(candidate =>
      candidate.id === id).map(({ body, end }) =>
      this.file.read(body, end - body))
    return Buffer.concat(await Promise.all(bodies))
  }

  /** Have `holds` be what there is of a kind; nothing for none of it. */
  replace (id: number, holds: readonly Uint8Array[]): void {
    for (const { start, end } of this.elements.filter(candidate =>
      candidate.id === id))
      this.changed.set(start, { bytes: gap(end - start), end })
    this.replaced.add(id)
    if (holds.length > 0)
      this.added.push({ id, bytes: element(id, ...holds) })
  }

  async dropTitle (): Promise<void> {
    for (const { body, end } of this.elements.filter(({ id }) =>
      id === ID.info))
      this.changed.set(body, { bytes: withoutTitle(await this.file.read(body, end - body)), end })
  }

  async write (to: FileHandle): Promise<void> {
    const { start, body, end: segmentEnd } = this.segment
    const wasOpen                          = headAt(await this.file.read(start, LONGEST_HEAD), 0).isOpen
    const end                              = await this.cutEnd()
    await this.pointAt(end)

    const length = this.added.reduce((sum, { bytes }) =>
      sum + bytes.length, end - body)
    const idSize = bytesOf(ID.segment).length
    await copyRange(this.file, [ 0, start + idSize ], to)
    await to.writeFile(wasOpen
      ? await this.file.read(start + idSize, body - start - idSize)
      : lengthOf(length, body - start - idSize))

    let at = body
    for (const [ from, { bytes, end: until }] of [ ...this.changed ].sort(([ one ], [ other ]) =>
      one - other)) {
      await copyRange(this.file, [ at, from ], to)
      await to.writeFile(bytes)
      at = until
    }
    await copyRange(this.file, [ at, end ], to)
    for (const { bytes } of this.added)
      await to.writeFile(bytes)
    await copyRange(this.file, [ segmentEnd, this.file.size ], to)
  }
}

async function elementAt (file: RandomAccess, start: number, end: number): Promise<Element> {
  const { id, length, isOpen, size } = headAt(await file.read(start, LONGEST_HEAD), 0)
  const body                         = start + size
  if (!isOpen) {
    if (body + length > end)
      throw new Error('the file is damaged')
    return { id, start, body, end: body + length }
  }

  if (id !== ID.cluster && id !== ID.segment)
    throw new Error('the file is damaged')
  if (id === ID.segment)
    return { id, start, body, end }

  let at = body
  while (at < end && !PARTS.has(headAt(await file.read(at, LONGEST_HEAD), 0).id))
    at = (await elementAt(file, at, end)).end
  return { id, start, body, end: at }
}

async function elementsIn (file: RandomAccess, [ start, end ]: readonly [ number, number ]): Promise<Element[]> {
  const elements: Element[] = []
  for (let at = start; at < end; at = elements.at(-1)!.end)
    elements.push(await elementAt(file, at, end))
  return elements
}

/** What the info says without a title, which would be the song's as well. As long as it was. */
const withoutTitle = (info: Uint8Array): Buffer =>
  Buffer.concat(partsOf(info).map(({ id, raw }) =>
    id === ID.title || id === ID.checksum ? gap(raw.length) : raw))

export async function openMatroska (file: RandomAccess): Promise<MatroskaFile> {
  let at      = 0
  let segment = await elementAt(file, at, file.size)
  while (segment.id !== ID.segment) {
    at = segment.end
    if (at >= file.size)
      throw new Error('the file is damaged')
    segment = await elementAt(file, at, file.size)
  }
  return new MatroskaFile(file, segment, await elementsIn(file, [ segment.body, segment.end ]))
}
