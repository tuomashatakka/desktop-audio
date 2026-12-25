import { describe, expect, it } from 'vitest'
import { listLabel, savedSearchSteps } from '../../src/app/services/ownLists'
import {
  isSavedList, newSearch, normalizeSearches, patchSearch, putBack, withinFolder,
} from '../../src/app/services/savedSearches'
import { runNow } from '../../src/app/utils/schedule'
import { idsOf, makeTrack } from '../helpers/fixtures'


const JAZZ = newSearch('Jazz', 'genre:jazz')
const LOUD = newSearch('Loud', 'loud')

describe('saved searches', () => {
  it('are lists, and none of the others is one', () => {
    expect(isSavedList(JAZZ.id)).toBe(true)
    expect([ 'queue', 'added', null ].some(isSavedList)).toBe(false)
  })

  it('survive whatever was stored', () => {
    expect(normalizeSearches(null)).toEqual([])
    expect(normalizeSearches({ nonsense: true })).toEqual([])
    expect(normalizeSearches([ JAZZ, null, { name: 'Empty', query: ' ' }, { name: 'None' }])).toEqual([ JAZZ ])

    const [ nameless ] = normalizeSearches([{ id: 'odd', query: 'x' }])
    expect(nameless).toMatchObject({ name: 'x', query: 'x' })
    expect(isSavedList(nameless!.id)).toBe(true)
  })

  it('change one at a time, and come back where they were', () => {
    expect(patchSearch(LOUD.id, { query: 'quiet' })([ JAZZ, LOUD ])).toEqual([ JAZZ, { ...LOUD, query: 'quiet' }])
    expect(putBack(JAZZ, 0)([ LOUD ])).toEqual([ JAZZ, LOUD ])
  })

  it('mean the same of the whole library as they did of a folder', () => {
    const tracks = [ '/music/Live/1.mp3', '/music/Live at home/1.mp3', '/music/2.mp3' ].map(path =>
      makeTrack({ id: path, path, title: 'Song' }))
    const found = (folder: string | null, query = 'song') =>
      idsOf(runNow(savedSearchSteps(newSearch('', withinFolder(query, folder)), tracks)))

    expect(found('/music/Live')).toEqual([ '/music/Live/1.mp3' ])
    expect(found('/music/')).toHaveLength(3)
    expect(found(null)).toHaveLength(3)
    expect(withinFolder('x', 'C:\\Music')).toBe('path:"C:\\Music\\" x')
    // As it was typed: nobody has to close a quote to be understood.
    expect(found('/music/Live', '"son')).toEqual([ '/music/Live/1.mp3' ])
  })

  it('have records in running order', () => {
    const tracks = [ 3, 1, 2 ].map(trackNumber =>
      makeTrack({ id: `${trackNumber}`, genre: 'Jazz', album: 'Blue', trackNumber }))
    expect(idsOf(runNow(savedSearchSteps(JAZZ, tracks)))).toEqual([ '1', '2', '3' ])
  })

  it('go by their name', () => {
    expect(listLabel(JAZZ.id, [ LOUD, JAZZ ])).toMatchObject({ title: 'Jazz', empty: expect.stringContaining('genre:jazz') })
    expect(listLabel('queue', []).title).toBe('Playback queue')
  })
})
