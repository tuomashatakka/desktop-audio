/**
 * Which files are music. On its own, because the page asks too, and importing
 * the tag parser to answer would put all of it in the main bundle.
 */

/** Files this app lists, and what they are. What a tag parser accepts is a much longer list. */
const AUDIO_TYPES: Readonly<Record<string, string>> = {
  '.mp3':  'audio/mpeg',
  '.m4a':  'audio/mp4',
  '.m4b':  'audio/mp4',
  '.flac': 'audio/flac',
  '.wav':  'audio/wav',
  '.ogg':  'audio/ogg',
  '.oga':  'audio/ogg',
  '.opus': 'audio/ogg',
  '.aac':  'audio/aac',
  '.webm': 'audio/webm',
  '.wma':  'audio/x-ms-wma',
  '.aif':  'audio/aiff',
  '.aiff': 'audio/aiff',
}

/** What nothing in this app can decode. It plays where ffmpeg is installed. */
const FOREIGN: ReadonlySet<string> = new Set([ '.wma' ])

/** What plays anywhere. */
export const PLAYABLE_EXTENSIONS: readonly string[] = Object.keys(AUDIO_TYPES).filter(extension =>
  !FOREIGN.has(extension))

/** `.MP3` in `Some Song.MP3`, lower-cased; `''` when there is none. */
export function extensionOf (fileName: string): string {
  return (/\.[^./\\]+$/).exec(fileName)?.[0].toLowerCase() ?? ''
}

/** The MIME type of a file, if it is one of those. */
export const audioTypeOf = (fileName: string): string | undefined =>
  AUDIO_TYPES[extensionOf(fileName)]

/** Whether playing a file takes a program that is not part of the app. */
export const needsFfmpeg = (fileName: string): boolean =>
  FOREIGN.has(extensionOf(fileName))

/**
 * What a file manager would not show either: `.Trashes`, `.git`, and the `._song.mp3` macOS
 * leaves beside every real one. But there is a record called `...And Justice for All`.
 */
export const isHidden = (fileName: string): boolean =>
  (/^\.(?!\.)/).test(fileName)

export function isAudioFile (fileName: string): boolean {
  return !isHidden(fileName) && audioTypeOf(fileName) !== undefined
}
