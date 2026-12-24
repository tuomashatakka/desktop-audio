import { describe, expect, it } from 'vitest'
import { searchTracks } from '../../src/app/utils/search'
import { idsOf, makeTrack } from '../helpers/fixtures'


const library = [
  makeTrack({ id: 'kid-a', title: 'Idioteque', artist: 'Radiohead', album: 'Kid A', year: 2000 }),
  makeTrack({ id: 'homogenic', title: 'Jóga', artist: 'Björk', album: 'Homogenic', year: 1997 }),
]

const found = (query: string) =>
  idsOf(searchTracks(library, query))

describe('searchTracks', () => {
  it('returns the very same list when there is nothing to look for', () => {
    expect(searchTracks(library, '   ')).toBe(library)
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
    searchTracks([ edited ], 'before')
    expect(searchTracks([{ ...edited, title: 'After' }], 'after')).toHaveLength(1)
  })
})
