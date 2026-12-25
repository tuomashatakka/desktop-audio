/**
 * What the tags in a `.webm` are called, by the field they are to us: the level they are of,
 * and their name. That is how the reader puts it, too.
 *
 * The first is what is written, and the others say the same. Album and disc could be said at
 * the album's level as well, properly even. But what is built on ffmpeg pays no attention to
 * levels, and would have the album's title be the song's.
 */
export const MATROSKA_NAMES: Readonly<Record<string, readonly [ string, ...string[] ]>> = {
  title:       [ 'track:TITLE' ],
  artist:      [ 'track:ARTIST' ],
  album:       [ 'track:ALBUM', 'album:TITLE' ],
  albumArtist: [ 'track:ALBUM_ARTIST', 'album:ARTIST' ],
  composer:    [ 'track:COMPOSER' ],
  year:        [ 'track:DATE' ],
  genre:       [ 'track:GENRE' ],
  trackNumber: [ 'track:PART_NUMBER' ],
  trackTotal:  [ 'album:TOTAL_PARTS' ],
  discNumber:  [ 'track:DISC', 'album:PART_NUMBER' ],
  discTotal:   [ 'edition:TOTAL_PARTS' ],
  publisher:   [ 'track:PUBLISHER' ],
  bpm:         [ 'track:BPM' ],
  rating:      [ 'track:RATING' ],
  comment:     [ 'track:COMMENT' ],
  lyrics:      [ 'track:LYRICS' ],
  copyright:   [ 'track:COPYRIGHT' ],
  isrc:        [ 'track:ISRC' ],
  encodedBy:   [ 'track:ENCODED_BY' ],
  language:    [ 'track:LANGUAGE' ],
  mood:        [ 'track:MOOD' ],
  grouping:    [ 'track:GROUPING' ],
}

/** What a level is worth in the file. */
export const MATROSKA_LEVELS: Readonly<Record<string, number>> = {
  track:   30,
  album:   50,
  edition: 60,
}

/** Those the reader has no name of its own for, and those of them that are numbers. */
const UNREAD: readonly string[] = [
  'rating', 'bpm', 'comment', 'lyrics', 'copyright', 'isrc', 'encodedBy', 'language', 'mood', 'grouping',
]
const NUMBERS: ReadonlySet<string> = new Set([ 'rating', 'bpm' ])

interface NativeTag {
  readonly id:    string
  readonly value: unknown
}

/** What a file says beyond what the reader makes of it. */
export function unreadFields (tags: readonly NativeTag[]): Record<string, string | number> {
  const said = new Map(tags.map(({ id, value }) =>
    [ id.toUpperCase(), value ]))

  return Object.fromEntries(UNREAD.flatMap(field => {
    const value = said.get(MATROSKA_NAMES[field]![0].toUpperCase())
    if (typeof value !== 'string' || value === '')
      return []
    return [[ field, NUMBERS.has(field) ? Math.round(Number.parseFloat(value)) || 0 : value ]]
  }))
}
