import { describe, expect, it } from 'vitest'
import {
  addFolder, addPlaylist, addTracks, moveFolder, moveTracks,
  normalizePlaylists, patchPlaylist, removeFolder, removePlaylist, removeTracks, undoRemoval,
} from '../../src/app/services/playlists'
import type { PlaylistChange, PlaylistStore } from '../../src/app/services/playlists'


const EMPTY: PlaylistStore = { playlists: [], folders: []}

const mix = addPlaylist('p', 'Mix', { trackIds: [ 'a', 'b', 'c', 'd' ]})

const apply = (...changes: readonly PlaylistChange[]) =>
  changes.reduce((store, change) =>
    change(store), EMPTY)

const members = (store: PlaylistStore, id = 'p') =>
  store.playlists.find(playlist =>
    playlist.id === id)?.trackIds

describe('playlist membership', () => {
  it('adds each track once, in the order it arrives', () => {
    expect(members(apply(mix, addTracks('p', [ 'c', 'e', 'e' ])))).toEqual([ 'a', 'b', 'c', 'd', 'e' ])
  })

  it('removes tracks', () => {
    expect(members(apply(mix, removeTracks('p', [ 'b', 'x' ])))).toEqual([ 'a', 'c', 'd' ])
  })

  it('moves a run of tracks together, keeping their own order', () => {
    expect(members(apply(mix, moveTracks('p', [ 'd', 'b' ], 'a')))).toEqual([ 'b', 'd', 'a', 'c' ])
    expect(members(apply(mix, moveTracks('p', [ 'a' ], null)))).toEqual([ 'b', 'c', 'd', 'a' ])
    expect(members(apply(mix, moveTracks('p', [ 'a', 'b' ], 'b')))).toEqual([ 'a', 'b', 'c', 'd' ])
  })

  it('ignores a playlist that is not there', () => {
    expect(apply(mix, addTracks('nope', [ 'x' ]))).toEqual(apply(mix))
  })
})

describe('filing', () => {
  const filed = [
    addFolder('outer', 'Outer', null),
    addFolder('inner', 'Inner', 'outer'),
    addPlaylist('p', 'Mix', { folderId: 'inner' }),
    addPlaylist('q', 'Other'),
  ]

  it('removes a folder with everything under it, and keeps the playlists', () => {
    const store = apply(...filed, removeFolder('outer'))

    expect(store.folders).toEqual([])
    expect(store.playlists.map(({ id, folderId }) =>
      [ id, folderId ])).toEqual([[ 'p', null ], [ 'q', null ]])
  })

  it('refuses to file a folder inside itself', () => {
    const store = apply(...filed)

    expect(moveFolder('outer', 'inner')(store)).toBe(store)
    expect(moveFolder('outer', 'outer')(store)).toBe(store)
    expect(moveFolder('inner', null)(store).folders[1]?.parentId).toBeNull()
  })

  it('undoes a removal without undoing what came after it', () => {
    const before  = apply(...filed)
    const after   = removeFolder('outer')(before)
    const renamed = patchPlaylist('p', playlist =>
      ({ ...playlist, name: 'Renamed' }))(after)
    const undone  = undoRemoval(before, after)(renamed)

    expect(undone.folders).toEqual(before.folders)
    expect(undone.playlists[0]).toMatchObject({ name: 'Renamed', folderId: 'inner' })

    const deleted = removePlaylist('p')(before)
    expect(undoRemoval(before, deleted)(deleted).playlists).toHaveLength(2)
  })

  it('removes and renames playlists', () => {
    expect(apply(...filed, removePlaylist('p')).playlists).toHaveLength(1)
    expect(apply(...filed, patchPlaylist('q', playlist =>
      ({ ...playlist, name: 'New' }))).playlists[1]?.name).toBe('New')
  })
})

describe('normalizePlaylists', () => {
  it('fills in what an older build never stored', () => {
    const store = normalizePlaylists({ playlists: [{ id: 'p', name: 'Old', trackIds: [ 'a' ]}]})

    expect(store.playlists[0]).toMatchObject({ icon: 'music', folderId: null, trackIds: [ 'a' ]})
    expect(store.folders).toEqual([])
  })

  it.each([ null, 'nonsense', { playlists: 'nonsense' }, []])('makes something usable of %j', stored => {
    expect(normalizePlaylists(stored)).toEqual(EMPTY)
  })
})
