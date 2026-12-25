/** A drive that is not there, and what is in its place. */
import { mkdirSync, renameSync } from 'node:fs'
import { mkdir, readdir, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { beingWritten } from '../../src/workers/database'
import { beginWithEmptyLibrary, file, openScanner, place, put, query, reported } from '../helpers/libraryOnDisk'
import { plugIn, unplugAll, withMounts } from '../helpers/mounts'


vi.mock('../../src/workers/drives', async importOriginal =>
  withMounts(await importOriginal()))

/** Has everything in a folder go away with the drive that it was on, which it does all at once. */
function unplug (folder: string): void {
  renameSync(folder, path.join(place.folder, 'unplugged'))
  mkdirSync(folder)
  unplugAll()
}

const stored = () =>
  query('SELECT path FROM tracks ORDER BY path').map(({ path: id }) =>
    path.relative(place.music, String(id)))

beginWithEmptyLibrary()

describe('a drive that is away', () => {
  it('is not taken to be empty for what lies in the folder that it was at', async () => {
    await plugIn(file('NAS'))
    await put('NAS/Album/1.mp3')
    await put('NAS/2.mp3')

    const { scan } = await openScanner()
    await scan()

    unplug(file('NAS'))
    await writeFile(file('NAS/.directory'), '')
    await put('NAS/stray.mp3')
    expect(await scan()).toMatchObject({ removed: [], tracks: [ expect.objectContaining({ id: file('NAS/stray.mp3') }) ]})

    // Neither by looking at a part of it.
    await mkdir(file('NAS/Album'))
    expect((await scan(file('NAS/Album'))).removed).toEqual([])
    expect(stored()).toEqual([ 'NAS/2.mp3', 'NAS/Album/1.mp3', 'NAS/stray.mp3' ].map(path.normalize))
  })

  it('leaves what is known of its tracks alone, whatever has their name there', async () => {
    await plugIn(file('NAS'))
    await Promise.all([ put('NAS/1.mp3', { title: 'New' }), put('NAS/2.mp3') ])

    const { scan } = await openScanner()
    await scan()

    unplug(file('NAS'))
    // From before there was a drive, and never cleared away.
    await utimes(await put('NAS/1.mp3', { title: 'Old' }), 1, 1)
    expect(await scan()).toMatchObject({ removed: [], tracks: []})
  })

  it('is one no more once all that had been on it is in the folder itself', async () => {
    await plugIn(file('NAS'))
    for (let i = 0; i < 10; i++)
      await put(`NAS/${i}.mp3`)

    const { scan } = await openScanner()
    await scan()

    unplugAll()
    await rm(file('NAS/3.mp3'))
    // Seen for the first time now, and gone by from then on.
    expect((await scan()).removed).toEqual([])
    expect((await scan()).removed).toEqual([ file('NAS/3.mp3') ])
    await rm(file('NAS/4.mp3'))
    expect((await scan()).removed).toEqual([ file('NAS/4.mp3') ])
  })

  it.skipIf(process.platform === 'win32')('is missed where a link leads to it', async () => {
    const drive = path.join(place.folder, 'mnt')
    await plugIn(drive)
    await symlink(drive, file('linked'))
    await put('linked/1.mp3')
    await put('Local/1.mp3')

    const { scan } = await openScanner()
    await scan()

    unplug(drive)
    await writeFile(path.join(drive, 'NOT_MOUNTED'), '')
    await rm(file('Local/1.mp3'))
    expect((await scan()).removed).toEqual([ file('Local/1.mp3') ])
  })

  it('is known to be one as soon as anything on it is, however the scan ends', async () => {
    await plugIn(file('NAS'))
    for (let i = 0; i < 200; i++)
      await put(`NAS/${i}.mp3`)

    const { worker } = await openScanner()
    const scan       = worker.call('scan', [ place.music ])
    await vi.waitFor(() =>
      expect(stored().length).toBeGreaterThan(0), { interval: 1 })
    // Whatever comes later stops it.
    await Promise.all([ scan, worker.call('scan', []) ])

    const { length } = stored()
    expect(length).toBeLessThan(200)

    unplug(file('NAS'))
    await (await openScanner(2)).scan()
    expect(stored()).toHaveLength(length)
  })
})

describe('a drive of which only something is to be seen', () => {
  const putMany = async (folder: string, count: number) => {
    for (let i = 0; i < count; i++)
      await put(`${folder}/${i}.mp3`)
  }

  // A download that goes on without the drive, say: there is only that folder to look at then.
  it('is not spoken for by a song in the folder that it was at', async () => {
    await plugIn(file('NAS'))
    await putMany('NAS', 20)

    const { scan } = await openScanner()
    await scan()

    unplug(file('NAS'))
    await put('NAS/Download/new.mp3')
    await scan(file('NAS/Download'))
    await scan(file('NAS/Download'))
    expect((await scan()).removed).toEqual([])
    expect(stored()).toHaveLength(21)
  })

  it('is not taken to be empty for having gone while the scan was elsewhere', async () => {
    await plugIn(file('NAS'))
    await putMany('NAS', 10)
    await putMany('Local', 300)

    const { worker, scan } = await openScanner()
    await scan(file('Local'), file('NAS'))

    query('DELETE FROM tracks WHERE path LIKE ?', '%Local%')
    worker.pushes.length = 0

    const again          = worker.call('scan', [ file('Local'), file('NAS') ])
    await vi.waitFor(() =>
      expect(worker.pushes.some(({ type }) =>
        type === 'patch')).toBe(true), { interval: 1 })
    expect(worker.pushes.at(-1)).not.toMatchObject({ type: 'scan-done' })
    unplug(file('NAS'))
    await again
    expect(stored().filter(name =>
      name.startsWith('NAS'))).toHaveLength(10)
    expect(stored()).toHaveLength(310)
  })

  it('is asked about where some of it is in the folder itself, and let go of if it is not coming back', async () => {
    await plugIn(file('NAS'))
    await putMany('NAS', 10)

    const { worker, scan } = await openScanner()
    await scan()

    unplugAll()
    for (let i = 0; i < 4; i++)
      await rm(file(`NAS/${i}.mp3`))
    await utimes(await put('NAS/9.mp3', { title: 'Another one' }), 1, 1)

    const question = { type: 'drive-replaced', folder: file('NAS'), missing: 4, starts: [ file('NAS'), file('NAS') ]}
    await worker.call('scan', [ place.music ])
    expect(worker.pushes).toContainEqual(question)
    expect(reported(worker)).toMatchObject({ removed: [], tracks: []})

    // Not every time.
    await worker.call('scan', [ place.music ])
    expect(worker.pushes).not.toContainEqual(question)

    worker.pushes.length = 0
    await worker.call('release-drives', question.starts)

    const { removed, tracks } = reported(worker)
    expect(removed).toHaveLength(4)
    expect(tracks).toMatchObject([{ title: 'Another one' }])
  })

  it.skipIf(process.platform === 'win32')('has its songs once, by whatever name the link to it goes', async () => {
    const drive = path.join(place.folder, 'mnt')
    await plugIn(drive)
    await symlink(drive, file('one'))
    await put('one/1.mp3')

    const { scan } = await openScanner()
    await scan()

    await rename(file('one'), file('two'))
    expect(await scan()).toMatchObject({ removed: [ file('one/1.mp3') ], tracks: [ expect.objectContaining({ id: file('two/1.mp3') }) ]})
  })
})

describe('an app that went away while it was writing', () => {
  it('is tidied up after, and said to have been', async () => {
    const [ one, two ] = await Promise.all([ put('1.mp3'), put('2.mp3') ])
    await (await openScanner(1)).scan()

    // As a writer leaves it that was stopped in the middle of the one, with the other to come.
    query('UPDATE tracks SET mtime_ms = ?', beingWritten({ dbPath: '', session: 1 }))

    const theirs = `.${path.basename(one)}.4711.mabc123.x7f3k2.tmp`
    await Promise.all([
      `.${path.basename(two)}.7a0c4d6e-3b1f-4a58-9f7e-2f0b6c1d8e9a.desktop-audio-tmp`,
      `${path.basename(two)}.7a0c4d6e-3b1f-4a58-9f7e-2f0b6c1d8e9a.desktop-audio-tmp`,
      theirs, '.somebody.4711.mabc123.x7f3k2.tmp',
    ].map(async name =>
      await writeFile(file(name), 'half of it')))

    const { worker } = await openScanner(2)
    await worker.call('scan', [ place.music ])
    expect(worker.pushes).toContainEqual({ type: 'error', message: expect.stringContaining('before 2 files could be written') })
    expect((await readdir(place.music)).sort()).toEqual([ '.somebody.4711.mabc123.x7f3k2.tmp', '1.mp3', '2.mp3' ].sort())

    // Once is enough.
    worker.pushes.length = 0
    await worker.call('scan', [ place.music ])
    expect(worker.pushes.filter(({ type }) =>
      type === 'error')).toEqual([])
  })

  // It is written into a file that has several names, and until that is done there is no other copy.
  it('leaves what may be the only complete copy of a song', async () => {
    const id = await put('1.mp3')
    await (await openScanner(1)).scan()

    query('UPDATE tracks SET mtime_ms = ?', beingWritten({ dbPath: '', session: 1 }))

    const copy = '.1.mp3.4711.mabc123.x7f3k2.tmp'
    await rename(id, file(copy))
    await writeFile(id, 'half of it')

    await (await openScanner(2)).scan()
    expect(await readdir(place.music)).toContain(copy)
  })

  it('leaves alone what is being written just now', async () => {
    await put('1.mp3')

    const { scan } = await openScanner()
    await scan()

    query('UPDATE tracks SET mtime_ms = ?', beingWritten({ dbPath: '', session: 1 }))

    const underway = '.1.mp3.7a0c4d6e-3b1f-4a58-9f7e-2f0b6c1d8e9a.desktop-audio-tmp'
    await writeFile(file(underway), 'half of it')
    await scan()
    expect(await readdir(place.music)).toContain(underway)
  })
})
