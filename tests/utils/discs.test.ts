import { describe, expect, it } from 'vitest'
import { discOf, recordFolder } from '../../src/app/utils/discs'
import { buildGroups } from '../../src/app/utils/grouping'
import { makeTrack } from '../helpers/fixtures'


const at = (path: string, more = {}) =>
  makeTrack({ id: path, path, album: 'Mellon Collie', ...more })

describe('discs', () => {
  it.each([
    [ '/m/Mellon Collie/CD1/01.flac', 1, '/m/Mellon Collie' ],
    [ '/m/Mellon Collie/Disc 2/01.flac', 2, '/m/Mellon Collie' ],
    [ '/m/Mellon Collie/disk_03 - Live/01.flac', 3, '/m/Mellon Collie' ],
    [ 'C:\\m\\Mellon Collie\\CD 2\\01.flac', 2, 'C:\\m\\Mellon Collie' ],
    [ '/m/CD2004/01.flac', 1, '/m/CD2004' ],
    [ '/m/Discovery/01.flac', 1, '/m/Discovery' ],
    [ '/m/Mellon Collie/01.flac', 1, '/m/Mellon Collie' ],
  ])('%s', (path, disc, folder) => {
    expect(discOf(at(path))).toBe(disc)
    expect(recordFolder(path)).toBe(folder)
  })

  it('goes by what the track says itself first', () => {
    expect(discOf(at('/m/x/CD1/01.flac', { discNumber: 2 }))).toBe(2)
  })

  it('makes one record of the folders of its discs, played one after the other', () => {
    const tracks = [
      at('/m/Mellon Collie/CD2/01.flac', { title: 'Where Boys Fear to Tread', trackNumber: 1 }),
      at('/m/Mellon Collie/CD1/02.flac', { title: 'Tonight, Tonight', trackNumber: 2 }),
      at('/m/Mellon Collie/CD1/01.flac', { title: 'Mellon Collie', trackNumber: 1 }),
      // Of the same name, and lying elsewhere: that is another one.
      at('/m/Tribute/CD1/01.flac', { title: 'Cover', trackNumber: 1 }),
    ]
    const groups = buildGroups(tracks, 'album')
    expect(groups.map(({ tracks: { length }}) =>
      length).sort()).toEqual([ 1, 3 ])
    expect(groups.find(({ tracks: { length }}) =>
      length === 3)?.tracks.map(({ title }) =>
      title)).toEqual([ 'Mellon Collie', 'Tonight, Tonight', 'Where Boys Fear to Tread' ])
  })
})

describe('genres', () => {
  it('are one however they are spelt, and in the order of the records in them', () => {
    const groups = buildGroups([
      makeTrack({ id: '1', genre: 'Rock', artist: 'B', album: 'Z', title: 'Second' }),
      makeTrack({ id: '2', genre: 'rock', artist: 'A', album: 'Z', title: 'First' }),
      makeTrack({ id: '3', artist: 'A' }),
      makeTrack({ id: '4', genre: 'Jazz' }),
    ], 'genre')

    expect(groups.map(({ label, subtitle }) =>
      [ label, subtitle ])).toEqual([[ 'Jazz', '1 track' ], [ 'rock', '2 tracks' ], [ 'Unknown Genre', '1 track' ]])
    expect(groups[1]?.tracks.map(({ title }) =>
      title)).toEqual([ 'First', 'Second' ])
  })
})
