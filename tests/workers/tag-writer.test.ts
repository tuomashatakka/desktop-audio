import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readFileTags } from '../../src/workers/file-tags'
import { toCommonTags, writePicture, writeTags } from '../../src/workers/tag-writer'
import { COVER, silentMp3 } from '../helpers/audioFiles'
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
