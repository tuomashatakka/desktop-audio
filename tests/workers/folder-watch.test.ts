/** Hearing of changes, by the scanner as a whole: which folders it watches is up to what it reads. */
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFolderWatch } from '../../src/workers/folder-watch'
import type { FolderWatch } from '../../src/workers/folder-watch'
import { beginWithEmptyLibrary, file, openScanner, put, reported } from '../helpers/libraryOnDisk'


describe('the scanner', () => {
  beginWithEmptyLibrary()

  it('hears of what is new in a folder, also in one that is new itself', async () => {
    await put('Old/1.mp3')

    const { worker, scan } = await openScanner()
    await scan()

    type WhatType = { readonly tracks?: readonly string[]; readonly removed?: readonly string[] }

    const hears = async (what: WhatType) => {
      const tracks: string[]  = []
      const removed: string[] = []
      await vi.waitFor(() => {
        const news = reported(worker)
        tracks.push(...news.tracks.map(({ id }) =>
          id))
        removed.push(...news.removed)
        expect({ tracks: tracks.toSorted(), removed: removed.toSorted() }).toEqual({ tracks: what.tracks ?? [], removed: what.removed ?? []})
      }, { timeout: 10_000, interval: 100 })
    }

    await hears({ tracks: [ await put('Old/2.mp3') ]})
    await hears({ tracks: [ await put('New/Disc 1/1.mp3') ]})
    await hears({ tracks: [ await put('New/Disc 1/2.mp3') ]})

    // By another name it is another folder, and the one of that name is gone.
    await rename(file('New'), file('Newer'))
    await hears({ tracks:  [ file('Newer/Disc 1/1.mp3'), file('Newer/Disc 1/2.mp3') ],
      removed: [ file('New/Disc 1/1.mp3'), file('New/Disc 1/2.mp3') ]})
    await hears({ tracks: [ await put('Newer/Disc 1/3.mp3') ]})

    // One that takes the place of another, by the same name.
    await rm(file('Old'), { recursive: true })
    await hears({ removed: [ file('Old/1.mp3'), file('Old/2.mp3') ]})
    await hears({ tracks: [ await put('Old/3.mp3') ]})
    await hears({ tracks: [ await put('Old/4.mp3') ]})
  })
})

// Each folder by itself, which only Linux needs. Others may take their time to tell of one.
describe.runIf(process.platform === 'linux')('watching folder by folder', () => {
  let root = ''
  let watching: FolderWatch
  const onChange  = vi.fn<(location: string) => void>()
  const onTrouble = vi.fn()
  const isQuiet   = vi.fn<(location: string) => boolean>()

  const ask = async <T>(location: string, question: () => Promise<T>): Promise<T> => {
    if (isQuiet(location))
      throw new Error('does not answer')
    return await question()
  }

  beforeEach(async () => {
    root     = await mkdtemp(path.join(tmpdir(), 'desktop-audio-'))
    watching = createFolderWatch({ onChange, onTrouble, ask }, true)
    onChange.mockReset()
    onTrouble.mockReset()
    isQuiet.mockReset().mockReturnValue(false)
  })

  afterEach(async () => {
    watching.drop(() =>
      true)
    await rm(root, { recursive: true, force: true })
  })

  const heardOf = async (location: string) =>
    await vi.waitFor(() =>
      expect(onChange).toHaveBeenCalledWith(location), { timeout: 10_000 })

  it('hears of those folders only that were gone into, and are to be heard of', async () => {
    const inside  = path.join(root, 'music')
    const outside = path.join(root, 'other')
    await Promise.all([ inside, outside ].map(async folder =>
      await mkdir(folder)))
    await watching.follow([ inside ])
    watching.enter(inside)
    watching.enter(outside)

    await writeFile(path.join(outside, 'x.mp3'), '')
    await writeFile(path.join(inside, 'x.mp3'), '')
    await heardOf(path.join(inside, 'x.mp3'))
    expect(onChange).not.toHaveBeenCalledWith(path.join(outside, 'x.mp3'))

    await watching.follow([ outside ])
    onChange.mockReset()
    watching.enter(outside)
    await writeFile(path.join(inside, 'y.mp3'), '')
    await writeFile(path.join(outside, 'y.mp3'), '')
    await heardOf(path.join(outside, 'y.mp3'))
    expect(onChange).not.toHaveBeenCalledWith(path.join(inside, 'y.mp3'))
  })

  it('says so where a folder cannot be watched, and goes on', async () => {
    await watching.follow([ root ])
    watching.enter(path.join(root, 'gone'))
    expect(onTrouble).toHaveBeenCalledExactlyOnceWith(path.join(root, 'gone'), expect.any(Error))

    watching.enter(root)
    await writeFile(path.join(root, 'x.mp3'), '')
    await heardOf(path.join(root, 'x.mp3'))
  })

  // The system goes and looks there itself, for as long as it takes.
  it('does not begin to watch what does not answer', async () => {
    const whole = createFolderWatch({ onChange, onTrouble, ask }, false)
    isQuiet.mockReturnValue(true)
    await whole.follow([ root ])
    expect(isQuiet).toHaveBeenCalledExactlyOnceWith(root)
    expect(onTrouble).toHaveBeenCalledExactlyOnceWith(root, expect.objectContaining({ message: 'does not answer' }))
    whole.drop(() =>
      true)
  })
})
