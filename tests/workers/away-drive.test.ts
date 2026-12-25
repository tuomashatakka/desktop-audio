/** A drive that is not there, and what is in its place. */
import { mkdir, readdir, realpath, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { beginWithEmptyLibrary, file, openScanner, place, put, query } from '../helpers/libraryOnDisk'


/** Where the system says that drives begin, beside where they do. */
const system = vi.hoisted(() =>
  ({ mounts: [] as string[] }))

vi.mock('../../src/workers/drives', async importOriginal => {
  const real = await importOriginal<typeof import('../../src/workers/drives')>()
  return { ...real,
    mountPoints: async () =>
      new Set([ '/', ...system.mounts ]) }
})

/** Has a drive begin at a folder, which the system knows by its real name. */
async function plugIn (folder: string): Promise<void> {
  await mkdir(folder, { recursive: true })
  system.mounts = [ await realpath(folder) ]
}

/** Has everything in a folder go away with the drive that it was on. */
async function unplug (folder: string): Promise<void> {
  system.mounts = []
  await rename(folder, path.join(place.folder, 'unplugged'))
  await mkdir(folder)
}

const stored = () =>
  query('SELECT path FROM tracks ORDER BY path').map(({ path: id }) =>
    path.relative(place.music, String(id)))

beginWithEmptyLibrary()

afterEach(() => {
  system.mounts = []
})

describe('a drive that is away', () => {
  it('is not taken to be empty for what lies in the folder that it was at', async () => {
    await plugIn(file('NAS'))
    await put('NAS/Album/1.mp3')
    await put('NAS/2.mp3')

    const { scan } = await openScanner()
    await scan()

    await unplug(file('NAS'))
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

    await unplug(file('NAS'))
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

    system.mounts = []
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

    await unplug(drive)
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

    await unplug(file('NAS'))
    await (await openScanner(2)).scan()
    expect(stored()).toHaveLength(length)
  })
})

describe('an app that went away while it was writing', () => {
  it('is tidied up after, and said to have been', async () => {
    const [ one, two ] = await Promise.all([ put('1.mp3'), put('2.mp3') ])
    await (await openScanner(1)).scan()

    // As a writer leaves it that was stopped in the middle of the one, with the other to come.
    query('UPDATE tracks SET mtime_ms = -1')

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
    // The one that is not ours may be the only copy there is that is complete.
    expect((await readdir(place.music)).sort()).toEqual([ theirs, '.somebody.4711.mabc123.x7f3k2.tmp', '1.mp3', '2.mp3' ].sort())

    // Once is enough.
    worker.pushes.length = 0
    await worker.call('scan', [ place.music ])
    expect(worker.pushes.filter(({ type }) =>
      type === 'error')).toEqual([])
  })

  it('leaves alone what is being written just now', async () => {
    await put('1.mp3')

    const { scan } = await openScanner()
    await scan()

    query('UPDATE tracks SET mtime_ms = -1')

    const underway = '.1.mp3.7a0c4d6e-3b1f-4a58-9f7e-2f0b6c1d8e9a.desktop-audio-tmp'
    await writeFile(file(underway), 'half of it')
    await scan()
    expect(await readdir(place.music)).toContain(underway)
  })
})
