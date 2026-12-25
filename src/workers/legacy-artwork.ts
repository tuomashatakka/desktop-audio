/** Covers as older builds had them: in the row of every track, as text. */
import { createArtworkStore, parseDataUrl } from './artwork-store'
import { transaction } from './database'
import type { LibraryDatabase } from './database'
import { push } from './rpc'
import { hasLegacyArtwork, LEGACY_ARTWORK_COLUMN, LIST_COLUMN_NAMES, rowToListDto } from './track-schema'


/** Rows converted per transaction. */
const ARTWORK_BATCH_SIZE = 100

/** Let queued messages in between two long synchronous stretches. */
export const breathe = async (): Promise<void> =>
  await new Promise(resolve =>
    setImmediate(resolve))

/**
 * Move covers out of the track rows an older build left them in.
 *
 * In slices, each announced as it lands, so covers appear progressively on the
 * one launch that has to do this. `VACUUM` afterwards is what actually gives
 * the disk space back — the duplicates were most of the file.
 */
export async function moveLegacyArtwork (db: LibraryDatabase, signal: AbortSignal): Promise<void> {
  if (!hasLegacyArtwork(db))
    return

  const artwork = createArtworkStore(db)
  const next    = db.prepare(
    `SELECT ${LIST_COLUMN_NAMES.join(', ')}, ${LEGACY_ARTWORK_COLUMN} FROM tracks
     WHERE ${LEGACY_ARTWORK_COLUMN} IS NOT NULL LIMIT ${ARTWORK_BATCH_SIZE}`
  )
  const move = db.prepare(`UPDATE tracks SET art_id = ?, ${LEGACY_ARTWORK_COLUMN} = NULL WHERE id = ?`)

  for (let rows = next.all(); rows.length > 0; rows = next.all()) {
    if (signal.aborted)
      return

    const tracks = transaction(db, () =>
      rows.map(row => {
        const picture = parseDataUrl(String(row[LEGACY_ARTWORK_COLUMN]))
        const artId   = picture ? artwork.put(picture) : null
        move.run(artId, row.id as string)
        return rowToListDto({ ...row, art_id: artId })
      }))

    push({ type: 'patch', tracks, removed: []})
    await breathe()
  }

  db.exec(`ALTER TABLE tracks DROP COLUMN ${LEGACY_ARTWORK_COLUMN}`)
  db.exec('VACUUM')
}
