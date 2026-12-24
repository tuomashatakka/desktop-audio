/**
 * Which files are music. On its own, because the page asks too, and importing
 * the tag parser to answer would put all of it in the main bundle.
 */

/** Files this app lists. What a tag parser accepts is a much longer list. */
export const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
  '.mp3', '.m4a', '.flac', '.wav', '.ogg', '.oga',
  '.aac', '.opus', '.webm', '.wma', '.aiff', '.aif',
])

/** `.MP3` in `Some Song.MP3`, lower-cased; `''` when there is none. */
export function extensionOf (fileName: string): string {
  return (/\.[^./\\]+$/).exec(fileName)?.[0].toLowerCase() ?? ''
}

/** Dotfiles are out: macOS leaves a `._song.mp3` shadow beside every real one. */
export function isAudioFile (fileName: string): boolean {
  return !fileName.startsWith('.') && AUDIO_EXTENSIONS.has(extensionOf(fileName))
}
