/**
 * Tag edits, written into the audio file itself.
 *
 * Opt-in: by default an edit lives in the library and the file is left as it
 * was. When asked to, this rewrites only the metadata — the audio is copied
 * byte for byte and the file replaced atomically, so an interrupted write
 * leaves the original behind.
 */
import { realpath } from 'node:fs/promises'
import { MediaFile } from 'music-metadata/node'
import { LIBRARY_FIELDS } from '../shared/library-fields'
import { editAiffTags, isAiff } from './aiff-tags'
import type { Picture } from './artwork-store'
import { editMatroska, isMatroska } from './matroska-tags'
import { separate } from './rewrite'


/** Fields that are not simply called the same thing in the file. */
const CONVERTERS: Readonly<Record<string, (value: unknown) => CommonTags>> = {
  // The list is what a reader prefers, so a new name has to replace both.
  artist: value =>
    ({ artist: value ?? null, artists: asOne(value) }),
  albumArtist: value =>
    ({ albumArtist: value ?? null, albumArtists: asOne(value) }),
  // A full date would win over the year when the file is read back.
  year: value =>
    ({ year: value ?? null, date: value === undefined || value === null ? null : String(value) }),
  genre: value =>
    ({ genres: asList(value) }),
  composer: value =>
    ({ composers: asList(value) }),
  rating: value =>
    ({ rating: asRating(value) }),
  comment: value =>
    ({ comments: typeof value === 'string' ? [{ text: value }] : null }),
  lyrics: value =>
    ({ lyrics: value ?? null }),
  publisher: value =>
    ({ labels: asOne(value) }),
  isrc: value =>
    ({ isrcs: asOne(value) }),
}

/**
 * What keeps its tags in ID3v2, which in its older versions can only be replaced whole. By
 * what a file is: much of what is called `.mp3` is something else.
 */
const HAS_ID3 = /^(?:MPEG|ADTS|WAVE)/i

/** Fields the library works out for itself, which are not tags. */
const NOT_TAGS: ReadonlySet<string> = new Set([
  'id', 'path', 'size', 'duration', 'format', 'coverColor', 'artId', 'bitrate', 'sampleRate', 'channels', ...LIBRARY_FIELDS,
])

type Fields = Readonly<Record<string, unknown>>

/** `music-metadata`'s common tags, open-ended: which exist depends on the format. */
type CommonTags = Record<string, unknown>

/** What is to be different about a file: fields by what the library calls them, and its cover. */
interface Edit {
  readonly tags?:    Fields
  readonly picture?: Picture | null
}

/** Splits what is edited as one line into the several values a tag can hold. */
const asList = (value: unknown): unknown =>
  typeof value === 'string'
    ? value.split(',').map(part =>
      part.trim())
      .filter(Boolean)
    : null

const asOne = (value: unknown): unknown =>
  typeof value === 'string' ? [ value ] : null

/** Stars back to the 0–1 scale tags use; the inverse of `ratingToStars`. */
const asRating = (value: unknown): unknown =>
  typeof value === 'number' && value > 0 ? [{ rating: (value - 1) / 4 }] : null

/** An edit in the library's field names, as one in the file's. `null` removes. */
export function toCommonTags (patch: Fields): CommonTags {
  return Object.assign({}, ...Object.entries(patch)
    .filter(([ field ]) =>
      !NOT_TAGS.has(field))
    .map(([ field, value ]) =>
      CONVERTERS[field]?.(value) ?? { [field]: value ?? null })) as CommonTags
}

const toChanges = ({ tags = {}, picture }: Edit): CommonTags =>
  ({ ...toCommonTags(tags),
    ...picture === undefined
      ? {}
      : { picture: picture && [{ format: picture.mime, data: picture.data }]}})

/**
 * Apply `changes` to the tags of the file at `filePath`.
 *
 * The file's own tags are loaded first and saved back with it. That is not
 * caution for its own sake: an ID3v2.3 tag can only be replaced whole, so
 * writing the edit alone would drop every field it did not mention.
 */
async function applyChanges (filePath: string, changes: CommonTags): Promise<void> {
  const file = await MediaFile.open(filePath)
  Object.assign(file.metadata.common, changes)
  await file.save({ replaceId3: HAS_ID3.test(file.metadata.format.container ?? '') })
}

/** By what a file is, for each of those that nobody else writes tags into. */
async function applyEdit (location: string, edit: Edit): Promise<void> {
  // A file that is put in the place of another would be put in that of the link to it.
  const filePath = await realpath(location)

  if (await isMatroska(filePath))
    await editMatroska(filePath, edit)
  else if (await isAiff(filePath))
    await editAiffTags(filePath, async tags =>
      await applyChanges(tags, toChanges(edit)))
  else {
    // One with several names would be written into in place, and be nothing at all in the meantime.
    await separate(filePath)
    await applyChanges(filePath, toChanges(edit))
  }
}

export async function writeTags (filePath: string, patch: Fields): Promise<void> {
  const tags = Object.fromEntries(Object.entries(patch).filter(([ field ]) =>
    !NOT_TAGS.has(field)))
  if (Object.keys(tags).length > 0)
    await applyEdit(filePath, { tags })
}

export async function writePicture (filePath: string, picture: Picture | null): Promise<void> {
  await applyEdit(filePath, { picture })
}
