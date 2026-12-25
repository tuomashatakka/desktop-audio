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

  describe('beside words', () => {
    const shelf = [
      makeTrack({ id: 'live', title: 'Creep (Live)', artist: 'Radiohead', album: 'Rarities', year: 1994, rating: 5 }),
      makeTrack({ id: 'creep', title: 'Creep', artist: 'Radiohead', album: 'Pablo Honey', year: 1993, rating: 3, genre: 'Rock', format: 'FLAC' }),
      makeTrack({ id: 'cover', title: 'Creep', artist: 'Scala', albumArtist: 'Scala & Kolacny', album: 'On the Rocks', year: 2002 }),
      makeTrack({ id: 'zero', title: 'Re:Zero', artist: 'Someone', album: '12:30', bpm: 128 }),
    ]
    const among = (query: string) =>
      idsOf(search(shelf, query))

    it.each([
      [ '"pablo honey"', [ 'creep' ]],
      [ '"honey pablo"', []],
      [ 'creep -live', [ 'creep', 'cover' ]],
      [ 'creep -"pablo honey" -live', [ 'cover' ]],
      [ 'artist:scala', [ 'cover' ]],
      [ 'artist:"scala & kolacny"', [ 'cover' ]],
      [ 'Title:CREEP -artist:radiohead', [ 'cover' ]],
      [ 'rock', [ 'creep', 'cover' ]],
      [ 'genre:rock', [ 'creep' ]],
      [ 'format:flac', [ 'creep' ]],
      [ 'year:1993', [ 'creep' ]],
      [ 'year:1993-1999', [ 'live', 'creep' ]],
      [ 'year:1994- creep', [ 'live', 'cover' ]],
      [ 'rating:4+', [ 'live' ]],
      [ 'rating:<4 creep', [ 'creep', 'cover' ]],
      [ 'bpm:>120', [ 'zero' ]],
    ])('%s', (query, ids) => {
      expect(among(query)).toEqual(ids)
    })

    it('leaves alone what only looks like it', () => {
      expect(among('re:zero')).toEqual([ 'zero' ])
      expect(among('12:30')).toEqual([ 'zero' ])
      expect(among('constructor:')).toEqual([])
    })

    it('narrows nothing down before there is something to go by', () => {
      for (const unfinished of [ 'artist:', 'year:', 'year:19x', '-', '"', '-artist:' ])
        expect(among(unfinished), unfinished).toHaveLength(4)
    })
  })
})
