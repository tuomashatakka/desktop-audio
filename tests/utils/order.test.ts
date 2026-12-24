import { describe, expect, it } from 'vitest'
import { buildGroups } from '../../src/app/utils/grouping'
import { comparatorFor, compareAlbumOrder } from '../../src/app/utils/order'
import type { SortDir, SortKey } from '../../src/app/utils/order'
import { makeTrack } from '../helpers/fixtures'
import type { Track } from '../../src/app/services/types'


const titles = (tracks: readonly Track[]) =>
  tracks.map(track =>
    track.title)

const sorted = (tracks: readonly Track[], key: SortKey, dir: SortDir = 'asc') =>
  titles([ ...tracks ].sort(comparatorFor(key, dir)))

const named = (title: string, overrides: Partial<Track> = {}) =>
  makeTrack({ id: `/music/${title}`, title, ...overrides })

describe('sorting', () => {
  it('reads numbers as numbers, and ignores case and accents', () => {
    const tracks = [ 'Track 10', 'zebra', 'track 2', 'Ápple', 'apricot' ].map(title =>
      named(title))
    expect(sorted(tracks, 'title')).toEqual([ 'Ápple', 'apricot', 'track 2', 'Track 10', 'zebra' ])
  })

  it('keeps an album in running order whichever way the column runs', () => {
    const tracks = [
      named('b2', { album: 'B', discNumber: 1, trackNumber: 2 }),
      named('b1', { album: 'B', trackNumber: 1 }),
      named('b3', { album: 'B', discNumber: 2, trackNumber: 1 }),
      named('a1', { album: 'A', trackNumber: 1 }),
    ]

    expect(sorted(tracks, 'album')).toEqual([ 'a1', 'b1', 'b2', 'b3' ])
    expect(sorted(tracks, 'album', 'desc')).toEqual([ 'b1', 'b2', 'b3', 'a1' ])
  })

  it('puts an unnumbered track after the numbered ones', () => {
    const tracks = [ named('loose'), named('two', { trackNumber: 2 }) ]
    expect(titles(tracks.sort(compareAlbumOrder))).toEqual([ 'two', 'loose' ])
  })

  it('compares numeric columns numerically, missing values lowest', () => {
    const tracks = [ named('b', { bpm: 120 }), named('a', { bpm: 90 }), named('none') ]
    expect(sorted(tracks, 'bpm', 'desc')).toEqual([ 'b', 'a', 'none' ])
  })
})

describe('grouping', () => {
  const on = (folder: string, title: string, overrides: Partial<Track> = {}) =>
    named(title, { path: `/music/${folder}/${title}.mp3`, ...overrides })

  it('keeps a record with a guest on it in one piece', () => {
    const groups = buildGroups([
      on('x', '2', { artist: 'A feat. B', album: 'X', trackNumber: 2 }),
      on('x', '1', { artist: 'A', album: 'X', trackNumber: 1 }),
    ], 'album')

    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ label: 'X', subtitle: 'Various Artists · 2 tracks' })
    expect(titles(groups[0]?.tracks ?? [])).toEqual([ '1', '2' ])
  })

  it('keeps two records that share a name apart', () => {
    const groups = buildGroups([
      on('a', '1', { albumArtist: 'A', album: 'Greatest Hits' }),
      on('b', '2', { albumArtist: 'B', album: 'Greatest Hits' }),
    ], 'album')

    expect(groups.map(group =>
      group.subtitle)).toEqual([ 'A · 1 track', 'B · 1 track' ])
  })

  it('is alphabetical by default and follows the list when that was sorted', () => {
    const tracks = [ on('z', '1', { artist: 'Z' }), on('a', '2', { artist: 'A' }) ]
    const labels = (isSorted: boolean) =>
      buildGroups(tracks, 'artist', isSorted).map(group =>
        group.label)

    expect(labels(false)).toEqual([ 'A', 'Z' ])
    expect(labels(true)).toEqual([ 'Z', 'A' ])
    expect(buildGroups(tracks, 'none')).toEqual([])
  })
})
