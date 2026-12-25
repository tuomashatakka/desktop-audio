/**
 * Cover images as raw bytes, stored once each.
 *
 * The key is a hash of the image itself. Twenty tracks off one album carry
 * twenty byte-identical copies of its cover, and used to be stored as twenty
 * base64 strings; content addressing collapses them to one row, and makes the
 * URL the renderer loads immutable — the same id can only ever mean the same
 * picture.
 */
import { createHash } from 'node:crypto'
import type { LibraryDatabase } from './database'


export interface Picture {
  readonly mime: string
  readonly data: Uint8Array
}

export interface ArtworkStore {

  /** Store a picture, or recognise it, and return its id. */
  readonly put: (picture: Picture) => string
  readonly get: (artId: string) => Picture | null

  /** Drop every image nothing refers to any more. */
  readonly prune: () => void

  /**
   * Forget which image a folder's was, where no track has it, so that it may be dropped. A
   * scan has them here before any track does: only for when none is under way.
   */
  readonly pruneFolders: () => void
}

/** Taggers write everything from `jpg` to `image/jpeg`; URLs want the latter. */
function normalizeMime (mime: string): string {
  const type = mime.toLowerCase().replace(/^image\//, '')
  return `image/${type === 'jpg' || !type ? 'jpeg' : type}`
}

/** Splits a `data:` URL, the shape covers were stored in before this table. */
export function parseDataUrl (url: string): Picture | null {
  const [ , mime, base64 ] = (/^data:([^;,]+);base64,(.+)$/s).exec(url) ?? []
  return mime && base64
    ? { mime, data: Buffer.from(base64, 'base64') }
    : null
}

export function createArtworkStore (db: LibraryDatabase): ArtworkStore {
  const insert = db.prepare('INSERT OR IGNORE INTO artwork (id, mime, data) VALUES (?, ?, ?)')
  const select = db.prepare('SELECT mime, data FROM artwork WHERE id = ?')
  const prune  = db.prepare(
    `DELETE FROM artwork WHERE id NOT IN (SELECT art_id FROM tracks WHERE art_id IS NOT NULL)
     AND id NOT IN (SELECT art_id FROM folder_art)`
  )
  const pruneFolders = db.prepare(
    'DELETE FROM folder_art WHERE art_id NOT IN (SELECT art_id FROM tracks WHERE art_id IS NOT NULL)'
  )

  return {
    put: ({ mime, data }) => {
      const id = createHash('sha1').update(data)
        .digest('hex')
      insert.run(id, normalizeMime(mime), data)
      return id
    },
    get: artId =>
      select.get(artId) as Picture | undefined ?? null,
    prune: () => {
      prune.run()
    },
    pruneFolders: () => {
      pruneFolders.run()
    },
  }
}
