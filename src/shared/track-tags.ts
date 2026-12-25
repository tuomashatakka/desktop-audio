/**
 * What a file says about itself, as track fields.
 *
 * Shared by the two places that read tags — the scanner thread under Electron
 * and the tag worker in the browser build — so both describe the same file the
 * same way. Pure: it takes parsed metadata and a path, and touches neither a
 * disk nor a DOM.
 */
import { lyricsToLrc, ratingToStars } from 'music-metadata'
import type { Comment, IAudioMetadata, ILyricsTag } from 'music-metadata'
import type { TrackFields } from '../app/services/types'
import { extensionOf } from './audio-files'
import type { LibraryField } from './library-fields'
import { unreadFields } from './matroska-names'


/** Every field that comes from the file rather than from where it was found. */
export type TrackTags = Pick<TrackFields, 'title' | 'artist' | 'album' | 'duration' | 'format' | 'coverColor'> &
  Partial<Omit<TrackFields, 'id' | 'path' | 'size' | 'artId' | LibraryField>>

type NameTags = Pick<TrackFields, 'title' | 'artist' | 'year' | 'trackNumber'>

/** A stable colour for a track with no cover, derived from its title. */
function coverColor (title: string): string {
  const hash = Array.from(title).reduce((h, ch) =>
    Math.imul(h, 31) + ch.charCodeAt(0) | 0, 0)
  return `hsl(${280 + Math.abs(hash) % 80}, 65%, 38%)`
}

/**
 * `07 - Artist - Title (2003)` → its pieces. A leading number is a track
 * number, a bare four-digit year is a year, and one ` - ` splits the artist
 * from the title.
 */
function tagsFromName (name: string): NameTags {
  const year        = (/\b(?:19|20)\d{2}\b/).exec(name)?.[0]
  const trackNumber = (/^(\d{1,3})[\s.-]/).exec(name)?.[1]
  const bare        = name.replace(/^\d{1,3}(?:\.\s*|\s+-\s+|\s+)/, '') || name
  const dash        = bare.indexOf(' - ')

  return {
    artist: dash > 0 ? bare.slice(0, dash).trim() : 'Unknown Artist',
    title:  dash > 0 ? bare.slice(dash + 3).trim() : bare,
    ...year ? { year: Number(year) } : {},
    ...trackNumber ? { trackNumber: Number(trackNumber) } : {},
  }
}

/** Tags may carry several comment frames; keep them all, one per line. */
function commentText (comments: readonly Comment[] | undefined): string | undefined {
  return comments
    ?.map(comment =>
      comment.text?.trim())
    .filter(Boolean)
    .join('\n')
}

/**
 * Timed lyrics win over plain ones and are kept *as* LRC, because the
 * timestamps are the whole value: they are what lets the player highlight the
 * line being sung. A tag with words but no times is still the song's words.
 */
function lyricsText (lyrics: readonly ILyricsTag[] = []): string | undefined {
  return lyrics.map(entry =>
    lyricsToLrc(entry)).find(Boolean) ??
    lyrics.map(entry =>
      entry.text?.trim()).find(Boolean)
}

function tagsFromMetadata ({ common, format, native }: IAudioMetadata): Partial<TrackFields> {
  return {
    title:       common.title,
    artist:      common.getArtist(),
    album:       common.album,
    duration:    format.duration,
    year:        common.year,
    genre:       common.genres?.join(', '),
    trackNumber: common.trackNumber,
    rating:      ratingToStars(common.rating?.[0]?.rating) || undefined,
    albumArtist: common.albumArtist,
    composer:    common.composers?.join(', '),
    trackTotal:  common.trackTotal,
    discNumber:  common.discNumber,
    discTotal:   common.discTotal,
    bpm:         common.bpm,
    comment:     commentText(common.comments),
    lyrics:      lyricsText(common.lyrics),
    publisher:   common.labels?.[0] ?? common.publishers?.[0],
    copyright:   common.copyright,
    isrc:        common.isrcs?.[0],
    encodedBy:   common.encodedBy,
    language:    common.language,
    mood:        common.mood,
    grouping:    common.grouping,
    bitrate:     format.bitrate && Math.round(format.bitrate),
    sampleRate:  format.sampleRate,
    channels:    format.numberOfChannels,
    ...unreadFields(native.matroska ?? []),
  }
}

/** A blank tag means the same as a missing one: ask the file name instead. */
function withoutBlanks<T extends object> (tags: T): T {
  return Object.fromEntries(Object.entries(tags).filter(([ , value ]) =>
    value !== undefined && value !== null && value !== '')) as T
}

/**
 * Describe the file at `filePath` from its parsed `metadata`, or from its name
 * alone when no parser understood it — a file the user put in their library is
 * listed either way.
 */
export function describeFile (filePath: string, metadata: IAudioMetadata | null): TrackTags {
  const segments  = filePath.split(/[/\\]/)
  const fileName  = segments.at(-1) ?? filePath
  const extension = extensionOf(fileName)

  const tags = {
    ...tagsFromName(fileName.slice(0, fileName.length - extension.length)),
    album:    segments.at(-2) || 'Unknown Album',
    duration: 0,
    format:   extension.slice(1).toUpperCase(),
    ...metadata ? withoutBlanks(tagsFromMetadata(metadata)) : {},
  }

  return { ...tags, coverColor: coverColor(tags.title) }
}
