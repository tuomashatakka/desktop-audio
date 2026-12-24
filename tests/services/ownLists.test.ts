import { describe, expect, it } from 'vitest'
import { SMART_LIST_LENGTH, smartListSteps } from '../../src/app/services/ownLists'
import type { SmartList } from '../../src/app/services/ownLists'
import { runNow } from '../../src/app/utils/schedule'
import { idsOf, makeAlbum, makeTrack } from '../helpers/fixtures'


const LIBRARY = [
  makeTrack({ id: 'b2', album: 'B', trackNumber: 2, addedAt: 20, rating: 3 }),
  makeTrack({ id: 'b1', album: 'B', trackNumber: 1, addedAt: 20, playCount: 2, playedAt: 1 }),
  makeTrack({ id: 'a1', album: 'A', trackNumber: 1, addedAt: 10, playCount: 2, playedAt: 5, rating: 5 }),
  makeTrack({ id: 'c1', album: 'C', trackNumber: 1, addedAt: 30, playCount: 7, playedAt: 1 }),
]

const listed = (list: SmartList, tracks = LIBRARY) =>
  idsOf(runNow(smartListSteps(list, tracks)))

describe('the lists the library makes itself', () => {
  it('has what came last first, and what came together in the order it plays in', () => {
    expect(listed('added')).toEqual([ 'c1', 'b1', 'b2', 'a1' ])
  })

  it('has what is played most first, the latest of those that are played alike', () => {
    expect(listed('most-played')).toEqual([ 'c1', 'a1', 'b1' ])
  })

  it('has only what was rated, best first', () => {
    expect(listed('top-rated')).toEqual([ 'a1', 'b2' ])
  })

  it('ends somewhere', () => {
    expect(listed('added', [ ...makeAlbum(SMART_LIST_LENGTH + 10, { addedAt: 1 }) ])).toHaveLength(SMART_LIST_LENGTH)
  })
})
