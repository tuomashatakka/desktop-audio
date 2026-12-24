import { beforeEach, describe, expect, it } from 'vitest'
import { Listening } from '../../../src/app/services/playback/listening'


let listening: Listening

/** Listen from where it is to `end`, a second at a time. @returns When it counted. */
function listen (start: number, end: number, duration: number): readonly number[] {
  return Array.from({ length: end - start }, (_, i) =>
    start + i + 1).filter(position =>
    listening.reach(position, duration))
}

beforeEach(() => {
  listening = new Listening()
  listening.begin()
})

describe('a track that was listened to', () => {
  it('is one half of which was heard, once', () => {
    expect(listen(0, 100, 100)).toEqual([ 50 ])
  })

  it('is one four minutes of which were, if it is very long', () => {
    expect(listen(0, 1000, 3600)).toEqual([ 240 ])
  })

  it('is not one that was skipped through', () => {
    expect(listen(0, 10, 100)).toEqual([])
    listening.jumpTo(80)
    expect(listen(80, 100, 100)).toEqual([])
  })

  it('may have been heard anywhere, in any order', () => {
    expect(listen(0, 30, 100)).toEqual([])
    listening.jumpTo(10)
    expect(listen(10, 40, 100)).toEqual([ 30 ])
  })

  it('counts again each time round when it repeats', () => {
    listen(0, 100, 100)
    expect(listen(0, 100, 100)).toEqual([ 50 ])
  })

  it('goes on from where it was left, and does not count again if it has', () => {
    listening.resume(30, 100)
    expect(listen(30, 100, 100)).toEqual([ 50 ])

    listening.resume(70, 100)
    expect(listen(70, 100, 100)).toEqual([])

    // One the library does not know the length of may turn out to have one.
    listening.resume(10, 0)
    expect(listen(10, 100, 100)).toEqual([ 50 ])
  })

  it('does not count for as long as nobody knows how long it is', () => {
    expect(listen(0, 200, NaN)).toEqual([])
  })
})
