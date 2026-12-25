/** That nothing is lost: not to a drive that is away, a scan at the wrong moment, or a damaged database. */
import { chmod, mkdir, readdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'
import type { ArtworkOutcome } from '../../src/app/services/types'
import { beingWritten } from '../../src/workers/database'
import { readFileTags } from '../../src/workers/file-tags'
import { writeTags } from '../../src/workers/tag-writer'
import { COVER, silentMp3 } from '../helpers/audioFiles'
import { file, openScanner, openWriter, place, put, query, readLibrary, reported, beginWithEmptyLibrary } from '../helpers/libraryOnDisk'
import { loadWorker } from '../helpers/loadWorker'


/** Some machines are. */
const SLOW_MS = 15_000

beginWithEmptyLibrary()

describe('what is not there just now', () => {
  // An edit that lives in the library alone, which is what there is to lose.
  const edit = async (id: string, patch: Readonly<Record<string, unknown>>, toFile = false) => {
    const writer = await openWriter()
    await writer.call('update-tracks', { trackIds: [ id ], patch, toFile })
  }
  const stored = async (name: string) =>
    (await readLibrary()).find(({ id }) =>
      id === file(name))

  it('is kept, for as long as the drive it is on is', async () => {
    const elsewhere = path.join(place.folder, 'drive')
    await mkdir(elsewhere)
    await writeFile(path.join(elsewhere, '1.mp3'), silentMp3())
    await symlink(elsewhere, file('NAS'))
    await symlink(path.join(elsewhere, '1.mp3'), file('single.mp3'))

    const { scan } = await openScanner()
    await scan()
    await edit(file('NAS/1.mp3'), { title: 'Mine' })

    await rename(elsewhere, path.join(place.folder, 'unplugged'))
    expect((await scan()).removed).toEqual([])
    expect(await stored('NAS/1.mp3')).toMatchObject({ title: 'Mine' })

    await rename(path.join(place.folder, 'unplugged'), elsewhere)
    expect((await scan()).tracks).toEqual([])
  })

  it('is kept where a drive would be mounted, which is an empty folder without it', async () => {
    await put('NAS/1.mp3')
    await put('Local/1.mp3')

    const { scan } = await openScanner()
    await scan()

    const db = new DatabaseSync(place.dbPath)
    db.prepare('INSERT OR REPLACE INTO mounts (folder, is_mount) VALUES (?, 1)').run(file('NAS'))
    db.close()

    await rm(file('NAS/1.mp3'))
    await rm(file('Local/1.mp3'))
    expect((await scan()).removed).toEqual([ file('Local/1.mp3') ])
  })

  it('is kept when the drive took the very folder it was mounted at along', async () => {
    await put('USB/1.mp3')
    await put('Local/1.mp3')

    const { scan } = await openScanner()
    await scan()
    query('INSERT OR REPLACE INTO mounts (folder, is_mount) VALUES (?, 1)', file('USB'))

    await rename(file('USB'), path.join(place.folder, 'unplugged'))
    await rm(file('Local'), { recursive: true })
    expect((await scan()).removed).toEqual([ file('Local/1.mp3') ])

    // There was no drive there after all, not any more: from then on it is a folder like any other.
    await rename(path.join(place.folder, 'unplugged'), file('USB'))
    await scan()
    await rm(file('USB'), { recursive: true })
    expect((await scan()).removed).toEqual([ file('USB/1.mp3') ])
  })

  it('is kept if the whole library was never seen to be there, and let go of if it was', async () => {
    await put('1.mp3')

    const { scan } = await openScanner()
    await scan()
    await rm(file('1.mp3'))

    const db = new DatabaseSync(place.dbPath)
    db.exec('DELETE FROM mounts')
    expect((await scan()).removed).toEqual([])

    db.prepare('INSERT INTO mounts (folder, is_mount) VALUES (?, 0)').run(place.music)
    db.close()
    expect((await scan()).removed).toEqual([ file('1.mp3') ])
  })

  it('goes by the time of a file from before there were any', async () => {
    await utimes(await put('1.mp3'), new Date('1950-05-05'), new Date('1950-05-05'))

    const { worker, scan } = await openScanner()
    expect((await scan()).tracks).toHaveLength(1)

    await worker.call('scan', [ place.music ])
    expect(worker.pushes.map(({ type }) =>
      type)).not.toContain('error')
    expect(reported(worker).tracks).toEqual([])
  })

  it('hears of what another program changed about a file, right before we did', async () => {
    const id       = await put('1.mp3', { title: 'Old' })
    const { scan } = await openScanner()
    await scan()

    await writeTags(id, { album: 'Theirs' })
    await utimes(id, new Date(), new Date(Date.now() + 5000))
    await (await openWriter()).call('update-tracks', { trackIds: [ id ], patch: { title: 'Ours' }, toFile: true })
    expect((await scan()).tracks).toEqual([ expect.objectContaining({ title: 'Ours', album: 'Theirs' }) ])
  })

  it.skipIf(process.getuid?.() === 0 || process.platform === 'win32')('keeps the tags of a file that cannot be opened for a while', async () => {
    const id       = await put('1.mp3', { title: 'Real' })
    const { scan } = await openScanner()
    await scan()

    await utimes(id, new Date(), new Date(Date.now() + 5000))
    await chmod(id, 0)
    await scan()
    expect(await stored('1.mp3')).toMatchObject({ title: 'Real' })

    await chmod(id, 0o644)
    await writeTags(id, { title: 'Newer' })
    expect((await scan()).tracks).toEqual([ expect.objectContaining({ title: 'Newer' }) ])
  })

  it('tells what it was not allowed to read from what it does not understand', async () => {
    await expect(readFileTags(file('gone.mp3'))).rejects.toThrow('ENOENT')

    await writeFile(file('noise.mp3'), 'not place.music at all')
    expect((await readFileTags(file('noise.mp3'))).tags).toMatchObject({ title: 'noise' })
  })

  it('has a rating outlive what other programs do to the file, unless they give one', async () => {
    const id       = await put('1.mp3')
    const { scan } = await openScanner()
    await scan()
    await edit(id, { rating: 5 })

    await writeTags(id, { title: 'Tidied up' })
    await utimes(id, new Date(), new Date(Date.now() + 5000))
    await scan()
    expect(await stored('1.mp3')).toMatchObject({ title: 'Tidied up', rating: 5 })

    await writeTags(id, { rating: 2 })
    await utimes(id, new Date(), new Date(Date.now() + 10_000))
    await scan()
    expect(await stored('1.mp3')).toMatchObject({ rating: 2 })
  })

  // It is in the library already, and the file has the old tags for as long as that takes.
  it('leaves alone what is being written as a scan begins', async () => {
    const id       = await put('1.mp3', { title: 'Old' })
    const { scan } = await openScanner(7)
    await scan()
    await edit(id, { title: 'New' })
    query('UPDATE tracks SET mtime_ms = ?', beingWritten({ dbPath: '', session: 7 }))

    expect((await scan()).tracks).toEqual([])
    expect(await stored('1.mp3')).toMatchObject({ title: 'New' })
    expect(query('SELECT mtime_ms AS at FROM tracks')).toEqual([{ at: beingWritten({ dbPath: '', session: 7 }) }])
  })

  it('keeps an edit that the app went away in the middle of writing, and goes on from there', async () => {
    const id       = await put('1.mp3', { title: 'Old' })
    const { scan } = await openScanner(8)
    await scan()
    await edit(id, { title: 'New' })
    query('UPDATE tracks SET mtime_ms = ?', beingWritten({ dbPath: '', session: 7 }))

    expect((await scan()).tracks).toEqual([])
    expect(await stored('1.mp3')).toMatchObject({ title: 'New' })

    await writeTags(id, { title: 'Newer' })
    await utimes(id, new Date(), new Date(Date.now() + 5000))
    expect((await scan()).tracks).toEqual([ expect.objectContaining({ title: 'Newer' }) ])
  })

  it('does not take back an edit that goes into a file while it is being scanned', async () => {
    await Promise.all(Array.from({ length: 2000 }, (_, i) =>
      put(`${i}.mp3`)))

    const { worker, scan } = await openScanner()
    await scan()

    // The ones the scan will come to last.
    const edited = (await readdir(place.music)).slice(-3).map(file)
    const writer = await openWriter()
    await writer.call('update-tracks', { trackIds: edited, patch: { title: 'Only here' }, toFile: false })

    const scanning = worker.call('scan', [ place.music ])
    await vi.waitFor(() =>
      expect(worker.pushes).toContainEqual({ type: 'scan-start' }), { interval: 1 })
    await writer.call('update-tracks', { trackIds: edited, patch: { genre: 'Jazz' }, toFile: true })
    await scanning

    expect((await readLibrary()).filter(({ title }) =>
      title === 'Only here')).toHaveLength(edited.length)
  })
})

describe('looking for covers beside the music', { timeout: 4 * SLOW_MS }, () => {
  // Folders that all get a cover, big enough for looking at them to take a moment.
  async function crowd (count: number) {
    const folders = Array.from({ length: count }, (_, i) =>
      `${String(i).padStart(3, '0')}`)
    for (const name of folders)
      await put(`${name}/1.mp3`)

    const { worker, scan } = await openScanner()
    await scan()
    for (const name of folders)
      await writeFile(file(`${name}/cover.jpg`), Buffer.concat([ COVER, Buffer.from(name), Buffer.alloc(300_000) ]))

    const scanning = worker.call('scan', [ place.music ])
    await vi.waitFor(() =>
      expect(query('SELECT count(*) AS n FROM folder_art')[0]?.n).toBeGreaterThan(1), { interval: 5, timeout: SLOW_MS })
    return { worker, scanning, last: file(`${folders.at(-1)}/1.mp3`) }
  }

  const covered = () =>
    query('SELECT count(*) AS n FROM tracks JOIN artwork ON artwork.id = tracks.art_id')[0]?.n

  it('does not go over what somebody chooses meanwhile, nor lose a cover to that', async () => {
    const { worker, scanning, last } = await crowd(150)
    // Not before: looking at the library over and over takes for ever with these, on Windows.
    vi.useFakeTimers({ toFake: [ 'setTimeout' ], shouldAdvanceTime: true, advanceTimeDelta: 5 })
    try {
      const writer    = await openWriter()
      const { artId } = await writer.call<ArtworkOutcome>('set-artwork', { trackIds: [ last ], picture: { mime: 'image/png', data: COVER }, toFile: false })
      // Which has the covers nothing uses dropped, a little later.
      vi.advanceTimersByTime(6000)
      await scanning

      expect(worker.pushes).toContainEqual({ type: 'scan-done', totalCount: 150 })
      expect(query('SELECT art_id AS artId, art_from AS whose FROM tracks WHERE id = ?', last)).toEqual([{ artId, whose: 2 }])
      expect(covered()).toBe(150)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('is not put off by a track that is not there any more', async () => {
    const { worker, scanning, last } = await crowd(100)
    await (await openWriter()).call('forget-tracks', [ last ])
    await scanning

    expect(worker.pushes.filter(({ type }) =>
      type === 'error')).toEqual([])
    expect(covered()).toBe(99)
  })

  it('gives way to a newer scan', async () => {
    const { worker, scanning } = await crowd(300)
    const newer                = worker.call('scan', [ place.music ])
    await scanning
    expect(query('SELECT count(*) AS n FROM folder_art')[0]?.n).toBeLessThan(300)
    await newer
    expect(covered()).toBe(300)
  })

  it('leaves a chosen cover where it is when another program writes tags', async () => {
    const id = await put('A/1.mp3')
    await writeFile(file('A/cover.jpg'), COVER)

    const { scan } = await openScanner()
    await scan()

    const { artId } = await (await openWriter()).call<ArtworkOutcome>('set-artwork', { trackIds: [ id ], picture: { mime: 'image/png', data: Buffer.from('mine') }, toFile: false })

    await writeTags(id, { title: 'Tidied up' })
    await utimes(id, new Date(), new Date(Date.now() + 5000))
    expect((await scan()).tracks).toEqual([ expect.objectContaining({ title: 'Tidied up', artId }) ])
  })
})

describe('a library that cannot be read any more', () => {
  const kept = async () =>
    (await readdir(place.folder)).filter(name =>
      name.includes('.damaged-') && !name.endsWith('-wal'))

  it('is set aside, once, and begun anew from the files', async () => {
    await put('1.mp3', { title: 'One' })
    await writeFile(place.dbPath, 'this was a database once, and is not one now'.repeat(100))

    const reader = await loadWorker('db-reader', { dbPath: place.dbPath })
    await reader.call('load')

    const { worker, scan } = await openScanner()
    await worker.call('scan', [ place.music ])

    const [ name, ...more ] = await kept()
    expect(more).toEqual([])
    expect(await readFile(path.join(place.folder, name!), 'utf8')).toContain('a database once')
    expect(reader.pushes).toEqual([{ type: 'error', message: expect.stringContaining(name!) }])
    expect((await scan()).tracks).toEqual([ expect.objectContaining({ title: 'One' }) ])
    expect(await readLibrary()).toEqual([ expect.objectContaining({ title: 'One' }) ])
  })

  it('is so as well if that had been begun before', async () => {
    await put('1.mp3')

    const contents = 'not a database either'.repeat(100)
    await writeFile(place.dbPath, contents)

    const { mtimeMs } = await stat(place.dbPath)
    await writeFile(`${place.dbPath}.damaged-${Math.round(mtimeMs)}`, contents.slice(0, 10))

    const { scan } = await openScanner()
    expect((await scan()).tracks).toHaveLength(1)
  })

  // Every start is in one and the same process here, and Windows does not have an open file moved.
  it.skipIf(process.platform === 'win32')('is made anew by the next start where the damage is found only later', async () => {
    for (let i = 0; i < 400; i++)
      await put(`${i}.mp3`, i % 100 === 0 ? { comment: 'x'.repeat(5000) } : undefined)

    const { scan } = await openScanner()
    await scan()
    query('PRAGMA wal_checkpoint(TRUNCATE)')

    const bytes = await readFile(place.dbPath)
    bytes.fill(0xff, 4096 * 6, bytes.length - 4096)
    await writeFile(place.dbPath, bytes)

    const { worker } = await openScanner()
    await worker.call('scan', [ place.music ])
    expect(worker.pushes).toContainEqual({ type: 'error', message: expect.stringContaining('open it again') })
    expect(await kept()).toEqual([])

    // Not by one that is only started again meanwhile, for the others have it open.
    await (await openScanner()).scan()
    expect(await kept()).toEqual([])

    const next = await openScanner(2)
    expect((await next.scan()).tracks).toHaveLength(400)
    expect(await kept()).toHaveLength(1)

    const after = await openScanner()
    expect((await after.scan()).tracks).toEqual([])
    expect(await kept()).toHaveLength(1)
  })
})
