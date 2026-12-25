/** Which picture in a folder is the cover of the music in it. */

const PICTURE_TYPES: Readonly<Record<string, string>> = {
  jpg:  'image/jpeg',
  jpeg: 'image/jpeg',
  png:  'image/png',
  webp: 'image/webp',
  gif:  'image/gif',
  avif: 'image/avif',
}

/**
 * What a cover is called, the likeliest first. Rippers write the first three; the rest is
 * what people and shops do, before and after the name of the record.
 */
const NAMES: readonly RegExp[] = [
  /^cover$/,
  /^folder$/,
  /^front$/,
  /^album ?art(?:work)?$/,
  /^(?:artwork|art|album|jacket|sleeve)$/,
  /\b(?:front|cover)\b/,
  // What Windows Media Player leaves, large and small.
  /^albumart.*large$/,
  /^albumart/,
]

/** `.jpg` of `Front (2).JPG`, without the dot; what is not a picture has none of these. */
const typeOf = (name: string): string | undefined =>
  PICTURE_TYPES[(/\.([a-z]+)$/i).exec(name)?.[1]?.toLowerCase() ?? '']

/** How likely a file is to be a cover, 0 being the likeliest. */
function rankOf (name: string): number {
  if (name.startsWith('.') || !typeOf(name))
    return Infinity

  const stem = name.slice(0, name.lastIndexOf('.')).toLowerCase()
    .replace(/[_\-.]+/g, ' ')
    .trim()
  // There is no back to show anywhere, not even one that is next to a front.
  const rank = (/\b(?:back|inlay|booklet|disc|cd)\b/).test(stem)
    ? -1
    : NAMES.findIndex(pattern =>
      pattern.test(stem))
  return rank < 0 ? Infinity : rank
}

export const isCoverFile = (name: string): boolean =>
  rankOf(name) < Infinity

export const pictureTypeOf = (name: string): string =>
  typeOf(name) ?? 'image/jpeg'

/** The best of the names in a folder, or `null` for none that is one. */
export function coverAmong (names: Iterable<string>): string | null {
  let best: string | null = null
  for (const name of names)
    if (rankOf(name) < (best === null ? Infinity : rankOf(best)))
      best = name
  return best
}
