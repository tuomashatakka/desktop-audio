/**
 * Playlists as `.m3u8` files, which is what every other player can read.
 *
 * Writing one is easy. Reading one is finding out which of *these* tracks it
 * means: it may come from another machine, with the same music under another
 * folder, so an entry is recognised by how much of the end of its path agrees.
 */
import { STEP } from '../utils/schedule'
import type { Steps } from '../utils/schedule'
import type { Track } from './types'


const TITLE_TAG = '#PLAYLIST:'
const INFO_TAG  = '#EXTINF:'

/** What is in brackets. */
const ASIDE = /\s*[([][^)\]]*[)\]]/g

/** What in the name of a file or a folder only says which of them it is. */
const NUMBERING = /[^\p{L}]|artist|audio|cd|dis[ck]|side|title|track|unknown|untitled/giu

export interface PlaylistFile {
  readonly name:    string | null
  readonly entries: readonly PlaylistEntry[]
}

export interface PlaylistEntry {
  readonly path: string

  /** Conventionally `Artist - Title`. */
  readonly label: string | null
}

/** The tracks whose files share a name, which on most records is a number. */
interface Namesakes {
  readonly all: Track[]

  /** By the name of the folder each is in. */
  readonly byFolder: Map<string, Track[]>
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

/** `.m3u` predates UTF-8, and nothing in a file says which it is in, unless it is UTF-16. */
export function decodePlaylist (bytes: ArrayBuffer): string {
  const [ first, second ] = new Uint8Array(bytes)
  if (first === 0xff && second === 0xfe)
    return new TextDecoder('utf-16le').decode(bytes)
  if (first === 0xfe && second === 0xff)
    return new TextDecoder('utf-16be').decode(bytes)

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  }
  catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** `http://…`: something to be listened to, and no file. */
const isStream = (location: string): boolean =>
  (/^(?!file:)[a-z][a-z\d+.-]+:\/\//i).test(location)

/** Undoes `%20` and the like, in what may just as well be called `100% Live`. */
function unescaped (path: string): string {
  try {
    return decodeURIComponent(path)
  }
  catch {
    return path
  }
}

/** A `file://` URL as the path it is; anything else as it stands. */
function pathOf (location: string): string {
  if (!(/^file:/i).test(location))
    return location

  try {
    return unescaped(new URL(location).pathname).replace(/^\/(?=[a-z]:)/i, '')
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

/** Without `(Remastered 2011)` and the like, which one program writes and another leaves out. */
const plain = (text: string): string =>
  fold(flat(text)).replace(ASIDE, '')
    .trim() || fold(flat(text))

/** What an entry says it is, against what a track is: the title, and in whatever order the artist. */
function isCalled (label: string, { artist, title }: Track): boolean {
  const said = plain(label)
  const name = plain(title)
  return said === name || said.includes(name) && said.includes(plain(artist))
}

/** Whether an entry says it is something else altogether. That one of the two is right is enough for it not to. */
function isUnlike (label: string, { artist, title }: Track): boolean {
  const said = plain(label)
  return !said.includes(plain(title)) && !said.includes(plain(artist))
}

/** Whether a name is that of a song, or a record. `01`, `Track 03` and `CD1` could be any. */
const isTelling = (name: string): boolean =>
  name.replace(NUMBERING, '').length > 2

/** The file and its folders, last first, by what they are called: what a file ends in is not part of that. */
const namesOf = ([ file = '', ...folders ]: readonly string[]): readonly string[] =>
  [ file.replace(/\.[^.]*$/, ''), ...folders ]

/**
 * Of those in a folder of the same name, the one most of whose path agrees, and then the one
 * that is meant. What agrees may not say much, and then it has to be what the entry describes.
 */
function closest (near: readonly Track[], { all }: Namesakes, wanted: readonly string[], label: string | null): Track | undefined {
  const scored = near.map(track =>
    ({ track, score: agreement(wanted, reversedSegments(track.path)) + (label !== null && isCalled(label, track) ? 0.5 : 0) }))
  const { track, score } = scored.reduce((leader, candidate) =>
    candidate.score > leader.score ? candidate : leader)

  const names  = namesOf(wanted.slice(0, score)).filter(isTelling)
  const isSame = score === reversedSegments(track.path).length
  if (label === null || isSame || names.length > 1 || isCalled(label, track))
    return track
  return all.find(other =>
    isCalled(label, other)) ?? (names.length > 0 && !isUnlike(label, track) ? track : undefined)
}

/**
 * The one that is meant where only the name of the file agrees: the one the entry describes,
 * or else the only one there is, if that name says as much as that.
 */
function byNameAlone ({ all }: Namesakes, wanted: readonly string[], label: string | null): Track | undefined {
  if (label !== null) {
    const described = all.find(track =>
      isCalled(label, track))
    if (described)
      return described
  }

  const [ first, ...others ] = all
  const [ name = '' ]        = namesOf(wanted)
  if (!first || label === null && wanted.length === 1)
    return first
  return others.length === 0 && isTelling(name) && (label === null || name.includes(plain(first.artist)))
    ? first
    : undefined
}

function* namesakesSteps (names: readonly string[], tracks: readonly Track[]): Steps<ReadonlyMap<string, Namesakes>> {
  const byName = new Map<string, Namesakes>(names.map(name =>
    [ name, { all: [], byFolder: new Map() }]))

  for (const [ i, track ] of tracks.entries()) {
    const namesakes = byName.get(fileNameOf(track.path))
    if (namesakes) {
      const [ , folder = '' ] = reversedSegments(track.path)
      const near              = namesakes.byFolder.get(folder) ?? []
      near.push(track)
      namesakes.byFolder.set(folder, near)
      namesakes.all.push(track)
    }
    if (i % STEP === 0)
      yield
  }
  return byName
}

/**
 * The tracks a playlist's entries stand for, in its order.
 *
 * Files that share a name — every album has an `01.mp3` — are told apart by the
 * folders above them, and then by the label.
 */
export function* matchSteps (entries: readonly PlaylistEntry[], tracks: readonly Track[]): Steps<readonly Track[]> {
  // As it is written, and as it may have been meant.
  const spellings = ({ path }: PlaylistEntry) =>
    isStream(path) ? [] : [ ...new Set([ path, unescaped(path) ]) ]

  const byName = yield* namesakesSteps(entries.flatMap(spellings).map(fileNameOf), tracks)
  const find   = (path: string, said: string | null): Track | undefined => {
    const wanted    = reversedSegments(path)
    const label     = said !== null && isTelling(said) ? said : null
    const namesakes = byName.get(wanted[0] ?? '')
    const near      = namesakes?.byFolder.get(wanted[1] ?? '')
    return near
      ? closest(near, namesakes!, wanted, label)
      : namesakes && byNameAlone(namesakes, wanted, label)
  }

  const matches: Track[] = []
  for (const entry of entries) {
    for (const path of spellings(entry)) {
      const track = find(path, entry.label)
      if (track) {
        matches.push(track)
        break
      }
    }
    yield
  }
  return matches
}
