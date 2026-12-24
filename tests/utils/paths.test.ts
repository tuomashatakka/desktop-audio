import { describe, expect, it } from 'vitest'
import {
  basename, foldersBetween, isWithin, isWithinAny, parentDir, removedRoots, rootOf,
} from '../../src/app/utils/paths'


describe('isWithin', () => {
  it('claims the folder itself and everything beneath it', () => {
    expect(isWithin('/music', '/music')).toBe(true)
    expect(isWithin('/music/a/b.mp3', '/music')).toBe(true)
    expect(isWithin('/music/a.mp3', '/music/')).toBe(true)
    expect(isWithin('C:\\Music\\a.mp3', 'C:\\Music')).toBe(true)
    expect(isWithin('/music/a.mp3', '/')).toBe(true)
  })

  it('does not claim a sibling that merely shares the prefix', () => {
    expect(isWithin('/music-old/a.mp3', '/music')).toBe(false)
    expect(isWithin('/music/live sets/a.mp3', '/music/live')).toBe(false)
  })

  it('is vacuously false across no folders', () => {
    expect(isWithinAny('/music/a.mp3', [])).toBe(false)
    expect(isWithinAny('/b/x.mp3', [ '/a', '/b' ])).toBe(true)
  })
})

describe('taking paths apart', () => {
  it.each([
    [ '/music/rock/a.mp3', 'a.mp3', '/music/rock' ],
    [ 'C:\\Music\\a.mp3', 'a.mp3', 'C:\\Music' ],
    [ '/a.mp3', 'a.mp3', '/' ],
  ])('%s', (path, name, parent) => {
    expect(basename(path)).toBe(name)
    expect(parentDir(path)).toBe(parent)
  })

  it('lists every folder on the way down', () => {
    expect(foldersBetween('/music', '/music/rock/live')).toEqual([ '/music', '/music/rock', '/music/rock/live' ])
    expect(foldersBetween('/music', '/music')).toEqual([ '/music' ])
    expect(foldersBetween('/music', '/elsewhere')).toEqual([])
    expect(foldersBetween('/', '/a/b')).toEqual([ '/', '/a', '/a/b' ])
  })

  it('files a path under the most specific root', () => {
    expect(rootOf('/music/live/a.mp3', [ '/music', '/music/live' ])).toBe('/music/live')
    expect(rootOf('/x', [ '/music' ])).toBeNull()
  })
})

describe('removedRoots', () => {
  it('reports nothing when nothing was known yet', () => {
    // "The list changed from the defaults" must never read as "the user
    // deleted every folder".
    expect(removedRoots(null, [])).toEqual([])
  })

  it('reports the roots that went away, and only those', () => {
    expect(removedRoots([ '/a', '/b' ], [ '/a', '/c' ])).toEqual([ '/b' ])
  })
})
