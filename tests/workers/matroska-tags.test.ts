import { copyFile, mkdtemp, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseFile } from 'music-metadata/node'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { element, fitted, gap, headAt, ID, lengthOf, numberIn, partsOf } from '../../src/workers/ebml'
import { readFileTags } from '../../src/workers/file-tags'
import { writePicture, writeTags } from '../../src/workers/tag-writer'
import { COVER } from '../helpers/audioFiles'
import { fixturePath } from '../helpers/randomAccess'


const EVERYTHING = {
  title:       'Jóga',
  artist:      'Björk',
  album:       'Homogenic',
  albumArtist: 'Björk & Co',
  year:        1997,
  genre:       'Electronic, Art Pop',
  trackNumber: 2,
  trackTotal:  10,
  discNumber:  1,
  discTotal:   3,
  bpm:         87,
  rating:      4,
  composer:    'Björk, Sjón',
  comment:     'A note',
  lyrics:      'All these accidents\nthat happen',
  publisher:   'One Little Indian',
  copyright:   '1997',
  isrc:        'GBAAA9700001',
  encodedBy:   'Somebody',
  language:    'eng',
  mood:        'Vast',
  grouping:    'Iceland',
}

/** An unknown length, eight bytes wide. */
const OPEN = Buffer.from('01ffffffffffffff', 'hex')

let folder: string
let file: string

/** The segment of a file, and what is in it, with where each of that is as the file itself counts. */
async function segmentOf (location: string) {
  const bytes         = await readFile(location)
  const [ , segment ] = partsOf(bytes)
  let at         = 0
  const elements = partsOf(segment!.body).map(part => {
    const placed = { ...part, at }
    at += part.raw.length
    return placed
  })
  return { bytes,
    elements,
    of: (id: number) =>
      elements.filter(part =>
        part.id === id) }
}

/** What is wherever the contents of a file and its index say that something is. */
async function pointedAt (location: string) {
  const { elements, of } = await segmentOf(location)
  const idAt             = (position: number | undefined) =>
    elements.find(({ at }) =>
      at === position)?.id
  const seeks = of(ID.seekHead).flatMap(({ body }) =>
    partsOf(body).filter(({ id }) =>
      id === ID.seek)
      .map(seek => {
        const parts = partsOf(seek.body)
        return { says: numberIn(parts, ID.seekId), is: idAt(numberIn(parts, ID.seekPosition)) }
      }))
  // CuePoint, CueTrackPositions, CueClusterPosition.
  const cues = of(ID.cues).flatMap(({ body }) =>
    partsOf(body))
    .flatMap(({ body }) =>
      partsOf(body).filter(({ id }) =>
        id === 0xb7))
    .map(({ body }) =>
      idAt(numberIn(partsOf(body), 0xf1)))
  return { seeks, cues }
}

const audioOf = async (location: string) =>
  (await segmentOf(location)).of(ID.cluster).map(({ raw }) =>
    Buffer.from(raw).toString('base64'))

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-webm-'))
  file   = path.join(folder, 'song.webm')
  await copyFile(fixturePath('opus.webm'), file)
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('lengths', () => {
  it('are read as they were written, however large, and in as few bytes as asked for', () => {
    for (const [ length, atLeast, width ] of [[ 0, 1, 1 ], [ 126, 1, 1 ], [ 127, 1, 2 ], [ 5, 3, 3 ], [ 2 ** 28, 1, 5 ], [ 5 * 1024 ** 3, 8, 8 ]] as const) {
      const written = lengthOf(length, atLeast)
      expect(written).toHaveLength(width)
      expect(headAt(Buffer.concat([ Buffer.of(0xec), written ]), 0)).toEqual({ id: 0xec, length, isOpen: false, size: 1 + width })
    }
    expect(headAt(Buffer.concat([ Buffer.of(0xec), OPEN ]), 0).isOpen).toBe(true)
  })

  it('can be made up for by a gap, but for a single byte', () => {
    for (const size of [ 0, 2, 3, 127, 128, 129, 130, 500, 20_000 ]) {
      expect(gap(size)).toHaveLength(size)
      expect(partsOf(gap(size))).toHaveLength(size === 0 ? 0 : 1)
    }

    const holds = [ Buffer.alloc(100) ]
    for (const room of [ 106, 107, 108, 400 ])
      expect(fitted(ID.tags, holds, room), `in ${room}`).toHaveLength(room)
    expect(partsOf(fitted(ID.tags, holds, 106)!)[0]?.body).toHaveLength(100)
    expect(fitted(ID.tags, holds, 104)).toBeNull()
  })
})

describe('tags in a webm', () => {
  it('come back as they were written, field for field, with the cover', async () => {
    await writeTags(file, EVERYTHING)
    await writePicture(file, { mime: 'image/png', data: COVER })

    const { tags, picture } = await readFileTags(file)
    expect(tags).toMatchObject(EVERYTHING)
    expect(picture).toEqual({ mime: 'image/png', data: new Uint8Array(COVER) })
    expect(tags.duration).toBeCloseTo((await readFileTags(fixturePath('opus.webm'))).tags.duration, 1)
  })

  it('leave the audio as it was, and have everything where the file says it is', async () => {
    const audio = await audioOf(file)
    for (const title of [ 'One', 'x'.repeat(300), 'Three' ]) {
      await writeTags(file, { title, album: 'Homogenic' })
      await writePicture(file, { mime: 'image/png', data: COVER })

      expect(await audioOf(file)).toEqual(audio)

      const { seeks, cues } = await pointedAt(file)
      expect(cues).toEqual([ ID.cluster ])
      expect(seeks.map(({ says }) =>
        says)).toEqual(expect.arrayContaining([ ID.info, ID.tracks, ID.cues, ID.tags, ID.attachments ]))
      for (const { says, is } of seeks)
        expect(is).toBe(says)
    }
  })

  it('leave alone whatever the edit does not mention, and clear what it clears', async () => {
    await writeTags(file, EVERYTHING)
    await writePicture(file, { mime: 'image/jpeg', data: COVER })
    await writeTags(file, { title: 'Bachelorette', genre: undefined, album: null })

    const { tags, picture } = await readFileTags(file)
    expect(tags).toMatchObject({ title: 'Bachelorette', artist: 'Björk', lyrics: EVERYTHING.lyrics, rating: 4 })
    expect(tags).not.toHaveProperty('genre')
    expect(tags.album).toBe(path.basename(folder))
    expect(picture?.mime).toBe('image/jpeg')

    // What it said of itself before any of this.
    const { native } = await parseFile(file)
    expect(native.matroska).toContainEqual({ id: 'track:ENCODER', value: 'Lavc libopus' })

    await writePicture(file, null)
    expect((await readFileTags(file)).picture).toBeNull()
  })

  it('do not make the file grow with every edit', async () => {
    await writeTags(file, { title: 'One' })
    await writePicture(file, { mime: 'image/png', data: COVER })
    await writeTags(file, { title: 'Two' })

    const { size } = await stat(file)
    for (const title of [ 'Six', 'Ten' ]) {
      await writePicture(file, { mime: 'image/png', data: COVER })
      await writeTags(file, { title })
    }
    expect((await stat(file)).size).toBeLessThanOrEqual(size + COVER.length + 100)
  })

  it('take the place of a title that is not among them', async () => {
    const { bytes, elements } = await segmentOf(file)
    const titled              = elements.map(({ id, body, raw }) =>
      id === ID.info ? element(id, element(0xbf, 'CRC!'), body, element(ID.title, 'What it was called')) : raw)
    const segment             = element(ID.segment, ...titled.filter((_, i) =>
      // Neither would be right any more.
      ![ ID.seekHead, ID.cues ].some(id =>
        id === elements[i]!.id)))
    await writeFile(file, Buffer.concat([ partsOf(bytes)[0]!.raw, segment ]))
    expect((await readFileTags(file)).tags.title).toBe('What it was called')

    await writeTags(file, { artist: 'Björk' })
    expect((await readFileTags(file)).tags).toMatchObject({ title: 'What it was called', artist: 'Björk' })
    await writeTags(file, { title: 'What it is called' })
    expect((await readFileTags(file)).tags).toMatchObject({ title: 'What it is called', artist: 'Björk' })
  })

  // As a browser records one, not knowing how long it is going to be.
  it('go into one whose parts do not say how long they are', async () => {
    const { bytes, elements } = await segmentOf(file)
    const open                = (id: number, body: Uint8Array) =>
      Buffer.concat([ Buffer.from(id.toString(16), 'hex'), OPEN, body ])
    const parts = elements.filter(({ id }) =>
      id === ID.info || id === ID.tracks || id === ID.cluster).map(({ id, raw, body }) =>
      id === ID.cluster ? open(id, body) : raw)
    await writeFile(file, Buffer.concat([ partsOf(bytes)[0]!.raw, open(ID.segment, Buffer.concat([ ...parts, parts.at(-1)! ])) ]))

    const before = await readFile(file)
    await writeTags(file, { title: 'Recorded' })

    const after  = await readFile(file)
    expect(after.subarray(0, before.length)).toEqual(before)
    expect((await readFileTags(file)).tags.title).toBe('Recorded')
  })

  it('are not written into what is damaged, and nothing is left lying about', async () => {
    const whole = await readFile(file)
    for (const contents of [ whole.subarray(0, 5000), whole.subarray(0, 40), Buffer.concat([ whole.subarray(0, 60), Buffer.alloc(3000) ]) ]) {
      await writeFile(file, contents)
      await expect(writeTags(file, { title: 'x' })).rejects.toThrow('damaged')
      expect(await readFile(file)).toEqual(contents)
    }
  })

  it('go into a large file without that being read into memory', async () => {
    // A cluster that is all gap.
    const { bytes, elements } = await segmentOf(file)
    const size                = 400 * 1024 ** 2
    const front               = elements.filter(({ id }) =>
      id === ID.info || id === ID.tracks).map(({ raw }) =>
      raw)
    const cluster = Buffer.concat([ Buffer.of(0x1f, 0x43, 0xb6, 0x75), lengthOf(size, 8) ])
    const head    = Buffer.concat([ partsOf(bytes)[0]!.raw, Buffer.of(0x18, 0x53, 0x80, 0x67), OPEN, ...front, cluster ])
    const handle  = await open(file, 'w')
    await handle.write(head)
    await handle.truncate(head.length + size)
    await handle.close()

    const { rss } = process.memoryUsage()
    await writeTags(file, { title: 'Large' })
    expect(process.memoryUsage().rss - rss).toBeLessThan(200 * 1024 ** 2)

    const reopened   = await open(file)
    const { buffer } = await reopened.read(Buffer.alloc(12), 0, 12, head.length + size)
    await reopened.close()
    expect(headAt(buffer, 0).id).toBe(ID.tags)
  })
})
