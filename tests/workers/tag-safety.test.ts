/** Nothing that is done to somebody's tags may cost them any of the music. */
import { chmod, copyFile, link, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseFile } from 'music-metadata'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { writePicture, writeTags } from '../../src/workers/tag-writer'
import { COVER, makeAiff, silentMp3, toneWav } from '../helpers/audioFiles'
import { fixturePath } from '../helpers/randomAccess'


const EXTENSIONS = [ '.mp3', '.m4a', '.flac', '.wav', '.ogg', '.opus', '.aac', '.aiff', '.webm' ]

/** Long enough to be found nowhere by accident, short enough to be in one piece in any container. */
const SAMPLE_SIZE  = 120
const SAMPLE_COUNT = 24

let folder: string
let originals: ReadonlyMap<string, Buffer>

/** Pieces from all over the part of a file where its audio is, but none of the room left for tags. */
const samplesOf = (contents: Buffer): readonly Buffer[] =>
  Array.from({ length: SAMPLE_COUNT }, (_, i) => {
    const start = Math.floor(contents.length * (0.4 + 0.55 * i / SAMPLE_COUNT))
    return contents.subarray(start, start + SAMPLE_SIZE)
  }).filter(sample =>
    sample.some(byte =>
      byte !== 0))

/** Edits a file with these contents, and says how much of the audio is still in it. */
async function survival (contents: Buffer, extension: string): Promise<number> {
  const file = path.join(folder, `edited${extension}`)
  await writeFile(file, contents)

  try {
    await writeTags(file, { title: 'New', artist: 'Someone', comment: 'x'.repeat(3000) })
    await writePicture(file, { mime: 'image/png', data: COVER })
  }
  catch {
    // It may refuse. What it may not do is leave less behind than there was.
  }

  const edited  = await readFile(file)
  const samples = samplesOf(contents)
  return samples.length === 0
    ? 1
    : samples.filter(sample =>
      edited.includes(sample)).length / samples.length
}

beforeAll(async () => {
  folder       = await mkdtemp(path.join(tmpdir(), 'desktop-audio-safety-'))

  const names  = await readdir(fixturePath('.'))
  const loaded = await Promise.all(names.map(async name =>
    [ name, await readFile(fixturePath(name)) ] as const))
  // Noise where it matters: silence would be found anywhere.
  const noise  = Array.from({ length: 20_000 }, (_, i) =>
    Math.round(Math.sin(i * i) * 20_000))

  originals = new Map([ ...loaded, [ 'made.wav', toneWav(1) ], [ 'made.aiff', makeAiff(noise) ], [ 'made.mp3', silentMp3() ]])
})

afterAll(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('the audio survives an edit of the tags', () => {
  // A few pieces may have had the edge of an Ogg page in them, which is numbered anew.
  const ENOUGH = 0.85

  it('of a file called what it is, or anything else', async () => {
    for (const [ name, contents ] of originals)
      for (const extension of [ path.extname(name), ...EXTENSIONS ])
        expect(await survival(contents, extension), `${name} called ${extension}`).toBeGreaterThan(ENOUGH)
  })

  it.each([ 0.1, 0.5, 0.95 ])('of a file that ends after %d of it', async part => {
    for (const [ name, contents ] of originals)
      expect(await survival(contents.subarray(0, Math.floor(contents.length * part)), path.extname(name)), name).toBeGreaterThan(ENOUGH)
  })

  it('of a file with something else before or behind it', async () => {
    for (const [ name, contents ] of originals) {
      expect(await survival(Buffer.concat([ contents, Buffer.alloc(900, 'junk') ]), path.extname(name)), name).toBeGreaterThan(ENOUGH)
      expect(await survival(Buffer.concat([ Buffer.alloc(512), contents ]), path.extname(name)), name).toBeGreaterThan(ENOUGH)
    }
  })

  // Backups and downloads share a file with the library that way, and it was written into in place.
  it('of a file with several names, at any moment, by any of them', async () => {
    const file     = path.join(folder, 'edited.mp3')
    const other    = path.join(folder, 'edited.bak')
    const contents = silentMp3(20_000)
    await writeFile(file, contents)
    await utimes(file, 1000, 1000)
    await link(file, other)

    let least  = Number.POSITIVE_INFINITY
    let isOver = false
    const looking = (async () => {
      while (!isOver)
        least = Math.min(least, (await stat(file)).size, (await stat(other)).size)
    })()
    await writeTags(file, { title: 'New' })
    await writePicture(file, { mime: 'image/png', data: COVER })
    isOver = true
    await looking

    expect(least).toBe(contents.length)
    expect(await readFile(other)).toEqual(Buffer.from(contents))
    expect((await parseFile(file)).common).toMatchObject({ title: 'New', picture: [{ format: 'image/png' }]})
    await Promise.all([ file, other ].map(async name =>
      await rm(name)))
  })

  // It could be read-only for a reason, and what is put in its place would not be.
  it.skipIf(process.getuid?.() === 0)('of a file that may not be written, which stays the very same', async () => {
    const other = path.join(folder, 'edited.bak')
    for (const name of [ 'edited.mp3', 'edited.aiff' ]) {
      const file = path.join(folder, name)
      await writeFile(file, originals.get([ ...originals.keys() ].find(one =>
        path.extname(one) === path.extname(name))!)!)
      await link(file, other)
      await chmod(file, 0o444)

      const { ino } = await stat(file)
      await expect(writeTags(file, { title: 'New' })).rejects.toThrow()
      expect(await stat(file)).toMatchObject({ ino, nlink: 2 })
      await chmod(file, 0o644)
      await Promise.all([ file, other ].map(async one =>
        await rm(one)))
    }
  })

  it('and leaves nothing lying around', async () => {
    const file = path.join(folder, 'kept.aiff')
    await copyFile(fixturePath('flac.flac'), file)
    await writeTags(file, { title: 'New' })
    expect((await readdir(folder)).filter(name =>
      !(/^(edited|kept)\.\w+$/).test(name))).toEqual([])
  })
})
