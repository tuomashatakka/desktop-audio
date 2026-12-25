import {
  copyFile, lstat, mkdtemp, readdir, readFile, rm, symlink, writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileTags } from '../../src/workers/file-tags'
import { toCommonTags, writePicture, writeTags } from '../../src/workers/tag-writer'
import { COVER, makeAiff, silentMp3 } from '../helpers/audioFiles'
import { fixturePath } from '../helpers/randomAccess'


let folder: string
let file: string

const EDIT = {
  title:       'Jóga',
  artist:      'Björk',
  album:       'Homogenic',
  albumArtist: 'Björk',
  year:        1997,
  genre:       'Electronic, Art Pop',
  trackNumber: 2,
  trackTotal:  10,
  discNumber:  1,
  discTotal:   1,
  bpm:         87,
  rating:      4,
  composer:    'Björk, Sjón',
  comment:     'A note',
  lyrics:      'All these accidents',
  publisher:   'One Little Indian',
  copyright:   '1997',
  isrc:        'GBAAA9700001',
  language:    'eng',
  mood:        'Vast',
  grouping:    'Iceland',
}

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-tags-'))
  file   = path.join(folder, 'song.mp3')
  await writeFile(file, silentMp3())
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('writing tags into a file', () => {
  it('reads back exactly what was written, field for field', async () => {
    await writeTags(file, EDIT)
    expect((await readFileTags(file)).tags).toMatchObject(EDIT)
  })

  it('leaves alone whatever the edit does not mention', async () => {
    await writeTags(file, EDIT)
    await writePicture(file, { mime: 'image/png', data: COVER })
    await writeTags(file, { title: 'Bachelorette', genre: undefined })

    const { tags, picture } = await readFileTags(file)

    expect(tags).toMatchObject({ title: 'Bachelorette', album: 'Homogenic', lyrics: 'All these accidents' })
    expect(tags).not.toHaveProperty('genre')
    expect(picture?.data).toEqual(new Uint8Array(COVER))
  })

  it('goes by what a file is, not by what it is called', async () => {
    for (const fixture of [ 'aac.m4a', 'flac.flac', 'vorbis.ogg' ]) {
      const misnamed = path.join(folder, `${fixture}.mp3`)
      await copyFile(fixturePath(fixture), misnamed)
      await writeTags(misnamed, { title: 'Bachelorette' })
      expect((await readFileTags(misnamed)).tags.title, fixture).toBe('Bachelorette')
    }

    const webm = path.join(folder, 'opus.mp3')
    await copyFile(fixturePath('opus.webm'), webm)
    await expect(writeTags(webm, { title: 'x' })).rejects.toThrow('no writing tags')
  })

  it.skipIf(process.platform === 'win32')('edits what a link leads to, and leaves the link one', async () => {
    const aiff = path.join(folder, 'original.aiff')
    await writeFile(aiff, makeAiff([ 1, 2, 3, 4 ]))
    for (const [ original, link ] of [[ file, 'link.mp3' ], [ aiff, 'link.aiff' ]] as const) {
      await symlink(original, path.join(folder, link))
      await writeTags(path.join(folder, link), { title: 'Followed' })
      expect((await lstat(path.join(folder, link))).isSymbolicLink(), link).toBe(true)
      expect((await readFileTags(original)).tags.title, link).toBe('Followed')
    }
  })

  it('never touches the audio', async () => {
    const audio = await readFile(file)
    await writeTags(file, EDIT)
    await writePicture(file, { mime: 'image/png', data: COVER })

    expect((await readFile(file)).includes(audio)).toBe(true)
  })

  it.each([
    'aac.aac', 'aac.m4a', 'alac.m4a', 'flac.flac', 'flac.oga', 'opus.opus', 'vorbis.ogg',
  ])('does the same for %s', async name => {
    const copy = path.join(folder, name)
    await copyFile(fixturePath(name), copy)
    await writeTags(copy, EDIT)
    await writePicture(copy, { mime: 'image/png', data: COVER })
    await writeTags(copy, { title: 'Bachelorette' })

    const { tags, picture } = await readFileTags(copy)
    expect(tags).toMatchObject({ ...EDIT, title: 'Bachelorette' })
    expect(picture?.data).toEqual(new Uint8Array(COVER))
  })

  it('does the same for AIFF, and leaves everything else in it as it was', async () => {
    const aiff    = path.join(folder, 'song.aif')
    const samples = Array.from({ length: 999 }, (_, i) =>
      i)
    const original = makeAiff(samples)
    await writeFile(aiff, original)
    await writeTags(aiff, EDIT)
    await writePicture(aiff, { mime: 'image/png', data: COVER })
    await writeTags(aiff, { title: 'Bachelorette' })

    const { tags, picture } = await readFileTags(aiff)
    expect(tags).toMatchObject({ ...EDIT, title: 'Bachelorette' })
    expect(picture?.data).toEqual(new Uint8Array(COVER))

    const edited = await readFile(aiff)
    expect(edited.readUInt32BE(4)).toBe(edited.length - 8)
    expect(edited.subarray(12, original.length)).toEqual(original.subarray(12))
    expect(await readdir(folder)).not.toContainEqual(expect.stringContaining('tmp'))
  })

  // The extension used to be taken at its word, and all of the music was thrown away.
  it('goes by what a file is and not by what it is called', async () => {
    const misnamed = path.join(folder, 'really a flac.aiff')
    await copyFile(fixturePath('flac.flac'), misnamed)
    await writeTags(misnamed, { title: 'Bachelorette' })

    expect((await readFileTags(misnamed)).tags).toMatchObject({ title: 'Bachelorette' })

    // All of the audio, but not the room it left for tags.
    const audio = (await readFile(fixturePath('flac.flac'))).subarray(-16_000)
    expect((await readFile(misnamed)).subarray(-16_000)).toEqual(audio)
  })

  it.each([
    [ 'nothing in it but its name', Buffer.from('FORM\0\0\0\x04AIFF', 'latin1') ],
    [ 'something else entirely', Buffer.alloc(5000, 'x') ],
  ])('does not touch a file with %s', async (_what, contents) => {
    const aiff = path.join(folder, 'odd.aiff')
    await writeFile(aiff, contents)

    await expect(writeTags(aiff, { title: 'x' })).rejects.toThrow()
    expect(await readFile(aiff)).toEqual(contents)
  })

  it('leaves an AIFF alone that it cannot make sense of', async () => {
    const aiff    = path.join(folder, 'song.aif')
    const damaged = makeAiff([ 1, 2, 3 ]).subarray(0, -4)
    await writeFile(aiff, damaged)

    await expect(writeTags(aiff, { title: 'x' })).rejects.toThrow('the file is damaged')
    expect(await readFile(aiff)).toEqual(damaged)
    expect(await readdir(folder)).toHaveLength(2)
  })

  it('says so when there is no writing into a file', async () => {
    const copy = path.join(folder, 'opus.webm')
    await copyFile(fixturePath('opus.webm'), copy)
    await expect(writeTags(copy, { title: 'x' })).rejects.toThrow('there is no writing tags into .webm files')
  })

  it('does not rewrite a file over something that is not a tag', async () => {
    const before = await readFile(file)
    await writeTags(file, { size: 1, coverColor: '#fff' })

    expect(toCommonTags({ size: 1, artId: 'x' })).toEqual({})
    expect(await readFile(file)).toEqual(before)
  })
})
