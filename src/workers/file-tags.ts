/** Reading one audio file's tags off the disk; see `shared/track-tags.ts`. */
import { parseFile, selectCover } from 'music-metadata/node'
import type { IAudioMetadata } from 'music-metadata/node'
import { describeFile } from '../shared/track-tags'
import type { TrackTags } from '../shared/track-tags'
import type { Picture } from './artwork-store'


export interface FileTags {
  readonly tags:    TrackTags
  readonly picture: Picture | null
}

/** Whether the system would not give a file away, which says nothing about what is in it. */
const isRefusal = (error: unknown): boolean =>
  error instanceof Error && 'syscall' in error

/** What can be said about a file by its name alone. */
export const describeUnread = (filePath: string): FileTags =>
  ({ tags: describeFile(filePath, null), picture: null })

/**
 * Rejects only if the file could not be *read*: it may be another time. One that no parser
 * understands is listed under its own name.
 *
 * `estimateCbrDuration` matters more than it looks. Without a VBR header the
 * exact duration of an MP3 means walking every frame of it, which turns the
 * first scan of a library of long mixes into reading all of it.
 */
export async function readFileTags (filePath: string): Promise<FileTags> {
  const metadata: IAudioMetadata | null = await parseFile(filePath, { duration: true, estimateCbrDuration: true })
    .catch((error: unknown) => {
      if (isRefusal(error))
        throw error
      return null
    })
  const cover = selectCover(metadata?.common.picture)

  return {
    tags:    describeFile(filePath, metadata),
    picture: cover ? { mime: cover.format, data: cover.data } : null,
  }
}
