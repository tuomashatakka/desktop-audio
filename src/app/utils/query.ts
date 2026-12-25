/**
 * What can be typed into the search field, beside words:
 *
 *     "kid a"            a phrase, as it stands
 *     -live              without
 *     artist:björk       in that field only; "artist:the cure" needs its quotes on the name
 *     year:1990-1999     from, to; year:1990- and rating:4+ and bpm:<120 leave an end open
 *
 * Whatever is not one of these is a word like any other, colons and all: half of what has
 * one in it is a title. And a condition that is not finished yet is none.
 */
import type { Track } from '../services/types'


/** Combining marks, left behind when an accented letter is decomposed. */
const MARKS = /\p{M}+/gu

/** A minus, a field, and then a phrase or a word. A quote left open runs to the end. */
const TERM = /(-?)(?:([a-z]+):)?(?:"([^"]*)(?:"|$)|(\S*))/giu

const TEXTS = new Map<string, (track: Track) => string | undefined>(Object.entries({
  title: (track: Track) =>
    track.title,
  artist: (track: Track) =>
    `${track.artist}\n${track.albumArtist ?? ''}`,
  album: (track: Track) =>
    track.album,
  genre: (track: Track) =>
    track.genre,
  composer: (track: Track) =>
    track.composer,
  comment: (track: Track) =>
    track.comment,
  format: (track: Track) =>
    track.format,
  path: (track: Track) =>
    track.path,
}))

const NUMBERS = new Map<string, (track: Track) => number | undefined>(Object.entries({
  year: (track: Track) =>
    track.year,
  bpm: (track: Track) =>
    track.bpm,
  rating: (track: Track) =>
    track.rating ?? 0,
  plays: (track: Track) =>
    track.playCount ?? 0,
  track: (track: Track) =>
    track.trackNumber,
}))

/** Whether a track is wanted; `text` is everything there is to read about it, folded. */
export type Condition = (track: Track, text: string) => boolean

/** Without case or accents, which nobody types. */
export const fold = (text: string): string =>
  text.normalize('NFD').replace(MARKS, '')
    .toLowerCase()

/** `1997`, `1990-1999`, `1990-`, `4+`, `<120`, `>4`; or `null` for none of these. */
export function rangeOf (written: string): readonly [ from: number, to: number ] | null {
  const [ , sign, first, open, last ] = (/^([<>]?)(\d+)(?:([-+])(\d*))?$/).exec(written) ?? []
  if (first === undefined)
    return null

  const from = Number(first)
  if (sign === '<')
    return [ -Infinity, from - 1 ]
  if (sign === '>')
    return [ from + 1, Infinity ]
  if (open === undefined)
    return [ from, from ]
  return [ from, last ? Number(last) : Infinity ]
}

function conditionOf (field: string | undefined, value: string): Condition | null {
  const read = TEXTS.get(field ?? '')
  if (read)
    return value === ''
      ? null
      : track =>
        fold(read(track) ?? '').includes(value)

  const count = NUMBERS.get(field ?? '')
  const range = count && rangeOf(value)
  if (count)
    return range
      ? track => {
        const number = count(track)
        return number !== undefined && number >= range[0] && number <= range[1]
      }
      : null

  const text = field === undefined ? value : `${field}:${value}`
  return text === ''
    ? null
    : (_track, all) =>
      all.includes(text)
}

/** Every one of them has to hold. */
export function parseQuery (query: string): readonly Condition[] {
  return Array.from(fold(query).matchAll(TERM), ([ , minus, field, phrase, word ]) => {
    const condition = conditionOf(field, phrase ?? word ?? '')
    return condition && minus
      ? (track: Track, text: string) =>
        !condition(track, text)
      : condition
  }).filter(condition =>
    condition !== null)
}
