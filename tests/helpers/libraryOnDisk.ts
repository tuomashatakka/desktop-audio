/** A folder of music and the workers that look after it, over a real database and real files. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, vi } from 'vitest'
import type { Track } from '../../src/app/services/types'
import { writeTags } from '../../src/workers/tag-writer'
import { silentMp3 } from './audioFiles'
import { loadWorker } from './loadWorker'
import type { LoadedWorker } from './loadWorker'


/** Where it is, which is somewhere else for every test. */
export const place = { folder: '', music: '', dbPath: '' }

export const file = (name: string) =>
  path.join(place.music, name)

/** Something to play, with whatever tags. Returns its path, which is its id. */
export async function put (name: string, tags?: Readonly<Record<string, unknown>>, data: Uint8Array = silentMp3()): Promise<string> {
  await mkdir(path.dirname(file(name)), { recursive: true })
  await writeFile(file(name), data)
  if (tags)
    await writeTags(file(name), tags)
  return file(name)
}

export const patches = (worker: LoadedWorker) =>
  worker.pushes.filter(({ type }) =>
    type === 'patch') as unknown as { tracks: Track[]; removed: string[] }[]

/** Everything a scan reported, then forgotten so the next one starts clean. */
export function reported (worker: LoadedWorker) {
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

/** @param session Which run of the app it is, as far as the worker is concerned. */
export async function openScanner (session?: number) {
  const worker = await loadWorker('scanner-worker', { dbPath: place.dbPath, session })
  return {
    worker,
    scan: async (...roots: readonly string[]) => {
      await worker.call('scan', roots.length > 0 ? roots : [ place.music ])
      return reported(worker)
    },
  }
}

export const openWriter = async () =>
  await loadWorker('db-writer', { dbPath: place.dbPath })

export async function readLibrary (): Promise<Track[]> {
  const reader = await loadWorker('db-reader', { dbPath: place.dbPath })
  await reader.call('load')
  return (reader.events as { tracks: Track[] }[]).flatMap(({ tracks }) =>
    tracks)
}

/** Something about the library that only the library itself can tell, or be told. */
export function query (sql: string, ...params: (string | number)[]): Record<string, unknown>[] {
  const db = new DatabaseSync(place.dbPath)
  try {
    return db.prepare(sql).all(...params)
  }
  finally {
    db.close()
  }
}

/** Has every test of a file begin with an empty folder and no library. */
export function beginWithEmptyLibrary (): void {
  beforeEach(async () => {
    place.folder = await mkdtemp(path.join(tmpdir(), 'desktop-audio-'))
    place.music  = path.join(place.folder, 'music')
    place.dbPath = path.join(place.folder, 'library.db')
    await mkdir(place.music)
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(async () => {
    await rm(place.folder, { recursive: true, force: true }).catch((error: unknown) => {
      // Workers do not close the library before their thread ends, and here they have none.
      if (process.platform !== 'win32')
        throw error
    })
  })
}
