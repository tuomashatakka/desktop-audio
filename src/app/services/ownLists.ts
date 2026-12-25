/**
 * The lists that are neither a place in the library nor made by hand: what playback
 * is walking through and has been through, and what the library can tell about itself.
 *
 * Each is in an order of its own, which is what it is for.
 */
import { compareAlbumOrder, comparatorFor, compareText } from '../utils/order'
import type { Comparator } from '../utils/order'
import { sortSteps, STEP } from '../utils/schedule'
import type { Steps } from '../utils/schedule'
import { searchSteps } from '../utils/search'
import { isSavedList } from './savedSearches'
import type { SavedList, SavedSearch } from './savedSearches'
import type { IconName, Track } from './types'


/** Further down than this nobody goes by what came last, or is played most. */
export const SMART_LIST_LENGTH = 500

export const PLAYBACK_LISTS: Readonly<Record<PlaybackList, ListLabel>> = {
  queue: {
    title: 'Playback queue',
    icon:  'queue',
    empty: 'Nothing is queued — play something, or add tracks to the queue',
  },
  history: {
    title: 'Last played',
    icon:  'clock',
    empty: 'Nothing has played yet',
  },
}

export const SMART_LISTS: Readonly<Record<SmartList, ListLabel>> = {
  'added': {
    title: 'Recently added',
    icon:  'add',
    empty: 'No music was found in your library folders',
  },
  'most-played': {
    title: 'Most played',
    icon:  'headphones',
    empty: 'Nothing has been listened to yet — a track counts once half of it was heard',
  },
  'top-rated': {
    title: 'Top rated',
    icon:  'star',
    empty: 'Nothing has a rating yet — right-click a track to give it one',
  },
}

const LABELS: Readonly<Record<PlaybackList | SmartList, ListLabel>> = { ...PLAYBACK_LISTS, ...SMART_LISTS }

const RULES: Readonly<Record<SmartList, SmartRule>> = {
  'added': {
    keeps: track =>
      track.addedAt !== undefined,
    // What came in together is mostly records, and those have an order.
    compare: (a, b) =>
      Number(b.addedAt) - Number(a.addedAt) || byRecord(a, b),
  },
  'most-played': {
    keeps: track =>
      Boolean(track.playCount),
    compare: (a, b) =>
      Number(b.playCount) - Number(a.playCount) || comparatorFor('playedAt', 'desc')(a, b),
  },
  'top-rated': {
    keeps: track =>
      Boolean(track.rating),
    compare: (a, b) =>
      Number(b.rating) - Number(a.rating) || byRecord(a, b),
  },
}

/** What playback is walking through, and what it has already played. */
export type PlaybackList = 'queue' | 'history'

/** What the library makes of what it knows about its tracks. */
export type SmartList = 'added' | 'most-played' | 'top-rated'

export type OwnList = PlaybackList | SmartList | SavedList

interface ListLabel {
  readonly title: string
  readonly icon:  IconName

  /** What to say, and what to do about it, while nothing is in it. */
  readonly empty: string
}

interface SmartRule {
  readonly keeps:   (track: Track) => boolean
  readonly compare: Comparator
}

function byRecord (a: Track, b: Track): number {
  return compareText(a.albumArtist ?? a.artist, b.albumArtist ?? b.artist) ||
    compareText(a.album, b.album) ||
    compareAlbumOrder(a, b)
}

export function isPlaybackList (list: OwnList): list is PlaybackList {
  return list in PLAYBACK_LISTS
}

export function isSmartList (list: OwnList | null): list is SmartList {
  return list !== null && list in SMART_LISTS
}

/** What to call a list, and what to say about it while there is nothing in it. */
export function listLabel (list: OwnList, searches: readonly SavedSearch[]): ListLabel {
  if (!isSavedList(list))
    return LABELS[list]

  const { name = 'Saved search', query = '' } = searches.find(({ id }) =>
    id === list) ?? {}
  return { title: name, icon: 'search', empty: `Nothing in the library matches ${query}` }
}

/** Everything a search is about, however much that is, record by record. */
export function* savedSearchSteps ({ query }: SavedSearch, tracks: readonly Track[]): Steps<readonly Track[]> {
  return yield* sortSteps(yield* searchSteps({ tracks, query }), byRecord)
}

export function* smartListSteps (list: SmartList, tracks: readonly Track[]): Steps<readonly Track[]> {
  const { keeps, compare } = RULES[list]
  const kept: Track[]      = []

  for (const [ i, track ] of tracks.entries()) {
    if (keeps(track))
      kept.push(track)
    if (i % STEP === 0)
      yield
  }
  return (yield* sortSteps(kept, compare)).slice(0, SMART_LIST_LENGTH)
}
