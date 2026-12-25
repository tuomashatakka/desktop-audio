import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UIProvider, useUI } from '../../src/app/contexts'
import { flushStorage } from '../../src/app/utils/storage'


const renderUI = () =>
  renderHook(useUI, { wrapper: UIProvider })

describe('UIContext', () => {
  it('starts on the whole library, with nothing over it', () => {
    expect(renderUI().result.current).toMatchObject({
      overlay:            null,
      selectedFolderPath: null,
      selectedGroup:      null,
      sidebarOpen:        false,
      sidebarWidth:       220,
      density:            'normal',
      grouping:           'none',
      sort:               null,
    })
  })

  it('has one overlay open at a time', () => {
    const { result } = renderUI()
    act(() =>
      result.current.openOverlay('player'))
    act(() =>
      result.current.editTracks([ 'a', 'b' ]))
    expect(result.current).toMatchObject({ overlay: 'tag-editor', editingTrackIds: [ 'a', 'b' ]})

    act(() =>
      result.current.closeOverlay())
    expect(result.current.overlay).toBeNull()
  })

  it('has what is over the library out of the way when one goes somewhere in it', () => {
    const { result } = renderUI()
    act(() =>
      result.current.openOverlay('player'))
    act(() =>
      result.current.selectPlaylist('a'))
    expect(result.current).toMatchObject({ overlay: null, selectedPlaylistId: 'a' })
  })

  describe('scoping the library', () => {
    const scope = { grouping: 'album', key: 'k', label: 'Kid A' } as const

    // An album card counted inside a folder must open the same set it
    // advertised, not that album across the whole library.
    it('a group narrows within the folder instead of replacing it', () => {
      const { result } = renderUI()
      act(() =>
        result.current.selectFolder('/music'))
      act(() =>
        result.current.selectGroup(scope))

      expect(result.current).toMatchObject({ selectedFolderPath: '/music', selectedGroup: scope })
    })

    // The bucket may not exist under the new folder, so it cannot survive.
    it('picking a different folder drops the drilled-into group', () => {
      const { result } = renderUI()
      act(() =>
        result.current.selectGroup(scope))
      act(() =>
        result.current.selectFolder('/music'))

      expect(result.current).toMatchObject({ selectedFolderPath: '/music', selectedGroup: null })
    })

    it('a playlist or the queue replaces everything', () => {
      const { result } = renderUI()
      act(() =>
        result.current.selectFolder('/music'))
      act(() =>
        result.current.selectPlaylist('p'))
      expect(result.current).toMatchObject({ selectedFolderPath: null, selectedPlaylistId: 'p' })

      act(() =>
        result.current.selectList('queue'))
      expect(result.current).toMatchObject({ selectedPlaylistId: null, selectedList: 'queue' })
    })
  })

  describe('what is remembered', () => {
    it('comes back after a restart', () => {
      const first = renderUI()
      act(() => {
        first.result.current.setDensity('grid-lg')
        first.result.current.setGrouping('album')
        first.result.current.setSort({ key: 'year', dir: 'desc' })
        first.result.current.setSidebarWidth(width =>
          width + 80)
        first.result.current.toggleSidebar()
      })
      first.unmount()
      flushStorage()

      expect(renderUI().result.current).toMatchObject({
        density:      'grid-lg',
        grouping:     'album',
        sort:         { key: 'year', dir: 'desc' },
        sidebarWidth: 300,
        sidebarOpen:  true,
      })
    })

    it('keeps the sidebar within bounds', () => {
      const { result } = renderUI()
      act(() =>
        result.current.setSidebarWidth(5000))
      expect(result.current.sidebarWidth).toBe(400)
    })

    it('is carried over from the keys an older build used', () => {
      localStorage.setItem('desktop-audio-density', 'compact')
      localStorage.setItem('desktop-audio-sidebar-width', '318')

      expect(renderUI().result.current).toMatchObject({ density: 'compact', sidebarWidth: 318 })
    })

    it('survives being nonsense', () => {
      localStorage.setItem('desktop-audio-view', JSON.stringify({ density: 'huge', sidebarWidth: 'wide', sort: {}}))

      expect(renderUI().result.current).toMatchObject({ density: 'normal', sidebarWidth: 220, sort: null })
    })
  })

  it('has to be used inside its provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() =>
      renderHook(useUI)).toThrow('useUI must be used within UIProvider')
  })

  it('keeps the order of the sections, and has a place for one that is new', () => {
    localStorage.setItem('desktop-audio-view', JSON.stringify({ sectionOrder: [ 'playlists', 'gone', 'playback' ]}))

    const { result } = renderUI()
    expect(result.current.sectionOrder).toEqual([ 'playlists', 'playback', 'collections', 'folders' ])

    act(() =>
      result.current.moveSection('folders', 'playlists'))
    act(() =>
      result.current.moveSection('playlists', null))
    expect(result.current.sectionOrder).toEqual([ 'folders', 'playback', 'collections', 'playlists' ])

    flushStorage()
    expect(renderUI().result.current.sectionOrder).toEqual(result.current.sectionOrder)
  })

  it('remembers that the layout options were put away', () => {
    const { result } = renderUI()
    act(() =>
      result.current.toggleLayout())
    flushStorage()
    expect(renderUI().result.current.layoutOpen).toBe(false)
  })
})
