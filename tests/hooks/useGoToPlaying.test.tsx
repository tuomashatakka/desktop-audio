import { act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useAudio, useLibrary, useUI } from '../../src/app/contexts'
import { useGoToPlaying } from '../../src/app/hooks/useGoToPlaying'
import { fakeData } from '../helpers/fakeData'
import { makeTrack } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const ROCK  = makeTrack({ id: '/music/rock/1.mp3', path: '/music/rock/1.mp3', artist: 'X' })
const JAZZ  = makeTrack({ id: '/music/jazz/2.mp3', path: '/music/jazz/2.mp3', artist: 'Y' })
const LOOSE = makeTrack({ id: '/elsewhere/3.mp3', path: '/elsewhere/3.mp3' })

async function setUp (playing: typeof ROCK | null) {
  const data       = fakeData()
  const { result } = renderHookWithProviders(() =>
    ({ go: useGoToPlaying(), ui: useUI(), library: useLibrary(), audio: useAudio() }), { data })
  act(() => {
    data.emit({ type: 'hydrate-batch', tracks: [ ROCK, JAZZ ]})
    data.emit({ type: 'hydrate-done' })
  })
  if (playing)
    await act(async () =>
      result.current.audio.playQueue([ playing ], 0))
  return result
}

const go = (result: Awaited<ReturnType<typeof setUp>>) =>
  act(() =>
    result.current.go())

describe('useGoToPlaying', () => {
  it('stays where one is, if that is where it is', async () => {
    const result = await setUp(ROCK)
    act(() =>
      result.current.ui.selectFolder('/music/rock'))
    go(result)
    expect(result.current.ui).toMatchObject({ selectedFolderPath: '/music/rock', sought: { track: ROCK }})
  })

  it('goes to the whole library if it is not, with nothing left that would hide it', async () => {
    const result = await setUp(ROCK)
    act(() => {
      result.current.ui.selectFolder('/music/jazz')
      result.current.ui.openOverlay('settings')
      result.current.library.setSearchQuery('something')
    })
    go(result)
    expect(result.current.ui).toMatchObject({ selectedFolderPath: null, overlay: null, sought: { track: ROCK }})
    expect(result.current.library.searchQuery).toBe('')
  })

  it('knows what is in a playlist and in a group', async () => {
    const result = await setUp(ROCK)
    act(() => {
      result.current.ui.selectPlaylist(result.current.library.addPlaylist('Mine', { trackIds: [ ROCK.id ]}))
    })
    go(result)
    expect(result.current.ui.selectedPlaylistId).not.toBeNull()

    act(() =>
      result.current.ui.goToGroup({ grouping: 'artist', key: 'Y', label: 'Y' }))
    expect(result.current.ui.sought).toBeNull()
    go(result)
    expect(result.current.ui.selectedGroup).toBeNull()
  })

  it('looks in the queue for one that was only opened', async () => {
    const result = await setUp(LOOSE)
    go(result)
    expect(result.current.ui).toMatchObject({ selectedList: 'queue', sought: { track: LOOSE }})
  })

  it('has nowhere to go with nothing playing', async () => {
    const result = await setUp(null)
    go(result)
    expect(result.current.ui.sought).toBeNull()
  })
})
