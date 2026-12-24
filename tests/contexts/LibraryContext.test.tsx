import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useLibrary } from '../../src/app/contexts'
import type { Track } from '../../src/app/contexts'
import { flushStorage, readStoredJson } from '../../src/app/utils/storage'
import { fakeData } from '../helpers/fakeData'
import { idsOf, makeAlbum } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const tracks = makeAlbum(3)

/** The library with `tracks` already in it. */
async function renderLibrary (stored: readonly Track[] = tracks) {
  localStorage.setItem('desktop-audio-settings', JSON.stringify({ libraryPaths: [ '/music' ]}))

  const data = fakeData()
  const hook = renderHookWithProviders(useLibrary, { data })
  await act(async () => {
    data.emit({ type: 'hydrate-batch', tracks: stored })
    data.emit({ type: 'hydrate-done' })
  })
  return { data, ...hook }
}

describe('the library', () => {
  it('loads the configured folders and shows what they hold', async () => {
    const { data, result } = await renderLibrary()

    expect(data.scan).toHaveBeenCalledWith([ '/music' ])
    expect(idsOf(result.current.tracks)).toEqual(idsOf(tracks))
    expect(result.current.folders[0]?.path).toBe('/music')
  })

  it('narrows to a search, and back', async () => {
    const { result } = await renderLibrary()
    await act(async () =>
      result.current.setSearchQuery('track 2'))
    expect(idsOf(result.current.filteredTracks)).toEqual([ '/music/2.mp3' ])

    await act(async () =>
      result.current.setSearchQuery(''))
    expect(result.current.filteredTracks).toBe(result.current.tracks)
  })
})

describe('playlists', () => {
  it('hold ids, resolve them to tracks, and survive a missing file', async () => {
    const { data, result } = await renderLibrary()
    let id                 = ''
    act(() => {
      id = result.current.addPlaylist('Mix', { trackIds: [ '/music/3.mp3', '/music/1.mp3' ]})
      result.current.addTracksToPlaylist(id, [ '/gone.mp3', '/music/1.mp3' ])
    })

    expect(result.current.playlists).toMatchObject([{ id, name: 'Mix' }])
    // Stored order, not library order.
    expect(idsOf(result.current.playlists[0]?.tracks ?? [])).toEqual([ '/music/3.mp3', '/music/1.mp3' ])
    expect(result.current.playlists[0]?.trackIds).toContain('/gone.mp3')

    await act(async () => {
      data.emit({ type: 'patch', tracks: [{ ...tracks[2] as Track, title: 'Edited' }], removed: []})
      data.emit({ type: 'scan-done', totalCount: 3 })
    })
    expect(result.current.playlists[0]?.tracks[0]?.title).toBe('Edited')
  })

  it('are written down as ids and nothing else', async () => {
    const { result } = await renderLibrary()
    act(() => {
      const folderId = result.current.addPlaylistFolder('Sets')
      result.current.addPlaylist('Mix', { folderId, trackIds: [ '/music/1.mp3' ]})
    })
    flushStorage()

    expect(readStoredJson('desktop-audio-playlists')).toEqual({
      playlists: [{ id: expect.any(String), name: 'Mix', icon: 'music', folderId: expect.any(String), trackIds: [ '/music/1.mp3' ]}],
      folders:   [{ id: expect.any(String), name: 'Sets', icon: 'folder', parentId: null, expanded: true }],
    })
  })
})

describe('trouble', () => {
  it('has to be used inside its provider', async () => {
    const { renderHook } = await import('@testing-library/react')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() =>
      renderHook(useLibrary)).toThrow('useLibrary must be used within LibraryProvider')
  })
})
