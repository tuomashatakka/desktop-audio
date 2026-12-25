/** A drive that is not there, and what is in its place. */
import { mkdirSync, renameSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { beingWritten } from '../../src/workers/database'
import { writeTags } from '../../src/workers/tag-writer'
import { silentMp3 } from '../helpers/audioFiles'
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
    // Seen to be like that now, and gone by from then on.
    expect((await scan()).removed).toEqual([])
    await rm(file('NAS/3.mp3'))
    expect((await scan()).removed).toEqual([ file('NAS/3.mp3') ])
  })

  // What is in the library may be but a folder on it, and what is around that says nothing then.
  it.skipIf(process.platform === 'win32').each([ 'root', 'link' ])('is one no more where only a folder of it was in the library, by a %s', async way => {
    const drive = path.join(place.folder, 'data')
    await plugIn(drive)
    await mkdir(path.join(drive, 'Music'))

    const music = way === 'root' ? path.join(drive, 'Music') : file('linked')
    if (way === 'link')
      await symlink(path.join(drive, 'Music'), music)
    for (let i = 0; i < 10; i++)
      await writeFile(path.join(music, `${i}.mp3`), silentMp3())

    const root     = way === 'root' ? music : place.music
    const { scan } = await openScanner()
    await scan(root)

    unplugAll()
    await scan(root)
    await rm(path.join(music, '3.mp3'))
    expect((await scan(root)).removed).toEqual([ path.join(music, '3.mp3') ])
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

  // A download that goes on without the drive, say. There may be more of that than of what is on it.
  it('is not spoken for by songs that came into its folder without it, which are like any others', async () => {
    await plugIn(file('NAS'))
    await putMany('NAS', 5)

    const { worker, scan } = await openScanner()
    await scan()

    unplug(file('NAS'))
    await putMany('NAS/Download', 50)
    for (let i = 0; i < 3; i++) {
      await worker.call('scan', [ place.music ])
      expect(worker.pushes.map(({ type }) =>
        type)).not.toContain('drive-replaced')
      expect(reported(worker).removed).toEqual([])
    }
    expect(stored()).toHaveLength(55)

    await rm(file('NAS/Download/0.mp3'))
    await writeTags(file('NAS/Download/1.mp3'), { title: 'Another one' })
    await utimes(file('NAS/Download/1.mp3'), new Date(), new Date(Date.now() + 5000))
    expect(await scan()).toMatchObject({ removed: [ file('NAS/Download/0.mp3') ], tracks: [{ title: 'Another one' }]})
  })

  // Somebody may put back a folder that was taken out, with all that was known of what is in it.
  it('is not given up for the sake of one folder that has nothing of it', async () => {
    await plugIn(file('NAS'))
    await putMany('NAS/A', 5)

    const { scan } = await openScanner()
    await scan()

    unplug(file('NAS'))
    await put('NAS/B/new.mp3')
    await scan(file('NAS/B'))
    await scan(file('NAS/B'))
    expect((await scan()).removed).toEqual([])
    expect(stored()).toHaveLength(6)
  })

  it.skipIf(process.platform === 'win32')('is not taken to be empty for a link to it that comes later, either', async () => {
    const drive = path.join(place.folder, 'nas')
    await plugIn(drive)
    await mkdir(path.join(drive, 'Books'))
    await symlink(path.join(drive, 'Books'), file('1 books'))
    await symlink(drive, file('2 all'))
    await putMany('2 all/Songs', 10)
    await putMany('1 books', 300)

    const { worker, scan } = await openScanner()
    await scan()

    const before = stored().length

    // By now it is a drive that is known, and part of it is read again.
    query('DELETE FROM tracks WHERE path LIKE ?', `${file('1 books')}%`)
    worker.pushes.length = 0

    const again          = worker.call('scan', [ place.music ])
    await vi.waitFor(() =>
      expect(worker.pushes.some(({ type }) =>
        type === 'patch')).toBe(true), { interval: 1 })
    unplug(drive)
    await again
    expect(before).toBeGreaterThan(300)
    expect(stored().filter(name =>
      name.startsWith('2 all'))).toHaveLength(10)
  })

  it('is not taken to be empty for having gone while the scan was elsewhere', async () => {
    await plugIn(file('NAS'))
    await putMany('NAS', 10)
    await putMany('Local', 300)

    const { worker, scan } = await openScanner()
    await scan(file('Local'), file('NAS'))

    query('DELETE FROM tracks WHERE path LIKE ?', `${file('Local')}%`)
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

  // An empty battery, or another system on the same computer that has it otherwise.
  it.each([[ 'behind', -1000 ], [ 'ahead', 1 ]])('is not older than its songs for a clock that is %s', async (_how, days) => {
    await plugIn(file('NAS'))
    await putMany('NAS', 5)

    const { scan } = await openScanner()
    await scan()

    const now = vi.spyOn(Date, 'now')
    const day = 24 * 60 * 60 * 1000
    now.mockReturnValue(new Date().getTime() + days * day)
    await put('NAS/later.mp3')
    await scan()
    now.mockRestore()

    unplug(file('NAS'))
    await put('NAS/stray.mp3')
    await scan()
    expect((await scan()).removed).toEqual([])
    expect(stored()).toHaveLength(7)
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

    const question = { type: 'drive-replaced', folder: file('NAS'), missing: 4, starts: [ file('NAS') ]}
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

  it('is asked about again if it has been there in the meantime', async () => {
    await plugIn(file('NAS'))
    await putMany('NAS', 3)

    const { worker, scan } = await openScanner()
    await scan()

    for (let i = 0; i < 2; i++) {
      unplugAll()
      await rm(file(`NAS/${i}.mp3`))
      await worker.call('scan', [ place.music ])
      expect(worker.pushes.filter(({ type }) =>
        type === 'drive-replaced')).toMatchObject([{ missing: 1 }])
      await plugIn(file('NAS'))
      expect((await scan()).removed).toEqual([ file(`NAS/${i}.mp3`) ])
    }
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

  // Older versions had it written into a file that has several names, and until that was done
  // there was no other copy.
  it.each([[ 'nothing', 0 ], [ 'the beginning', 5000 ]])('puts back the only complete copy of a song of which there is %s', async (_what, length) => {
    const id    = await put('1.mp3', { title: 'Whole' })
    const whole = await readFile(id)
    await (await openScanner(1)).scan()

    query('UPDATE tracks SET mtime_ms = ?', beingWritten({ dbPath: '', session: 1 }))
    await writeFile(file('.1.mp3.4711.mabc123.x7f3k2.tmp'), whole)
    await writeFile(id, whole.subarray(0, length))

    await (await openScanner(2)).scan()
    expect(await readdir(place.music)).toEqual([ '1.mp3' ])
    expect(await readFile(id)).toEqual(whole)
  })

  it('does not touch what another program may be writing, but for a song that is empty without', async () => {
    const [ one, two ] = await Promise.all([ put('1.mp3'), put('2.mp3') ])
    const whole        = await readFile(two)
    const theirs       = [ '.1.mp3.4711.mabc123.x7f3k2.tmp', '.2.mp3.4711.mabc123.x7f3k2.tmp' ]
    await (await openScanner()).scan()

    await writeFile(file(theirs[0]!), 'half of it')
    await writeFile(file(theirs[1]!), whole)
    await writeFile(two, '')
    await (await openScanner()).scan()
    // Not before it is certain that nobody is at it.
    expect((await stat(two)).size).toBe(0)
    await utimes(two, new Date(), new Date(Date.now() - 2 * 60 * 60 * 1000))
    await (await openScanner()).scan()
    expect((await readdir(place.music)).sort()).toEqual([ theirs[0], '1.mp3', '2.mp3' ])
    expect(await readFile(one)).toEqual(await readFile(two))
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
