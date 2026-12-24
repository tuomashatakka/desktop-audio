/**
 * Library search.
 *
 * Every word has to match somewhere, in any order and any field, so
 * `radiohead kid 2000` finds the album. Case and accents are folded away on
 * both sides — `bjork` finds Björk — and a track's searchable text is built
 * once and remembered against the track object itself, so an edited track (a new
 * object) is re-indexed and a forgotten one is collected.
 */
import type { Track } from '../services/types'
import { STEP } from './schedule'
import type { Steps } from './schedule'


const haystacks = new WeakMap<Track, string>()

/** Combining marks, left behind when an accented letter is decomposed. */
const MARKS = /\p{M}+/gu

interface Search {
  readonly tracks: readonly Track[]
  readonly query:  string
}

function fold (text: string): string {
  return text.normalize('NFD').replace(MARKS, '')
    .toLowerCase()
}

function haystackOf (track: Track): string {
  const known = haystacks.get(track)
  if (known !== undefined)
    return known

  const text = fold([
    track.title, track.artist, track.album, track.albumArtist, track.composer,
    track.genre, track.year, track.grouping, track.comment, track.path,
  ].filter(Boolean).join('\n'))

  haystacks.set(track, text)
  return text
}

/** Builds that text ahead of the first search, which would have to for every track. */
export function* indexSteps (tracks: readonly Track[]): Steps<void> {
  for (const [ i, track ] of tracks.entries()) {
    haystackOf(track)
    if (i % STEP === 0)
      yield
  }
}

/** The tracks matching every word of `query`, in the order they were given. */
export function* searchSteps ({ tracks, query }: Search): Steps<readonly Track[]> {
  const words = fold(query).split(/\s+/)
    .filter(Boolean)
  if (words.length === 0)
    return tracks

  const matches: Track[] = []
  for (const [ i, track ] of tracks.entries()) {
    const text = haystackOf(track)
    if (words.every(word =>
      text.includes(word)))
      matches.push(track)
    if (i % STEP === 0)
      yield
  }
  return matches
}
