import { describe, expect, it } from 'vitest'
import { decodePlaylist, matchSteps, parseM3u, toM3u } from '../../src/app/services/m3u'
import type { PlaylistEntry } from '../../src/app/services/m3u'
import type { Track } from '../../src/app/services/types'
import { runNow } from '../../src/app/utils/schedule'
import { idsOf, makeTrack } from '../helpers/fixtures'


const ONE   = makeTrack({ id: '/music/Björk/Post/01.mp3', artist: 'Björk', title: 'Army of Me', duration: 233.6 })
const TWO   = makeTrack({ id: '/music/Air/Moon Safari/01.mp3', artist: 'Air', title: 'La femme d’argent' })
const THREE = makeTrack({ id: '/music/Air/Moon Safari/02.mp3', artist: 'Air', title: 'Sexy\nBoy' })
const ALL   = [ ONE, TWO, THREE ]

const matchEntries = (entries: readonly PlaylistEntry[], tracks: readonly Track[]) =>
  runNow(matchSteps(entries, tracks))

const matched = (...paths: string[]) =>
  idsOf(matchEntries(paths.map(path =>
    ({ path, label: null })), ALL))

const bytes = (...values: number[]) =>
  new Uint8Array(values).buffer

describe('toM3u and parseM3u', () => {
  it('round-trip a playlist, in order', () => {
    const { name, entries } = parseM3u(toM3u('Late  night', [ THREE, ONE ]))
    expect(name).toBe('Late night')
    expect(entries).toEqual([
      { path: THREE.path, label: 'Air - Sexy Boy' },
      { path: ONE.path, label: 'Björk - Army of Me' },
    ])
    expect(idsOf(matchEntries(entries, ALL))).toEqual([ THREE.id, ONE.id ])
  })

  it('reads what others write', () => {
    expect(parseM3u('\uFEFF#EXTM3U\r\n#EXTVLCOPT:x\r\n#EXTINF:1 tvg-id="",A - B\r\nfile:///C:/My%20Music/b.mp3\r\n\r\nplain.mp3')).toEqual({
      name:    null,
      entries: [
        { path: 'C:/My Music/b.mp3', label: 'A - B' },
        { path: 'plain.mp3', label: null },
      ],
    })
  })
})

describe('decodePlaylist', () => {
  it('takes either encoding', () => {
    expect(decodePlaylist(bytes(0x42, 0xc3, 0xb6))).toBe('Bö')
    expect(decodePlaylist(bytes(0x42, 0xf6))).toBe('Bö')
    expect(decodePlaylist(bytes(0xff, 0xfe, 0x42, 0, 0xf6, 0))).toBe('Bö')
    expect(decodePlaylist(bytes(0xfe, 0xff, 0, 0x42, 0, 0xf6))).toBe('Bö')
  })
})

describe('matching entries', () => {
  it('recognises a file wherever the music is kept', () => {
    expect(matched('D:\\Audio\\air\\moon safari\\02.MP3', '../Bjo\u0308rk/Post/01.mp3')).toEqual([ THREE.id, ONE.id ])
  })

  it('tells files of one name apart by their folders, then by their label', () => {
    expect(matched('Moon Safari/01.mp3', 'Post/01.mp3')).toEqual([ TWO.id, ONE.id ])
    expect(idsOf(matchEntries([{ path: '01.mp3', label: 'Air - La femme d’argent' }], ALL))).toEqual([ TWO.id ])
  })

  it('leaves out what is not there', () => {
    expect(matched('/music/other/09.mp3')).toEqual([])
  })

  it('does not take the first track of another record for it, nor a stream', () => {
    expect(matched('/other/Homogenic/01.mp3')).toEqual([])
    expect(matched('http://radio.example/Post/01.mp3')).toEqual([])
    expect(matchEntries([{ path: '/other/Homogenic/01.mp3', label: 'Björk - Hunter' }], ALL)).toEqual([])
    // It says that it is that one, whatever its folder is called by now.
    expect(idsOf(matchEntries([{ path: '/old/debut/01.mp3', label: 'björk - Army Of Me' }], ALL))).toEqual([ ONE.id ])
  })

  it('recognises a song by its name alone, if there is only one that is called that', () => {
    const airbag = makeTrack({ id: '/home/me/Musik/Radiohead - Airbag.mp3', artist: 'Radiohead', title: 'Airbag' })
    const song   = makeTrack({ id: '/home/me/Musik/Song.mp3', artist: 'Me', title: 'Song (Remastered)' })
    const intro  = makeTrack({ id: '/home/me/Air/Intro.mp3', artist: 'Air', title: 'Intro' })
    const third  = makeTrack({ id: '/home/me/New/Track 03.mp3', artist: 'Me', title: 'Third' })
    const find   = (path: string, label: string | null = null) =>
      idsOf(matchEntries([{ path, label }], [ airbag, song, intro, third ]))

    expect(find('C:\\Users\\me\\Music\\Radiohead - Airbag.mp3')).toEqual([ airbag.id ])
    expect(find('C:\\Music\\Radiohead - Airbag.mp3', 'whatever it is called there')).toEqual([ airbag.id ])
    expect(find('../Song.mp3')).toEqual([ song.id ])
    // The other way round, and with more to it, as other programs write it.
    expect(find('/x/Song.mp3', 'Song - Me')).toEqual([ song.id ])
    expect(find('/x/Track 03.mp3', 'Me - Third (Remastered 2011)')).toEqual([ third.id ])

    expect(find('/x/Track 03.mp3')).toEqual([])
    expect(find('/x/Intro.mp3', 'The xx - Intro')).toEqual([])
  })

  it('goes by what an entry says where the folders say next to nothing', () => {
    const free  = makeTrack({ id: '/m/The Beatles/Anthology/CD1/01.mp3', artist: 'The Beatles', title: 'Free as a Bird' })
    const queen = makeTrack({ id: '/m/Queen/Greatest Hits/Disc 1/01.mp3', artist: 'Queen', title: 'Bohemian Rhapsody' })
    const abba  = makeTrack({ id: '/m/ABBA/Greatest Hits/01.mp3', artist: 'ABBA', title: 'S.O.S.' })
    const find  = (path: string, label: string | null, tracks = [ free, queen, abba ]) =>
      idsOf(matchEntries([{ path, label }], tracks))

    expect(find('Queen\\Greatest Hits\\CD1\\01.mp3', 'Queen - Bohemian Rhapsody')).toEqual([ queen.id ])
    expect(find('Queen\\Greatest Hits\\01.mp3', 'Queen - Bohemian Rhapsody')).toEqual([ queen.id ])
    // Missing is better than something else.
    expect(find('Queen\\Greatest Hits\\CD1\\01.mp3', 'Queen - Bohemian Rhapsody', [ free, abba ])).toEqual([])
    expect(find('Greatest Hits/01.mp3', 'Queen - Bohemian Rhapsody', [ abba ])).toEqual([])

    // What it says may be of another time, or nothing at all.
    expect(find('D:\\ABBA\\Greatest Hits\\01.mp3', 'Agnetha & co - Track 1')).toEqual([ abba.id ])
    expect(find('Greatest Hits/01.mp3', 'ABBA - SOS')).toEqual([ abba.id ])
    expect(find('Greatest Hits/01.mp3', 'Unknown Artist - Track 01')).toEqual([ abba.id ])

    // A dot in a name is the end of nothing.
    const dre = makeTrack({ id: '/m/Dr. Dre/2001/01.mp3', artist: 'Dr. Dre', title: 'Lolo' })
    expect(find('01.mp3', 'Dr. Dre - Lolo', [ abba, free, dre ])).toEqual([ dre.id ])
    expect(find('CD1/01.mp3', 'J. Cole - KOD', [ free ])).toEqual([])
    expect(find(free.id, 'Whatever it had been called')).toEqual([ free.id ])
  })

  it('takes no time for a long list of numbers', () => {
    const tracks  = Array.from({ length: 5000 }, (_, i) =>
      makeTrack({ id: `/music/Record ${i}/01.mp3`, artist: `Artist ${i}`, title: `Song ${i}` }))
    const entries = tracks.slice(0, 1000).map(({ id }) =>
      ({ path: id.replace('/music', 'D:'), label: null }))

    const started = performance.now()
    expect(matchEntries(entries, tracks)).toEqual(tracks.slice(0, 1000))
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('reads what was escaped, and what only looks like it', () => {
    const live = makeTrack({ id: '/music/A/Live/100% Live.mp3' })
    expect(idsOf(matchEntries([
      { path: 'Moon%20Safari/02.mp3', label: null },
      { path: 'Live/100% Live.mp3', label: null },
      { path: 'Live/100%25%20Live.mp3', label: null },
    ], [ ...ALL, live ]))).toEqual([ THREE.id, live.id, live.id ])
  })
})
