/** Records that fill more than one disc, each of them in a folder of its own. */
import type { Track } from '../services/types'
import { basename, parentDir } from './paths'


/** `CD1`, `Disc 2`, `disk_03 – Live`: but not `CD2004`, nor a record that is called Discovery. */
const DISC_FOLDER = /^(?:cd|dis[ck]|dvd|lp|vinyl)[\s._#-]*(\d{1,2})(?!\d)/i

/** Asked for in every comparison of a sort. */
const discs = new WeakMap<Track, number>()

const discOfFolder = (folder: string): number | undefined => {
  const [ , disc ] = DISC_FOLDER.exec(basename(folder)) ?? []
  return disc === undefined ? undefined : Number(disc)
}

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
