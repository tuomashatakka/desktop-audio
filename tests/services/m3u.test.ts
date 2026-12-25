import { describe, expect, it } from 'vitest'
import { decodePlaylist, matchEntries, parseM3u, toM3u } from '../../src/app/services/m3u'
import { idsOf, makeTrack } from '../helpers/fixtures'


const ONE   = makeTrack({ id: '/music/Björk/Post/01.mp3', artist: 'Björk', title: 'Army of Me', duration: 233.6 })
const TWO   = makeTrack({ id: '/music/Air/Moon Safari/01.mp3', artist: 'Air', title: 'La femme d’argent' })
const THREE = makeTrack({ id: '/music/Air/Moon Safari/02.mp3', artist: 'Air', title: 'Sexy\nBoy' })
const ALL   = [ ONE, TWO, THREE ]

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

describe('matchEntries', () => {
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

  it('reads what was escaped, and what only looks like it', () => {
    const live = makeTrack({ id: '/music/A/Live/100% Live.mp3' })
    expect(idsOf(matchEntries([
      { path: 'Moon%20Safari/02.mp3', label: null },
      { path: 'Live/100% Live.mp3', label: null },
      { path: 'Live/100%25%20Live.mp3', label: null },
    ], [ ...ALL, live ]))).toEqual([ THREE.id, live.id, live.id ])
  })
})
