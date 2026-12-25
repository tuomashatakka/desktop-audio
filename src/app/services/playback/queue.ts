/**
 * The play queue, as a value.
 *
 * Every operation takes a queue and returns the next one, so the engine can
 * hold it, the UI can render it and a test can check it without any of them
 * owning a class. A track appears at most once: queueing something that is
 * already waiting moves it, which is what "play this next" means when it was
 * going to play eventually anyway.
 *
 * Shuffle is an *order*, not a coin toss per step. The permutation is drawn
 * once and walked, so nothing repeats until everything has played, and
 * "previous" goes back to what was actually heard.
 */
import { moveBefore } from '../../utils/list'
import type { Track } from '../types'


export const EMPTY_QUEUE: PlayQueue = { tracks: [], index: -1, order: null }

export type RepeatMode = 'none' | 'one' | 'all'

/** Direction of travel through the queue, as asked for by the transport. */
export type Step = 1 | -1

export interface PlayQueue {
  readonly tracks: readonly Track[]

  /** Where in `tracks` playback is; `-1` for nowhere. */
  readonly index: number

  /** Track ids in the order they will play; `null` while that is just `tracks`. */
  readonly order: readonly string[] | null
}

/** Where to put something, given how long a list is and where in it the current track is. */
type Position = (length: number, current: number) => number

interface Positions {
  readonly list:  Position
  readonly order: Position
}

/** Fisher–Yates over a copy. */
function shuffled<T> (items: readonly T[], random: () => number = Math.random): T[] {
  const out = [ ...items ]
  for (let i = out.length - 1; i > 0; i--) {
    const j         = Math.floor(random() * (i + 1));
    [ out[i], out[j] ] = [ out[j] as T, out[i] as T ]
  }
  return out
}

export const idsOf = (tracks: readonly Track[]) =>
  tracks.map(track =>
    track.id)

export const currentOf = (queue: PlayQueue): Track | null =>
  queue.tracks[queue.index] ?? null

const playOrder = (queue: PlayQueue): readonly string[] =>
  queue.order ?? idsOf(queue.tracks)

/** Rebuild a queue around new `tracks`, keeping hold of whatever is current. */
function rebuild (queue: PlayQueue, tracks: readonly Track[], order: readonly string[] | null): PlayQueue {
  const currentId = currentOf(queue)?.id

  return {
    tracks,
    order,
    index: tracks.findIndex(track =>
      track.id === currentId),
  }
}

/** Turn shuffle on or off without disturbing what is playing. */
export function withShuffle (queue: PlayQueue, shuffle: boolean): PlayQueue {
  if (shuffle === (queue.order !== null))
    return queue
  if (!shuffle)
    return { ...queue, order: null }

  const current = currentOf(queue)?.id
  const rest    = idsOf(queue.tracks).filter(id =>
    id !== current)

  return { ...queue, order: [ ...current ? [ current ] : [], ...shuffled(rest) ]}
}

export function createQueue (tracks: readonly Track[], index: number, shuffle: boolean): PlayQueue {
  const clamped = tracks.length === 0 ? -1 : Math.max(0, Math.min(index, tracks.length - 1))
  return withShuffle({ tracks, index: clamped, order: null }, shuffle)
}

/** `added` minus the track that is playing, which cannot also be coming up. */
function incoming (queue: PlayQueue, added: readonly Track[]): readonly Track[] {
  const current = currentOf(queue)?.id
  return [ ...new Map(added.map(track =>
    [ track.id, track ])).values() ].filter(track =>
    track.id !== current)
}

/** Drop tracks from the queue; the current one can be among them. */
export function withoutTracks (queue: PlayQueue, trackIds: ReadonlySet<string>): PlayQueue {
  const keep = (id: string) =>
    !trackIds.has(id)

  return rebuild(
    queue,
    queue.tracks.filter(track =>
      keep(track.id)),
    queue.order?.filter(keep) ?? null
  )
}

/**
 * What follows once `doomed` have gone, the current track among them: the next in the play
 * order that stays — round the end of it, if that is how it is played.
 */
export function heirOf (queue: PlayQueue, doomed: ReadonlySet<string>, repeat: RepeatMode): string | null {
  const order = playOrder(queue)
  const from  = order.indexOf(currentOf(queue)?.id ?? '')
  const ahead = [ ...order.slice(from + 1), ...repeat === 'all' ? order.slice(0, from) : [] ]
  return ahead.find(id =>
    !doomed.has(id)) ?? null
}

/** Splice `added` into both the listing and the play order. */
function insert (
  queue: PlayQueue,
  added: readonly Track[],
  positions: Positions
): PlayQueue {
  const fresh = incoming(queue, added)
  if (fresh.length === 0)
    return queue

  const ids    = idsOf(fresh)
  const base   = withoutTracks(queue, new Set(ids))
  const tracks = [ ...base.tracks ]
  tracks.splice(positions.list(tracks.length, base.index), 0, ...fresh)

  if (!base.order)
    return rebuild(base, tracks, null)

  const order   = [ ...base.order ]
  const current = order.indexOf(currentOf(base)?.id ?? '')
  order.splice(positions.order(order.length, current), 0, ...ids)
  return rebuild(base, tracks, order)
}

/** Queue `added` straight after the current track, shuffled or not. */
export function withNext (queue: PlayQueue, added: readonly Track[]): PlayQueue {
  const after = (_length: number, current: number) =>
    current + 1
  return insert(queue, added, { list: after, order: after })
}

/** Queue `added` at the end; a shuffled queue mixes it into what is left. */
export function withAppended (queue: PlayQueue, added: readonly Track[], random: () => number = Math.random): PlayQueue {
  return insert(queue, added, {
    list: length =>
      length,
    order: (length, current) =>
      current + 1 + Math.floor(random() * (length - current)),
  })
}

/** Move tracks in the listing, to just before `beforeId` or to the end. */
export function withMoved (queue: PlayQueue, trackIds: readonly string[], beforeId: string | null): PlayQueue {
  const tracks = moveBefore(queue.tracks, track =>
    track.id, new Set(trackIds), beforeId)

  return tracks === queue.tracks ? queue : rebuild(queue, tracks, queue.order)
}

/**
 * The index a step lands on, or `null` where the queue simply ends.
 *
 * Repeat `one` is not this function's business: the transport's next button
 * still means "next" while a track is looping, and the loop itself belongs to
 * the media element.
 */
export function neighbour (queue: PlayQueue, step: Step, repeat: RepeatMode): number | null {
  const order    = playOrder(queue)
  const position = order.indexOf(currentOf(queue)?.id ?? '') + step
  const wrapped  = repeat === 'all' && order.length > 0
    ? (position + order.length) % order.length
    : position
  const id = order[wrapped]

  if (id === undefined)
    return null
  return queue.tracks.findIndex(track =>
    track.id === id)
}
