/**
 * Playlists as `.m3u8` files, which is what every other player can read.
 *
 * Writing one is easy. Reading one is finding out which of *these* tracks it
 * means: it may come from another machine, with the same music under another
 * folder, so an entry is recognised by how much of the end of its path agrees.
 */
import type { Track } from './types'


const TITLE_TAG = '#PLAYLIST:'
const INFO_TAG  = '#EXTINF:'

export interface PlaylistFile {
  readonly name:    string | null
  readonly entries: readonly PlaylistEntry[]
}

export interface PlaylistEntry {
  readonly path: string

  /** Conventionally `Artist - Title`. */
  readonly label: string | null
}

const labelOf = ({ artist, title }: Track): string =>
  `${artist} - ${title}`

/** One line, whatever the tags hold. */
const flat = (text: string): string =>
  text.replace(/\s+/g, ' ').trim()

export function toM3u (name: string, tracks: readonly Track[]): string {
  return [
    '#EXTM3U',
    TITLE_TAG + flat(name),
    ...tracks.flatMap(track =>
      [ `${INFO_TAG}${Math.round(track.duration)},${flat(labelOf(track))}`, track.path ]),
    '',
  ].join('\n')
}

/** `.m3u` predates UTF-8, and nothing in a file says which it is in. */
export function decodePlaylist (bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }
  catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** A `file://` URL as the path it is; anything else as it stands. */
function pathOf (location: string): string {
  if (!(/^file:/i).test(location))
    return location

  try {
    return decodeURIComponent(new URL(location).pathname).replace(/^\/(?=[a-z]:)/i, '')
  }
  catch {
    return location
  }
}

export function parseM3u (text: string): PlaylistFile {
  const entries: PlaylistEntry[] = []
  let name: string | null  = null
  let label: string | null = null

  for (const line of text.split(/\r\n|\r|\n/).map(raw =>
    raw.trim()))
    if (line.startsWith(TITLE_TAG))
      name = line.slice(TITLE_TAG.length).trim() || null
    else if (line.startsWith(INFO_TAG))
      label = line.slice(line.indexOf(',') + 1).trim() || null
    else if (line && !line.startsWith('#')) {
      entries.push({ path: pathOf(line), label })
      label = null
    }

  return { name, entries }
}

/** The one spelling every platform shares. */
const fold = (path: string): string =>
  path.normalize('NFC').toLowerCase()

const fileNameOf = (path: string): string =>
  fold(path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1))

/** Folders and name, last first. */
const reversedSegments = (path: string): readonly string[] =>
  fold(path).split(/[\\/]+/)
    .filter(segment =>
      segment !== '' && segment !== '.')
    .reverse()

/** How many segments two paths have in common, counting from the end. */
function agreement (one: readonly string[], other: readonly string[]): number {
  const end = one.findIndex((segment, i) =>
    segment !== other[i])
  return end < 0 ? one.length : end
}

/**
 * The tracks a playlist's entries stand for, in its order.
 *
 * Files that share a name — every album has an `01.mp3` — are told apart by the
 * folders above them, and then by the label.
 */
export function matchEntries (entries: readonly PlaylistEntry[], tracks: readonly Track[]): readonly Track[] {
  // Every track is looked at once, and only by name: a library may be large.
  const byName = new Map<string, Track[]>(entries.map(({ path }) =>
    [ fileNameOf(path), []]))
  for (const track of tracks)
    byName.get(fileNameOf(track.path))?.push(track)

  return entries.flatMap(({ path, label }) => {
    const wanted     = reversedSegments(path)
    const candidates = (byName.get(fileNameOf(path)) ?? []).map(track =>
      ({ track, score: agreement(wanted, reversedSegments(track.path)) + (label === flat(labelOf(track)) ? 0.5 : 0) }))
    const best = candidates.reduce<(typeof candidates)[number] | null>((leader, candidate) =>
      leader && leader.score >= candidate.score ? leader : candidate, null)
    return best ? [ best.track ] : []
  })
}
