import { describe, expect, it } from 'vitest'
import { runNow } from '../../src/app/utils/schedule'
import { searchSteps } from '../../src/app/utils/search'
import type { Track } from '../../src/app/services/types'
import { idsOf, makeTrack } from '../helpers/fixtures'


const library = [
  makeTrack({ id: 'kid-a', title: 'Idioteque', artist: 'Radiohead', album: 'Kid A', year: 2000 }),
  makeTrack({ id: 'homogenic', title: 'Jóga', artist: 'Björk', album: 'Homogenic', year: 1997 }),
]

const search = (tracks: readonly Track[], query: string) =>
  runNow(searchSteps({ tracks, query }))

const found = (query: string) =>
  idsOf(search(library, query))

describe('searchSteps', () => {
  it('returns the very same list when there is nothing to look for', () => {
    expect(search(library, '   ')).toBe(library)
  })

  it('wants every word, in any order and any field', () => {
    expect(found('2000 kid radio')).toEqual([ 'kid-a' ])
    expect(found('kid björk')).toEqual([])
  })

  it('folds case and accents on both sides', () => {
    expect(found('BJORK joga')).toEqual([ 'homogenic' ])
    expect(found('björk')).toEqual([ 'homogenic' ])
  })

  it('notices an edited track', () => {
    const edited = { ...makeTrack({ id: 'x', title: 'Before' }) }
    search([ edited ], 'before')
    expect(search([{ ...edited, title: 'After' }], 'after')).toHaveLength(1)
  })
})
