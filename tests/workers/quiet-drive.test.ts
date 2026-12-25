/** A drive that has stopped answering: what is asked of it neither comes nor fails. */
import { mkdir, rm, symlink } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../../src/app/services/types'
import { readFileTags } from '../../src/workers/file-tags'
import { beginWithEmptyLibrary, file, openScanner, openWriter, place, put, query } from '../helpers/libraryOnDisk'
import { plugIn, withMounts } from '../helpers/mounts'


vi.mock('../../src/workers/drives', async importOriginal =>
  withMounts(await importOriginal()))

const drive = vi.hoisted(() =>
  ({ isQuiet: false, wakeUp: new Set<() => void>(), asked: 0 }))

/** Only of what is on `NAS`, and only while it is quiet. */
vi.mock('node:fs/promises', async importOriginal => {
  const real   = await importOriginal<Record<string, (...args: unknown[]) => Promise<unknown>>>()
  const silent = (name: string) =>
    async (...args: unknown[]) => {
      // Those of the tests before may still be looking at what has become of theirs.
      if (drive.isQuiet && String(args[0]).includes('NAS') && String(args[0]).includes(path.basename(place.folder))) {
        drive.asked++
        await new Promise<void>(resolve => {
          drive.wakeUp.add(resolve)
        })
      }
      return await real[name]!(...args)
    }
  const { access, readdir, realpath, stat, ...others } = real
  return { ...others,
    ...Object.fromEntries(Object.keys({ access, readdir, realpath, stat }).map(name =>
      [ name, silent(name) ])) }
})

const goQuiet = () => {
  drive.isQuiet = true
  drive.asked   = 0
}

const wakeUp = () => {
  drive.isQuiet = false
  for (const answer of drive.wakeUp)
    answer()
  drive.wakeUp.clear()
}

const titles = (tracks: readonly Track[]) =>
  tracks.map(({ id }) =>
    path.relative(place.music, id)).sort()

beginWithEmptyLibrary()

beforeEach(() => {
  // Half a minute is what a drive gets, which a test does not have.
  vi.useFakeTimers({ toFake: [ 'setTimeout', 'clearTimeout' ], shouldAdvanceTime: true, advanceTimeDelta: 20 })
})

afterEach(() => {
  wakeUp()
  vi.useRealTimers()
})

describe('a drive that does not answer', () => {
  const patiently = async <T>(work: Promise<T>): Promise<T> => {
    const waiting = setInterval(() =>
      vi.advanceTimersByTime(5000), 20)
    try {
      return await work
    }
    finally {
      clearInterval(waiting)
    }
  }

  it('is left out of a scan with all that is on it, which goes on elsewhere', async () => {
    await plugIn(file('NAS'))
    await put('NAS/1.mp3')
    await put('Local/1.mp3')

    const roots            = [ file('NAS'), file('Local') ]
    const { worker, scan } = await openScanner()
    await scan(...roots)

    goQuiet()
    await put('Local/2.mp3')
    await rm(file('Local/1.mp3'))
    await patiently(worker.call('scan', roots))

    expect(worker.pushes).toContainEqual(expect.objectContaining({ type: 'scan-done' }))
    expect(worker.pushes).toContainEqual({ type: 'error', message: expect.stringContaining(`${file('NAS')} does not answer`) })
    expect(query('SELECT path FROM tracks ORDER BY path')).toEqual([{ path: file('Local/2.mp3') }, { path: file('NAS/1.mp3') }])
  })

  it('is not asked again before it has said something, and is back in once it has', async () => {
    await plugIn(file('NAS'))
    for (let i = 0; i < 40; i++)
      await put(`NAS/${i}/1.mp3`)

    const { worker, scan } = await openScanner()
    await scan(file('NAS'))

    goQuiet()
    await patiently(worker.call('scan', [ file('NAS') ]))

    const { asked } = drive
    // By the scan, and by whoever looks into what has changed of late.
    expect(asked).toBeLessThan(20)

    // Each would keep a thread, and there are not that many.
    for (let i = 0; i < 10; i++)
      await patiently(worker.call('scan', [ file('NAS') ]))
    expect(drive.asked).toBe(asked)
    expect(query('SELECT count(*) AS n FROM tracks')).toEqual([{ n: 40 }])

    wakeUp()
    worker.pushes.length = 0
    await put('NAS/new.mp3')
    await vi.waitFor(async () =>
      expect(titles((await scan(file('NAS'))).tracks)).toEqual([ path.join('NAS', 'new.mp3') ]))
  })

  it('is not asked for everything at once that has changed on it', async () => {
    await plugIn(file('NAS'))
    for (let i = 0; i < 60; i++)
      await put(`NAS/${i}/1.mp3`)

    const { worker, scan } = await openScanner()
    await scan(file('NAS'))

    for (let i = 0; i < 60; i++)
      await put(`NAS/${i}/2.mp3`)
    // Heard of by now, and about to be looked into.
    await new Promise(resolve => {
      setTimeout(resolve, 300)
    })
    goQuiet()
    vi.advanceTimersByTime(2000)
    await vi.waitFor(() =>
      expect(drive.asked).toBeGreaterThan(0))
    await new Promise(resolve => {
      setTimeout(resolve, 200)
    })
    expect(drive.asked).toBeLessThan(20)
    expect(worker.pushes.filter(({ type }) =>
      type === 'error')).toEqual([])
  })

  it('does not take the folder that it is mounted in along', async () => {
    await plugIn(file('NAS'))
    await put('NAS/1.mp3')

    const { worker, scan } = await openScanner()
    await scan()
    query('INSERT OR REPLACE INTO mounts (folder, is_mount) VALUES (?, 1)', file('NAS'))

    goQuiet()
    await put('Zoë/1.mp3')
    worker.pushes.length = 0
    await patiently(worker.call('scan', [ place.music ]))
    expect(query('SELECT path FROM tracks ORDER BY path')).toEqual([{ path: file('NAS/1.mp3') }, { path: file('Zoë/1.mp3') }])
  })

  // Each is one more question to it, if nobody sees that they all lead to the same drive.
  it.skipIf(process.platform === 'win32')('is asked no more for having many links to it', async () => {
    const drivePath = path.join(place.folder, 'NAS')
    await plugIn(drivePath)
    for (let i = 0; i < 40; i++) {
      await mkdir(path.join(drivePath, String(i)), { recursive: true })
      await symlink(path.join(drivePath, String(i)), file(`link-${i}`))
    }
    await put('Zoë/1.mp3')

    goQuiet()

    const { worker } = await openScanner()
    await patiently(worker.call('scan', [ place.music ]))
    expect(drive.asked).toBeLessThan(5)
    expect(query('SELECT path FROM tracks')).toEqual([{ path: file('Zoë/1.mp3') }])
    expect(worker.pushes.filter(({ type }) =>
      type === 'error')).toHaveLength(1)
  })

  it('keeps only what is on it from being written', async () => {
    await plugIn(file('NAS'))

    const [ far, near ] = await Promise.all([ put('NAS/1.mp3'), put('Local/1.mp3') ])
    const { scan }      = await openScanner()
    await scan(file('NAS'), file('Local'))

    const [ before ] = query('SELECT mtime_ms FROM tracks WHERE path = ?', far)

    goQuiet()

    const writer = await openWriter()
    const edit   = async (trackIds: readonly string[], title: string) =>
      await writer.call('update-tracks', { trackIds, patch: { title }, toFile: true })
    const first  = edit([ far ], 'One')
    first.catch(() => {})
    await edit([ near ], 'Two')
    expect((await readFileTags(near)).tags).toMatchObject({ title: 'Two' })

    await expect(patiently(first)).rejects.toThrow(/could not be written: .*does not answer/)
    // Nobody has to wait for that again.
    await expect(edit([ far, near ], 'Three')).rejects.toThrow(/1 of 2 files/)
    expect((await readFileTags(near)).tags).toMatchObject({ title: 'Three' })

    // It gets there after all, if late, and is known to be ours.
    expect(query('SELECT mtime_ms < 0 AS isMarked FROM tracks WHERE path = ?', far)).toEqual([{ isMarked: 1 }])
    wakeUp()
    await vi.waitFor(async () =>
      expect((await readFileTags(far)).tags).toMatchObject({ title: 'One' }))
    await vi.waitFor(() =>
      expect(query('SELECT mtime_ms > ? AS isLater FROM tracks WHERE path = ?', Number(before!.mtime_ms), far)).toEqual([{ isLater: 1 }]))
  })

  it.skipIf(process.platform === 'win32')('is told from what is here by whatever way one gets to it', async () => {
    const drivePath = path.join(place.folder, 'NAS')
    await plugIn(drivePath)
    await mkdir(path.join(drivePath, 'Music'))
    // By a link to a link, and to a folder on it.
    await symlink(drivePath, path.join(place.folder, 'far'))
    await symlink(path.join(place.folder, 'far', 'Music'), file('far'))

    const far  = await put('far/1.mp3')
    const near = await put('Local/1.mp3')
    await (await openScanner()).scan()

    goQuiet()

    const { worker } = await openScanner()
    await put('Local/2.mp3')
    await patiently(worker.call('scan', [ place.music ]))
    expect(query('SELECT count(*) AS n FROM tracks')).toEqual([{ n: 3 }])
    expect(await worker.call('find', [ near ])).toEqual([ near ])

    const writer = await openWriter()
    const stuck  = writer.call('update-tracks', { trackIds: [ far ], patch: { title: 'One' }, toFile: true })
    stuck.catch(() => {})
    await writer.call('update-tracks', { trackIds: [ near ], patch: { title: 'Two' }, toFile: true })
    expect((await readFileTags(near)).tags).toMatchObject({ title: 'Two' })
  })

  it('is waited for once, however many folders of it are in the library', async () => {
    await plugIn(file('NAS'))

    const roots = await Promise.all(Array.from({ length: 30 }, async (_, i) => {
      await mkdir(file(`NAS/${i}`), { recursive: true })
      return file(`NAS/${i}`)
    }))
    await put('Local/1.mp3')

    goQuiet()

    const { worker } = await openScanner()
    await patiently(worker.call('scan', [ ...roots, file('Local') ]))
    // Where they are asked about together there are as many as are let, and that for all of them.
    expect(drive.asked).toBeLessThan(15)
    expect(query('SELECT path FROM tracks')).toEqual([{ path: file('Local/1.mp3') }])
  })
})
