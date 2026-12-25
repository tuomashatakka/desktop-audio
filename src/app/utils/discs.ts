/** Records that fill more than one disc, each of them in a folder of its own. */
import { discOfName } from '../../shared/disc-folders'
import type { Track } from '../services/types'
import { basename, parentDir } from './paths'


/** Asked for in every comparison of a sort. */
const discs = new WeakMap<Track, number>()

const discOfFolder = (folder: string): number | undefined =>
  discOfName(basename(folder))

/** Which disc a track is on: what it says itself, or else where it lies. */
export function discOf (track: Track): number {
  const known = discs.get(track)
  if (known !== undefined)
    return known

  const disc = track.discNumber ?? discOfFolder(parentDir(track.path)) ?? 1
  discs.set(track, disc)
  return disc
}

/** The folder of the whole record a file belongs to. */
export function recordFolder (path: string): string {
  const folder = parentDir(path)
  return discOfFolder(folder) === undefined ? folder : parentDir(folder)
}
