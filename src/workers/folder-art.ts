/**
 * Covers that lie next to the music rather than in it: `cover.jpg`, `folder.png`.
 *
 * What a folder's was is kept in `folder_art`, along with when that file had last been
 * changed, so that a scan looks at names and dates and reads only what is new.
 */
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { coverAmong, pictureTypeOf } from '../shared/cover-files'
import { discOfName } from '../shared/disc-folders'
import { createArtworkStore } from './artwork-store'
import type { Picture } from './artwork-store'
import { transaction } from './database'
import type { LibraryDatabase } from './database'
import { readWhole } from './file-access'


/** More than any cover; a scan of a poster is not one, and would be sent about like one. */
const LARGEST_BYTES = 25 * 1024 * 1024

/** The covers of folders, by the folder's path. `null` is a folder that was read and has none. */
export type FolderCovers = ReadonlyMap<string, string | null>

export interface FolderArt {

  /** The `artId` for what lies in a folder and has no cover of its own. */
  readonly of: (folder: string) => Promise<string | null>
}

/** The cover in a folder, or — for one disc of a record — in the one it is in. */
async function coverFileOf (folder: string, seen: FolderCovers): Promise<string | null> {
  const known = seen.get(folder)
  const name  = known === undefined
    ? coverAmong(await readdir(folder))
    : known

  if (name !== null)
    return path.join(folder, name)
  return discOfName(path.basename(folder)) === undefined
    ? null
    : await coverFileOf(path.dirname(folder), seen)
}

async function readCover (file: string): Promise<Picture | null> {
  const { size } = await stat(file)
  return size > 0 && size <= LARGEST_BYTES
    ? { mime: pictureTypeOf(file), data: await readWhole(file) }
    : null
}

/** The picture itself, for a file that is not in the library. */
export async function readFolderCover (folder: string): Promise<Picture | null> {
  const file = await coverFileOf(folder, new Map()).catch(() =>
    null)
  return file
    ? await readCover(file).catch(() =>
      null)
    : null
}

/** @param seen What a walk has already found out. Whatever folder is not in it is read. */
export function createFolderArt (db: LibraryDatabase, seen: FolderCovers): FolderArt {
  const artwork = createArtworkStore(db)
  const recall  = db.prepare('SELECT art_id AS artId FROM folder_art WHERE file = ? AND mtime_ms = ?')
  const record  = db.prepare('INSERT OR REPLACE INTO folder_art (file, mtime_ms, art_id) VALUES (?, ?, ?)')
  const answers = new Map<string, Promise<string | null>>()

  const look = async (folder: string): Promise<string | null> => {
    const file = await coverFileOf(folder, seen)
    if (!file)
      return null

    const mtimeMs = Math.round((await stat(file)).mtimeMs)
    const known   = recall.get(file, mtimeMs) as { artId: string } | undefined
    if (known)
      return known.artId

    const picture = await readCover(file)
    return picture && transaction(db, () => {
      const artId = artwork.put(picture)
      record.run(file, mtimeMs, artId)
      return artId
    })
  }

  return {
    of: folder => {
      const known = answers.get(folder)
      if (known)
        return known

      const answer = look(folder)
      answers.set(folder, answer)
      return answer
    },
  }
}
