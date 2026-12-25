/** The scanner, the reader and the writer, over a real database and real files. */
import {
  chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, utimes, writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { parseFile } from 'music-metadata/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArtworkOutcome, Track } from '../../src/app/services/types'
import { readFileTags } from '../../src/workers/file-tags'
import { writePicture, writeTags } from '../../src/workers/tag-writer'
import { COVER, silentMp3 } from '../helpers/audioFiles'
import { loadWorker } from '../helpers/loadWorker'
import type { LoadedWorker } from '../helpers/loadWorker'


let folder: string
let music: string
let dbPath: string

const file = (name: string) =>
  path.join(music, name)

async function put (name: string, tags?: Readonly<Record<string, unknown>>): Promise<string> {
  await mkdir(path.dirname(file(name)), { recursive: true })
  await writeFile(file(name), silentMp3())
  if (tags)
    await writeTags(file(name), tags)
  return file(name)
}

const patches = (worker: LoadedWorker) =>
  worker.pushes.filter(({ type }) =>
    type === 'patch') as unknown as { tracks: Track[]; removed: string[] }[]

/** Everything a scan reported, then forgotten so the next one starts clean. */
function reported (worker: LoadedWorker) {
  const seen           = patches(worker)
  const done           = worker.pushes.at(-1)
  worker.pushes.length = 0

  return {
    done,
    tracks: seen.flatMap(({ tracks }) =>
      tracks),
    removed: seen.flatMap(({ removed }) =>
      removed),
  }
}

async function openScanner () {
  const worker = await loadWorker('scanner-worker', { dbPath })
  return {
    worker,
    scan: async (...roots: readonly string[]) => {
      await worker.call('scan', roots.length > 0 ? roots : [ music ])
      return reported(worker)
    },
  }
}

async function readLibrary (): Promise<Track[]> {
  const reader = await loadWorker('db-reader', { dbPath })
  await reader.call('load')
  return (reader.events as { tracks: Track[] }[]).flatMap(({ tracks }) =>
    tracks)
}

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-'))
  music  = path.join(folder, 'music')
  dbPath = path.join(folder, 'library.db')
  await mkdir(music)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

describe('opening files', () => {
  it('finds them wherever they are, folders in order, and keeps nothing of what is not in the library', async () => {
    const { worker, scan } = await openScanner()
    const filed            = await put('filed.mp3', { title: 'Filed' })
    await scan()

    const elsewhere = path.join(folder, 'elsewhere')
    await mkdir(elsewhere)
    for (const name of [ '10.mp3', '9.mp3' ])
      await writeFile(path.join(elsewhere, name), silentMp3())
    await writeTags(path.join(elsewhere, '9.mp3'), { title: 'Nine', lyrics: 'la' })
    await writePicture(path.join(elsewhere, '9.mp3'), { mime: 'image/png', data: COVER })
    await writeFile(path.join(elsewhere, 'notes.txt'), 'x')

    const files  = await worker.call<string[]>('find', [ filed, path.join(folder, 'missing.mp3'), elsewhere ])
    const tracks = await worker.call<Track[]>('describe', files)

    expect(tracks.map(({ id }) =>
      path.basename(id))).toEqual([ 'filed.mp3', '9.mp3', '10.mp3' ])
    expect(tracks[0]?.addedAt).toBeGreaterThan(0)
    expect(tracks[1]).toMatchObject({ title: 'Nine', lyrics: 'la', artId: `file:${path.join(elsewhere, '9.mp3')}` })
    expect(tracks[2]).not.toHaveProperty('artId', expect.anything())
    expect(await worker.call('cover', tracks[1]!.id)).toEqual({ mime: 'image/png', data: new Uint8Array(COVER) })
    expect(await readLibrary()).toHaveLength(1)
  })
})

describe('what is not there just now', () => {
  // An edit that lives in the library alone, which is what there is to lose.
  const edit = async (id: string, patch: Readonly<Record<string, unknown>>, toFile = false) => {
    const writer = await loadWorker('db-writer', { dbPath })
    await writer.call('update-tracks', { trackIds: [ id ], patch, toFile })
  }
  const stored = async (name: string) =>
    (await readLibrary()).find(({ id }) =>
      id === file(name))

  it('is kept, for as long as the drive it is on is', async () => {
    const elsewhere = path.join(folder, 'drive')
    await mkdir(elsewhere)
    await writeFile(path.join(elsewhere, '1.mp3'), silentMp3())
    await symlink(elsewhere, file('NAS'))
    await symlink(path.join(elsewhere, '1.mp3'), file('single.mp3'))

    const { scan } = await openScanner()
    await scan()
    await edit(file('NAS/1.mp3'), { title: 'Mine' })

    await rename(elsewhere, path.join(folder, 'unplugged'))
    expect((await scan()).removed).toEqual([])
    expect(await stored('NAS/1.mp3')).toMatchObject({ title: 'Mine' })

    await rename(path.join(folder, 'unplugged'), elsewhere)
    expect((await scan()).tracks).toEqual([])
  })

  it('is kept where a drive would be mounted, which is an empty folder without it', async () => {
    await put('NAS/1.mp3')
    await put('Local/1.mp3')

    const { scan } = await openScanner()
    await scan()

    const db = new DatabaseSync(dbPath)
    db.prepare('INSERT OR REPLACE INTO mounts VALUES (?, 1)').run(file('NAS'))
    db.close()

    await rm(file('NAS/1.mp3'))
    await rm(file('Local/1.mp3'))
    expect((await scan()).removed).toEqual([ file('Local/1.mp3') ])
  })

  it('is kept if the whole library was never seen to be there, and let go of if it was', async () => {
    await put('1.mp3')

    const { scan } = await openScanner()
    await scan()
    await rm(file('1.mp3'))

    const db = new DatabaseSync(dbPath)
    db.exec('DELETE FROM mounts')
    expect((await scan()).removed).toEqual([])

    db.prepare('INSERT INTO mounts VALUES (?, 0)').run(music)
    db.close()
    expect((await scan()).removed).toEqual([ file('1.mp3') ])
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

    await writeFile(file('noise.mp3'), 'not music at all')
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

  it('does not take back an edit that goes into a file while it is being scanned', async () => {
    await Promise.all(Array.from({ length: 2000 }, (_, i) =>
      put(`${i}.mp3`)))

    const { worker, scan } = await openScanner()
    await scan()

    // The ones the scan will come to last.
    const edited = (await readdir(music)).slice(-3).map(file)
    const writer = await loadWorker('db-writer', { dbPath })
    await writer.call('update-tracks', { trackIds: edited, patch: { title: 'Only here' }, toFile: false })

    const scanning = worker.call('scan', [ music ])
    await vi.waitFor(() =>
      expect(worker.pushes).toContainEqual({ type: 'scan-start' }), { interval: 1 })
    await writer.call('update-tracks', { trackIds: edited, patch: { genre: 'Jazz' }, toFile: true })
    await scanning

    expect((await readLibrary()).filter(({ title }) =>
      title === 'Only here')).toHaveLength(edited.length)
  })
})

describe('covers that lie in the folder', () => {
  const OTHER = Buffer.from([ ...COVER, 0 ])
  const artOf = (tracks: readonly Track[], name: string) =>
    tracks.find(({ id }) =>
      id === file(name))?.artId
  const picture = async (artId: string | undefined) => {
    const reader = await loadWorker('db-reader', { dbPath })
    return (await reader.call<{ data: Uint8Array } | null>('artwork', artId))?.data
  }
  const lay = async (name: string, data: Uint8Array = COVER) => {
    await mkdir(path.dirname(file(name)), { recursive: true })
    await writeFile(file(name), data)
  }

  it('are for what has none itself, the discs of a record included', async () => {
    await put('Bare/1.mp3')
    await lay('Bare/Folder.JPG')
    await put('Own/1.mp3')
    await writePicture(file('Own/1.mp3'), { mime: 'image/png', data: OTHER })
    await lay('Own/cover.png')
    await put('Box/CD 2/1.mp3')
    await lay('Box/cover.png')
    await put('None/1.mp3')
    await lay('None/holiday.jpg')

    const { scan }   = await openScanner()
    const { tracks } = await scan()
    expect(await picture(artOf(tracks, 'Bare/1.mp3'))).toEqual(new Uint8Array(COVER))
    expect(await picture(artOf(tracks, 'Own/1.mp3'))).toEqual(new Uint8Array(OTHER))
    expect(artOf(tracks, 'Box/CD 2/1.mp3')).toBe(artOf(tracks, 'Bare/1.mp3'))
    expect(artOf(tracks, 'None/1.mp3')).toBeUndefined()

    expect((await scan()).tracks).toEqual([])
  })

  it('come, change and go without the music having changed', async () => {
    await put('Album/1.mp3', { title: 'One' })

    const { scan } = await openScanner()
    await scan()

    await lay('Album/cover.jpg')

    const first = (await scan()).tracks
    expect(first).toHaveLength(1)
    expect(first[0]).toMatchObject({ title: 'One', artId: expect.any(String) })

    await lay('Album/cover.jpg', OTHER)
    await utimes(file('Album/cover.jpg'), new Date(), new Date(Date.now() + 5000))

    const second = (await scan()).tracks
    expect(await picture(second[0]?.artId)).toEqual(new Uint8Array(OTHER))
    expect(await picture(first[0]?.artId)).toBeUndefined()

    await rm(file('Album/cover.jpg'))
    expect((await scan()).tracks).toEqual([ expect.not.objectContaining({ artId: expect.anything() }) ])
    expect((await scan()).tracks).toEqual([])
  })

  it('do not come back over what somebody chose', async () => {
    const id = await put('Album/1.mp3')
    await lay('Album/cover.jpg')

    const { scan } = await openScanner()
    await scan()

    const writer = await loadWorker('db-writer', { dbPath })
    await writer.call('set-artwork', { trackIds: [ id ], picture: null, toFile: false })
    expect((await scan()).tracks).toEqual([])
    expect((await readLibrary())[0]?.artId).toBeUndefined()
  })

  it('are shown for a file that is only opened, too', async () => {
    const { worker } = await openScanner()
    const elsewhere  = path.join(folder, 'elsewhere')
    await mkdir(elsewhere)
    await writeFile(path.join(elsewhere, '1.mp3'), silentMp3())
    await writeFile(path.join(elsewhere, 'front.webp'), COVER)

    const loose     = path.join(elsewhere, '1.mp3')
    const [ track ] = await worker.call<Track[]>('describe', [ loose ])
    expect(track?.artId).toBe(`file:${loose}`)
    expect(await worker.call('cover', loose)).toEqual({ mime: 'image/webp', data: new Uint8Array(COVER) })
  })
})

describe('scanning', () => {
  it('finds audio by its tags, or failing those by its name', async () => {
    await put('Album/one.mp3', { title: 'One', artist: 'Someone', trackNumber: 1, lyrics: 'la' })
    await put('02 - Other - Two (1999).mp3')
    await put('.hidden/three.mp3')
    await put('._one.mp3')
    await writeFile(file('cover.jpg'), COVER)

    const { scan }         = await openScanner()
    const { tracks, done } = await scan()

    expect(done).toEqual({ type: 'scan-done', totalCount: 2 })
    expect(tracks).toHaveLength(2)
    expect(tracks).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: 'One', artist: 'Someone', album: 'Album', trackNumber: 1, format: 'MP3' }),
      expect.objectContaining({ title: 'Two (1999)', artist: 'Other', year: 1999, trackNumber: 2 }),
    ]))
    expect(tracks[0]).not.toHaveProperty('lyrics')
    expect(tracks[0]?.addedAt).toBeGreaterThan(0)
  })

  it('says nothing about a folder that has not changed', async () => {
    await put('one.mp3')

    const { scan } = await openScanner()
    await scan()

    expect(await scan()).toMatchObject({ tracks: [], removed: []})
  })

  it('reports only what is new, changed or gone', async () => {
    const [ kept, changed, gone ] = await Promise.all([ put('kept.mp3'), put('changed.mp3'), put('gone.mp3') ])
    const { scan }                = await openScanner()
    await scan()

    await writeTags(changed, { title: 'Changed' })
    await utimes(changed, new Date(), new Date(Date.now() + 5000))
    await rm(gone)

    const added               = await put('added.mp3')
    const { tracks, removed } = await scan()

    expect(tracks.map(({ id }) =>
      id).sort()).toEqual([ added, changed ].sort())
    expect(removed).toEqual([ gone ])
    expect((await readLibrary()).map(({ id }) =>
      id).sort()).toEqual([ added, changed, kept ].sort())
  })

  it('reports a changed file with what only the library knows of it', async () => {
    const track     = await put('one.mp3', { title: 'One' })
    const { scan }  = await openScanner()
    const writer    = await loadWorker('db-writer', { dbPath })
    const [ first ] = (await scan()).tracks

    // Listened to, and then given a new title by another program.
    await writer.call('update-tracks', { trackIds: [ track ], patch: { playCount: 3, playedAt: 5 }, toFile: false })
    await writeTags(track, { title: 'Two' })
    await utimes(track, new Date(), new Date(Date.now() + 5000))

    const { tracks } = await scan()
    expect(tracks).toMatchObject([{ title: 'Two', playCount: 3, playedAt: 5, addedAt: first?.addedAt }])
    expect(await readLibrary()).toMatchObject([{ title: 'Two', playCount: 3, playedAt: 5 }])
  })

  /* An unplugged drive looks exactly like an emptied one, and is not one. */
  it('never forgets files because their folder could not be read', async () => {
    const track    = await put('drive/one.mp3')
    const { scan } = await openScanner()
    await scan(file('drive'))
    await rename(file('drive'), file('unplugged'))

    expect(await scan(file('drive'))).toMatchObject({ removed: []})
    expect(await readLibrary()).toMatchObject([{ id: track }])
  })

  it('stores a cover once, however many tracks carry it', async () => {
    for (const name of [ 'a.mp3', 'b.mp3' ])
      await writePicture(await put(name), { mime: 'image/png', data: COVER })

    const { scan }   = await openScanner()
    const { tracks } = await scan()
    const [ a, b ]   = tracks

    expect(a?.artId).toMatch(/^[0-9a-f]{40}$/)
    expect(b?.artId).toBe(a?.artId)

    const reader = await loadWorker('db-reader', { dbPath })
    expect(await reader.call('artwork', a?.artId)).toEqual({ mime: 'image/png', data: new Uint8Array(COVER) })
    expect(await reader.call('artwork', 'unknown')).toBeNull()
  })

  it('lets the newest request win', async () => {
    await put('one/1.mp3')
    await put('two/2.mp3')

    const { worker } = await openScanner()

    await Promise.all([
      worker.call('scan', [ file('one') ]),
      worker.call('scan', [ file('two') ]),
    ])
    expect(worker.pushes.filter(({ type }) =>
      type === 'scan-done')).toEqual([{ type: 'scan-done', totalCount: 1 }])
    expect(reported(worker).tracks.map(({ id }) =>
      id)).toContain(file('two/2.mp3'))
  })

  it('notices a file that appears while the app is running', async () => {
    const { worker, scan } = await openScanner()
    await scan()

    const added = await put('new.mp3')

    await vi.waitFor(() =>
      expect(patches(worker).flatMap(({ tracks }) =>
        tracks)).toMatchObject([{ id: added }]), { timeout: 10_000, interval: 100 })
    await scan(file('elsewhere'))
  }, 15_000)

  it('has what is called after three dots, and nothing that is hidden', async () => {
    await put('...And Justice for All/01.mp3')
    await put('...Baby One More Time.mp3')
    await put('.Trash/02.mp3')

    const { scan } = await openScanner()
    expect((await scan()).tracks).toHaveLength(2)
  })

  // Only what happens afterwards can be watched for, and a first scan may take minutes.
  it('notices what arrives while the first scan is still going', async () => {
    for (let i = 0; i < 300; i++)
      await put(`a/${i}.mp3`)

    const { worker } = await openScanner()

    const scanning = worker.call('scan', [ music ])
    await vi.waitFor(() =>
      expect(patches(worker).length).toBeGreaterThan(0))
    await put('a/late.mp3', { title: 'Late' })
    await scanning

    await vi.waitFor(() =>
      expect(patches(worker).flatMap(({ tracks }) =>
        tracks)).toContainEqual(expect.objectContaining({ title: 'Late' })), { timeout: 10_000 })
  })

  it('notices a folder that goes, whatever it is called', async () => {
    for (const name of [ 'Dr. Dre', 'Vol. 2', 'R.E.M.', 'v1.0' ])
      await put(`${name}/01.mp3`)

    const { worker, scan } = await openScanner()
    await scan()

    // What nobody here cares for, over and over.
    const chatter = setInterval(() =>
      void writeFile(file('download.part'), String(Math.random())), 200)
    for (const name of [ 'Dr. Dre', 'Vol. 2', 'R.E.M.', 'v1.0' ])
      await rename(file(name), path.join(folder, name))

    try {
      await vi.waitFor(() =>
        expect(patches(worker).flatMap(({ removed }) =>
          removed)).toHaveLength(4), { timeout: 10_000 })
    }
    finally {
      clearInterval(chatter)
    }
  })
})


describe('a library from before covers had their own table', () => {
  it('moves them out, once, and keeps the edits', async () => {
    const track = await put('one.mp3')
    const old   = new DatabaseSync(dbPath)
    old.exec(`CREATE TABLE tracks (
      id TEXT PRIMARY KEY, path TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
      duration REAL, format TEXT, size INTEGER, cover_color TEXT, album_art TEXT, mtime_ms INTEGER NOT NULL DEFAULT 0
    )`)

    const { mtimeMs } = await (await import('node:fs/promises')).stat(track)
    old.prepare('INSERT INTO tracks (id, path, title, artist, album, album_art, mtime_ms) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(track, track, 'Edited by hand', 'X', 'Y', `data:image/png;base64,${COVER.toString('base64')}`, mtimeMs)
    old.close()

    const { scan }   = await openScanner()
    const { tracks } = await scan()

    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({ title: 'Edited by hand', artId: expect.any(String) })
    expect(await scan()).toMatchObject({ tracks: []})

    const reader = await loadWorker('db-reader', { dbPath })
    expect(await reader.call('artwork', tracks[0]?.artId)).toMatchObject({ mime: 'image/png' })
  })
})

describe('a library that cannot be read any more', () => {
  it('is set aside, once, and begun anew from the files', async () => {
    await put('1.mp3', { title: 'One' })
    await writeFile(dbPath, 'this was a database once, and is not one now'.repeat(100))

    const reader = await loadWorker('db-reader', { dbPath })
    await reader.call('load')

    const { worker } = await openScanner()
    await worker.call('scan', [ music ])

    const kept = (await readdir(folder)).filter(name =>
      name.includes('.damaged-'))
    expect(kept).toHaveLength(1)
    expect(await readFile(path.join(folder, kept[0]!), 'utf8')).toContain('a database once')
    expect(reader.pushes).toEqual([{ type: 'error', message: expect.stringContaining(kept[0]!) }])
    expect(worker.pushes).not.toContainEqual(expect.objectContaining({ type: 'error' }))
    expect(await readLibrary()).toEqual([ expect.objectContaining({ title: 'One' }) ])
  })
})

describe('the reader', () => {
  it('streams rows in batches, in title order', async () => {
    await Promise.all(Array.from({ length: 230 }, (_, i) =>
      put(`${i}.mp3`, { title: `Song ${String(i).padStart(3, '0')}` })))
    await (await openScanner()).scan()

    const reader = await loadWorker('db-reader', { dbPath })
    expect(await reader.call('load')).toBe(230)

    const batches = reader.events as { type: string; tracks: Track[] }[]
    expect(batches.map(({ tracks }) =>
      tracks.length)).toEqual([ 200, 30 ])
    expect(batches[1]?.tracks.at(-1)?.title).toBe('Song 229')
  })

  it('finds lyrics in the tags, or in a file beside the track', async () => {
    const tagged = await put('tagged.mp3', { lyrics: 'In the tag' })
    const beside = await put('beside.mp3')
    await writeFile(file('beside.lrc'), '[00:01.00]In the file\n')
    await (await openScanner()).scan()

    const reader = await loadWorker('db-reader', { dbPath })

    expect(await reader.call('track', tagged)).toMatchObject({ lyrics: 'In the tag' })
    expect(await reader.call('track', beside)).toMatchObject({ lyrics: '[00:01.00]In the file' })
    expect(await reader.call('track', '/nowhere.mp3')).toBeNull()
  })

  it('discards a waveform once its file has changed', async () => {
    const track = await put('one.mp3')
    await (await openScanner()).scan()

    const reader = await loadWorker('db-reader', { dbPath })
    const writer = await loadWorker('db-writer', { dbPath })
    const kept   = { bars: Uint8Array.from([ 1, 2, 3 ]), gain: -4.5 }

    expect(await reader.call('waveform', track)).toBeNull()
    await writer.call('save-waveform', { trackId: track, ...kept })
    expect(await reader.call('waveform', track)).toEqual(kept)

    await utimes(track, new Date(), new Date(Date.now() + 5000))
    expect(await reader.call('waveform', track)).toBeNull()
  })
})

describe('the writer', () => {
  it('keeps an edit in the library, where a rescan leaves it alone', async () => {
    const track    = await put('one.mp3', { title: 'Before' })
    const { scan } = await openScanner()
    await scan()

    const before = await readFile(track)
    const writer = await loadWorker('db-writer', { dbPath })
    await writer.call('update-tracks', { trackIds: [ track ], patch: { title: 'After', path: '/evil' }, toFile: false })

    expect(await scan()).toMatchObject({ tracks: []})
    expect(await readLibrary()).toMatchObject([{ id: track, path: track, title: 'After' }])
    expect(await readFile(track)).toEqual(before)
  })

  it('writes it into the file when asked, without that reading as a change', async () => {
    const track    = await put('one.mp3', { title: 'Before', artist: 'Someone' })
    const { scan } = await openScanner()
    await scan()

    const writer = await loadWorker('db-writer', { dbPath })
    await writer.call('update-tracks', { trackIds: [ track ], patch: { title: 'After' }, toFile: true })

    expect((await parseFile(track)).common).toMatchObject({ title: 'After', artist: 'Someone' })
    expect(await scan()).toMatchObject({ tracks: []})
  })

  it('says so when the file cannot be written, and keeps the edit', async () => {
    const track = await put('one.mp3')
    await (await openScanner()).scan()
    await rm(track)

    const writer = await loadWorker('db-writer', { dbPath })

    await expect(writer.call('update-tracks', { trackIds: [ track ], patch: { title: 'After' }, toFile: true }))
      .rejects.toThrow(/saved to the library/)
    expect(await readLibrary()).toMatchObject([{ title: 'After' }])
  })

  it('edits many at once, and lets no file that refuses keep it from the rest', async () => {
    const [ one, gone, three ] = await Promise.all([ put('1.mp3'), put('2.mp3'), put('3.mp3') ])
    await (await openScanner()).scan()
    await rm(gone)

    const trackIds = [ one, gone, three ]
    const writer   = await loadWorker('db-writer', { dbPath })
    await expect(writer.call('update-tracks', { trackIds, patch: { album: 'Same' }, toFile: true }))
      .rejects.toThrow(/1 of 3 files could not be written/)

    const { artId, problem } = await writer.call<ArtworkOutcome>('set-artwork', { trackIds, picture: { mime: 'image/png', data: COVER }, toFile: true })
    expect(problem).toMatch(/1 of 3 files/)

    expect((await readLibrary()).map(track =>
      [ track.album, track.artId ])).toEqual(trackIds.map(() =>
      [ 'Same', artId ]))
    for (const track of [ one, three ])
      expect((await parseFile(track)).common).toMatchObject({ album: 'Same', picture: [{ format: 'image/png' }]})
    // Heard from once per file: quitting waits for as long as it is.
    expect(writer.events).toHaveLength(6)
  })

  it('leaves in a file what was asked for last, however busy it was then', async () => {
    const tracks = await Promise.all(Array.from({ length: 30 }, (_, i) =>
      put(`${i}.mp3`, { title: `${i}` })))
    await (await openScanner()).scan()

    const last   = tracks.at(-1)!
    const writer = await loadWorker('db-writer', { dbPath })
    const edit   = (trackIds: readonly string[], patch: Readonly<Record<string, unknown>>) =>
      writer.call('update-tracks', { trackIds, patch, toFile: true })

    // A whole album, and then second thoughts about one of it before that is done.
    await Promise.all([ edit(tracks, { rating: 3, mood: 'calm' }), edit([ last ], { rating: 5 }), edit([ last ], { genre: 'Jazz' }) ])
    expect((await readLibrary()).find(({ id }) =>
      id === last)).toMatchObject({ rating: 5, genre: 'Jazz' })

    const { common } = await parseFile(last)
    expect(common).toMatchObject({ genres: [ 'Jazz' ], mood: 'calm' })
    expect(common.rating?.[0]?.rating).toBe(1)
  })

  it('replaces and clears a cover, and does not keep the old one', async () => {
    const track = await put('one.mp3')
    await (await openScanner()).scan()

    const writer             = await loadWorker('db-writer', { dbPath })
    const reader             = await loadWorker('db-reader', { dbPath })
    const { artId, problem } = await writer.call<ArtworkOutcome>('set-artwork', { trackIds: [ track ], picture: { mime: 'image/png', data: COVER }, toFile: true })

    expect(problem).toBeNull()

    expect((await parseFile(track)).common.picture).toHaveLength(1)
    expect(await readLibrary()).toMatchObject([{ artId }])

    vi.useFakeTimers({ toFake: [ 'setTimeout', 'clearTimeout' ]})
    await writer.call('set-artwork', { trackIds: [ track ], picture: null, toFile: true })
    // The page may still be showing it.
    expect(await reader.call('artwork', artId)).not.toBeNull()
    vi.runAllTimers()
    vi.useRealTimers()
    expect(await reader.call('artwork', artId)).toBeNull()
    expect((await parseFile(track)).common.picture).toBeUndefined()
  })

  it('forgets folders and tracks', async () => {
    const [ one, two, three ] = await Promise.all([ put('a/1.mp3'), put('a b/2.mp3'), put('c/3.mp3') ])
    await (await openScanner()).scan()

    const writer = await loadWorker('db-writer', { dbPath })

    expect(await writer.call('forget-roots', { roots: [ file('a') ], remaining: []})).toBe(1)
    expect((await readLibrary()).map(({ id }) =>
      id)).toEqual(expect.arrayContaining([ two, three ]))
    expect(await writer.call('forget-tracks', [ two, one ])).toBe(1)
    expect(await writer.call('forget-roots', { roots: [], remaining: []})).toBe(0)
    expect(await writer.call('forget-roots', { roots: [ music ], remaining: [ file('c') ]})).toBe(0)
    expect(await readLibrary()).toMatchObject([{ id: three }])
  })
})

describe('the analysis worker', () => {
  const analysis = { version: 1, duration: 1, tempo: {}, key: {}, beats: [], chords: [], warnings: []}

  /** A stand-in for the external analyzer: a shell script. */
  async function openAnalyzer (script: string) {
    const root     = path.join(folder, 'tools')
    const resolver = path.join(root, 'resolver.sh')
    await mkdir(path.join(root, 'backend'), { recursive: true })
    await writeFile(path.join(root, 'backend/analyze.py'), '')
    await writeFile(resolver, script)
    await chmod(resolver, 0o755)
    return await loadWorker('analysis-worker', { dbPath, analyzerRoot: root, pythonPath: '/bin/sh', resolverPath: resolver })
  }

  it('answers from what is stored, and admits when there is nothing to ask', async () => {
    const track = await put('one.mp3')
    await (await openScanner()).scan()

    const worker = await loadWorker('analysis-worker', { dbPath, analyzerRoot: '/nowhere', pythonPath: '/nowhere', resolverPath: '/nowhere' })

    expect(await worker.call('analyze', { trackId: track, path: track })).toBeNull()
    await worker.call('save', { trackId: track, analysis })
    expect(await worker.call('analyze', { trackId: track, path: track })).toEqual(analysis)
  })

  it('writes a refusal down instead of asking again', async () => {
    const track = await put('one.mp3')
    const calls = path.join(folder, 'calls')
    await (await openScanner()).scan()

    const worker = await openAnalyzer(`echo x >> '${calls}'; echo '{"error":"Could not open file"}'; exit 2`)

    for (let attempt = 0; attempt < 2; attempt++)
      await expect(worker.call('analyze', { trackId: track, path: track })).rejects.toThrow(/could not be decoded/)
    expect(await readFile(calls, 'utf8')).toBe('x\n')
  })

  it('takes the analyzer down with it when told to stop', async () => {
    const track  = await put('one.mp3')
    const pid    = path.join(folder, 'pid')
    const worker = await openAnalyzer(`echo $$ > '${pid}'; exec sleep 30`)

    const running = worker.call('analyze', { trackId: track, path: track })
    const waiting = worker.call('analyze', { trackId: 'another', path: track })
    const settled = Promise.allSettled([ running, waiting ])
    const child   = await vi.waitFor(async () => {
      const found = Number(await readFile(pid, 'utf8'))
      expect(found).toBeGreaterThan(0)
      return found
    })

    await worker.call('stop')
    expect((await settled).map(({ status }) =>
      status)).toEqual([ 'rejected', 'rejected' ])
    await vi.waitFor(() =>
      expect(() =>
        process.kill(child, 0)).toThrow('ESRCH'))
  })
})
