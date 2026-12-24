/**
 * Bucketing tracks by the active grouping mode.
 *
 * Shared by the track table's group headings and the grid's cards, so both
 * agree on what an "album" is. `bucketKey` is also what a drilled-into
 * {@link GroupScope} stores, which makes filtering a string compare rather
 * than a re-derivation.
 */
import type { Grouping, Track } from '../contexts'
import { compareAlbumOrder, compareText } from './order'
import type { Comparator } from './order'
import { basename, parentDir } from './paths'
import { runNow, sortSteps, STEP } from './schedule'
import type { Steps } from './schedule'


/** Joins the two halves of a key; a zero-width space never occurs in a tag. */
const JOIN = '​'

/** The order tracks take inside a bucket when the user has not picked one. */
const NATURAL_ORDER: Readonly<Record<Exclude<Grouping, 'none'>, Comparator>> = {
  album:  compareAlbumOrder,
  artist: (a, b) =>
    compareText(a.album, b.album) || compareAlbumOrder(a, b),
  path: (a, b) =>
    compareText(basename(a.path), basename(b.path)),
}

/** One labelled bucket of tracks. */
export interface GroupBlock {
  readonly key:      string
  readonly label:    string
  readonly subtitle: string
  readonly tracks:   readonly Track[]
}

/**
 * Group identity for a track under the active grouping mode.
 *
 * An album is its name plus whoever it is *by* — the album artist. Without that
 * tag the folder stands in for it rather than the track's own artist, because
 * one guest appearance ("A feat. B") would otherwise split the record in two,
 * and a compilation into as many albums as it has tracks.
 */
export function bucketKey (track: Track, grouping: Grouping): string {
  switch (grouping) {
    case 'album': return `${track.albumArtist || parentDir(track.path)}${JOIN}${track.album}`
    case 'artist': return track.albumArtist || track.artist || 'Unknown Artist'
    case 'path': return parentDir(track.path)
    default: return ''
  }
}

/** Who a whole bucket is by: one name if they agree on it, `Various Artists` if not. */
function artistOf (tracks: readonly Track[]): string {
  const [ first ] = tracks
  const name      = first?.albumArtist || first?.artist || 'Unknown Artist'

  return first?.albumArtist || tracks.every(track =>
    track.artist === first?.artist)
    ? name
    : 'Various Artists'
}

function describe (key: string, tracks: readonly Track[], grouping: Grouping): GroupBlock {
  const count = `${tracks.length} track${tracks.length === 1 ? '' : 's'}`

  return grouping === 'album'
    ? { key, tracks, label: tracks[0]?.album || 'Unknown Album', subtitle: `${artistOf(tracks)} · ${count}` }
    : { key, tracks, label: key, subtitle: count }
}

/**
 * Buckets a list into labelled groups; empty when ungrouped.
 *
 * `sorted` says the list arrived in an order the user chose, which then decides
 * both the order of the groups and the order inside them. Otherwise groups are
 * alphabetical and an album's tracks run in the order the record plays.
 */
export function* groupSteps (
  tracks: readonly Track[],
  grouping: Grouping,
  sorted = false
): Steps<readonly GroupBlock[]> {
  if (grouping === 'none')
    return []

  const buckets = new Map<string, Track[]>()
  for (const [ i, track ] of tracks.entries()) {
    const key    = bucketKey(track, grouping)
    const bucket = buckets.get(key)
    if (bucket)
      bucket.push(track)
    else
      buckets.set(key, [ track ])

    if (i % STEP === 0)
      yield
  }

  const groups: GroupBlock[] = []
  let ordering               = 0

  for (const [ key, members ] of buckets) {
    // Without tags everybody is the same unknown artist, and that is one very long group.
    const ordered = sorted
      ? members
      : members.length > STEP
        ? yield* sortSteps(members, NATURAL_ORDER[grouping])
        : members.sort(NATURAL_ORDER[grouping])
    groups.push(describe(key, ordered, grouping))

    // By how much there was to put in order, not by how many groups that made.
    ordering += members.length
    if (ordering >= STEP) {
      ordering = 0
      yield
    }
  }

  return sorted
    ? groups
    : yield* sortSteps(groups, (a, b) =>
      compareText(a.label, b.label))
}

/** {@link groupSteps} in one go. */
export const buildGroups = (tracks: readonly Track[], grouping: Grouping, sorted = false): readonly GroupBlock[] =>
  runNow(groupSteps(tracks, grouping, sorted))
