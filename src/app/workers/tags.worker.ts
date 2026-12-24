/** Reads one file's tags off the main thread, for the browser build's scanner. */
import { parseBlob, selectCover } from 'music-metadata'
import { describeFile } from '../../shared/track-tags'
import type { TrackTags } from '../../shared/track-tags'
import { serveTask } from './task'


export interface TagRequest {
  readonly path: string
  readonly file: Blob
}

export interface TagResult {
  readonly tags:    TrackTags
  readonly picture: Blob | null
}

serveTask<TagRequest, TagResult>(async ({ path, file }) => {
  const metadata = await parseBlob(file, { duration: true, estimateCbrDuration: true })
    .catch(() =>
      null)
  const cover = selectCover(metadata?.common.picture)

  return {
    tags:    describeFile(path, metadata),
    picture: cover && new Blob([ new Uint8Array(cover.data) ], { type: cover.format }),
  }
})
