/**
 * How the library is ordered.
 *
 * One collator, reused: `localeCompare` builds its options on every call, which
 * is most of the cost of sorting a library. `numeric` puts `Track 2` before
 * `Track 10`, and `base` sensitivity files `Björk` with the Bs and ignores case.
 */
import type { Track } from '../services/types'
import { discOf } from './discs'


const NUMERIC_KEYS: ReadonlySet<SortKey> = new Set<SortKey>([
  'duration', 'year', 'size', 'trackNumber', 'rating', 'bpm', 'addedAt', 'playCount', 'playedAt',
])

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Where a track with no number goes: after all of those that have one. */
const UNNUMBERED = Number.MAX_SAFE_INTEGER

/** What settles a tie: tracks that share an artist or album stay together, in order. */
const TIE_BREAKERS: Partial<Record<SortKey, Comparator>> = {
  artist: (a, b) =>
    compareText(a.album, b.album) || compareAlbumOrder(a, b),
  album: (a, b) =>
    compareText(a.albumArtist ?? a.artist, b.albumArtist ?? b.artist) || compareAlbumOrder(a, b),
  year: (a, b) =>
    compareText(a.album, b.album) || compareAlbumOrder(a, b),
  genre: (a, b) =>
    compareText(a.artist, b.artist) || compareText(a.album, b.album) || compareAlbumOrder(a, b),
}

export type SortKey =
  | 'title' | 'artist' | 'album' | 'duration' | 'format' | 'year' | 'genre' |
  'size' | 'trackNumber' | 'rating' | 'bpm' | 'addedAt' | 'playCount' | 'playedAt' | 'path'

export type SortDir = 'asc' | 'desc'

export type Comparator = (a: Track, b: Track) => number

export const compareText = (a: string, b: string): number =>
  collator.compare(a, b)

/** Disc, then track, then title: the order a record plays in. */
export const compareAlbumOrder: Comparator = (a, b) =>
  discOf(a) - discOf(b) ||
  (a.trackNumber ?? UNNUMBERED) - (b.trackNumber ?? UNNUMBERED) ||
  compareText(a.title, b.title)

export function comparatorFor (key: SortKey, dir: SortDir): Comparator {
  const compare: Comparator = NUMERIC_KEYS.has(key)
    ? (a, b) =>
      Number(a[key] ?? 0) - Number(b[key] ?? 0)
    : (a, b) =>
      compareText(String(a[key] ?? ''), String(b[key] ?? ''))
  const breakTie = TIE_BREAKERS[key] ?? ((a, b) =>
    compareText(a.title, b.title))
  const direction = dir === 'asc' ? 1 : -1

  // Only the column the user picked reverses. An album sorted Z–A still plays
  // from its first track.
  return (a, b) =>
    compare(a, b) * direction || breakTie(a, b)
}
