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

/**
 * Never rejects: a file no parser understands is listed under its own name.
 *
 * `estimateCbrDuration` matters more than it looks. Without a VBR header the
 * exact duration of an MP3 means walking every frame of it, which turns the
 * first scan of a library of long mixes into reading all of it.
 */
export async function readFileTags (filePath: string): Promise<FileTags> {
  const metadata: IAudioMetadata | null = await parseFile(filePath, { duration: true, estimateCbrDuration: true })
    .catch(() =>
      null)
  const cover = selectCover(metadata?.common.picture)

  return {
    tags:    describeFile(filePath, metadata),
    picture: cover ? { mime: cover.format, data: cover.data } : null,
  }
}
