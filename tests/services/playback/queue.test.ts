import { describe, expect, it } from 'vitest'
import {
  createQueue, currentOf, EMPTY_QUEUE, neighbour,
  withAppended, withMoved, withNext, withoutTracks, withShuffle,
} from '../../../src/app/services/playback/queue'
import type { PlayQueue } from '../../../src/app/services/playback/queue'
import { idsOf, makeTrack } from '../../helpers/fixtures'


const tracksNamed = (names: string) =>
  [ ...names ].map(id =>
    makeTrack({ id }))

const queueOf = (names: string, index = 0, shuffle = false) =>
  createQueue(tracksNamed(names), index, shuffle)

const listing = (queue: PlayQueue) =>
  idsOf(queue.tracks).join('')

describe('the play queue', () => {
  it('starts where it is told, and never outside itself', () => {
    expect(currentOf(queueOf('abc', 1))?.id).toBe('b')
    expect(currentOf(queueOf('abc', 9))?.id).toBe('c')
    expect(currentOf(queueOf('abc', -2))?.id).toBe('a')
    expect(createQueue([], 0, false).index).toBe(-1)
  })

  it('plays an addition next, or last', () => {
    const queue = queueOf('abc', 1)

    expect(listing(withNext(queue, tracksNamed('xy')))).toBe('abxyc')
    expect(listing(withAppended(queue, tracksNamed('xy')))).toBe('abcxy')
  })

  it('moves a track that is already waiting instead of duplicating it', () => {
    const queue = withNext(queueOf('abcd', 1), tracksNamed('d'))

    expect(listing(queue)).toBe('abdc')
    expect(currentOf(queue)?.id).toBe('b')
  })

  it('will not queue the current track behind itself', () => {
    const queue = queueOf('abc', 1)
    expect(withNext(queue, tracksNamed('b'))).toBe(queue)
  })

  it('keeps hold of the current track while others come and go', () => {
    const queue = withoutTracks(queueOf('abcd', 2), new Set([ 'a', 'b' ]))

    expect(listing(queue)).toBe('cd')
    expect(currentOf(queue)?.id).toBe('c')
  })

  it('reorders without changing what is playing', () => {
    const queue = withMoved(queueOf('abcde', 0), [ 'e', 'c' ], 'b')

    expect(listing(queue)).toBe('acebd')
    expect(currentOf(queue)?.id).toBe('a')
    expect(listing(withMoved(queue, [ 'a' ], null))).toBe('cebda')
    expect(withMoved(queue, [ 'missing' ], null)).toBe(queue)
    expect(withMoved(queue, [ 'c', 'e' ], 'e')).toBe(queue)
  })
})

describe('neighbour', () => {
  it('ends where the queue ends', () => {
    expect(neighbour(queueOf('abc', 0), 1, 'none')).toBe(1)
    expect(neighbour(queueOf('abc', 2), 1, 'none')).toBeNull()
    expect(neighbour(queueOf('abc', 0), -1, 'none')).toBeNull()
    expect(neighbour(EMPTY_QUEUE, 1, 'all')).toBeNull()
  })

  it('wraps both ways when repeating everything', () => {
    expect(neighbour(queueOf('abc', 2), 1, 'all')).toBe(0)
    expect(neighbour(queueOf('abc', 0), -1, 'all')).toBe(2)
  })

  // The next button still means "next" while one track loops.
  it('steps on under repeat-one', () => {
    expect(neighbour(queueOf('abc', 0), 1, 'one')).toBe(1)
  })
})

describe('shuffle', () => {
  // Walks to the end from wherever the queue is.
  const walk = (start: PlayQueue): string => {
    let queue = start
    let heard = currentOf(queue)?.id ?? ''

    for (let index = neighbour(queue, 1, 'none'); index !== null; index = neighbour(queue, 1, 'none')) {
      queue = { ...queue, index }
      heard += currentOf(queue)?.id
    }
    return heard
  }

  it('plays everything exactly once, starting with what was picked', () => {
    const heard = walk(queueOf('abcdefgh', 3, true))

    expect(heard[0]).toBe('d')
    expect([ ...heard ].sort().join('')).toBe('abcdefgh')
  })

  it('goes back to what was actually heard', () => {
    const queue = queueOf('abcdefgh', 0, true)
    const next  = neighbour(queue, 1, 'none') ?? -1

    expect(neighbour({ ...queue, index: next }, -1, 'none')).toBe(0)
  })

  it('leaves the listing alone, and the current track playing, when toggled', () => {
    const queue = queueOf('abcdef', 2)
    const on    = withShuffle(queue, true)

    expect(listing(on)).toBe('abcdef')
    expect(currentOf(on)?.id).toBe('c')
    expect(withShuffle(on, true)).toBe(on)
    expect(neighbour(withShuffle(on, false), 1, 'none')).toBe(3)
  })

  it('still honours "play next"', () => {
    const queue = withNext(queueOf('abcdef', 0, true), tracksNamed('x'))
    const next  = neighbour(queue, 1, 'none') ?? -1

    expect(queue.tracks[next]?.id).toBe('x')
  })

  it('mixes additions into what is left, never into what has played', () => {
    const queue = { ...queueOf('ab', 0, true) }
    const last  = { ...queue, index: neighbour(queue, 1, 'none') ?? -1 }

    for (const random of [ 0, 0.5, 0.999 ])
      expect(walk(withAppended(last, tracksNamed('xy'), () =>
        random))).toMatch(/^b(xy|yx)$/)
  })
})
