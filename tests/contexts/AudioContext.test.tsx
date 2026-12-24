import { act } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAudio, usePlaybackTime, useSettings } from '../../src/app/contexts'
import { noticeStore } from '../../src/app/services/notices'
import { audioContexts, audioElements } from '../helpers/fakeAudio'
import { fakeData } from '../helpers/fakeData'
import { fakeOutputs } from '../helpers/fakeOutputs'
import { makeAlbum } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const album = makeAlbum(3)

const renderAudio = (data = fakeData()) =>
  renderHookWithProviders(() =>
    ({ audio: useAudio(), settings: useSettings() }), { data })

/** The element that is actually sounding. */
const playing = () =>
  audioElements.find(({ paused }) =>
    !paused)

describe('useAudio', () => {
  it('plays through the data source and reflects the engine', async () => {
    const { result } = renderAudio()
    expect(result.current.audio).toMatchObject({ currentTrack: null, isPlaying: false, queueIndex: -1 })

    await act(async () =>
      result.current.audio.playQueue(album, 1))
    expect(result.current.audio).toMatchObject({ currentTrack: album[1], isPlaying: true, queueIndex: 1 })
    expect(playing()?.src).toBe('media:///music/2.mp3')

    await act(async () =>
      result.current.audio.toggle())
    expect(result.current.audio.isPlaying).toBe(false)
  })

  /* The slider in the player used to move a setting nothing was listening to. */
  it('turns the volume down when the setting is', async () => {
    const { result } = renderAudio()
    await act(async () =>
      result.current.audio.playQueue(album))

    const levels = () =>
      audioContexts[0]?.gains.map(({ gain }) =>
        gain.setTargetAtTime.mock.lastCall?.[0])

    act(() =>
      result.current.settings.setVolume(0.5))
    expect(levels()).toContain(0.25)

    act(() =>
      result.current.settings.setMuted(true))
    expect(levels()).toContain(0)
  })

  it('tells the user what would not play', async () => {
    const data = fakeData({ openMedia: vi.fn(async () => {
      throw new Error('gone')
    }) })
    const { result } = renderAudio(data)
    await act(async () =>
      result.current.audio.playQueue(album.slice(0, 1)))

    expect(noticeStore.getSnapshot().at(-1)).toMatchObject({ tone: 'error', message: 'Could not play “Track 1” — gone' })
  })
})

describe('usePlaybackTime', () => {
  it('follows the position, unless it is not being shown', async () => {
    const { result } = renderHookWithProviders(() =>
      ({ audio: useAudio(), time: usePlaybackTime(), hidden: usePlaybackTime(false) }))
    await act(async () =>
      result.current.audio.playQueue(album))
    act(() => {
      playing()?.become(100)
      playing()?.reach(12.5)
    })

    expect(result.current).toMatchObject({ time: 12.5, hidden: 0 })
  })
})

describe('the device to play through', () => {
  const headphones = { id: 'id of Headphones', name: 'Headphones' }

  async function playThroughHeadphones () {
    localStorage.setItem('desktop-audio-settings', JSON.stringify({ output: headphones }))

    const devices    = fakeOutputs('Headphones', 'Speakers')
    const { result } = renderAudio()
    await act(async () =>
      result.current.audio.playQueue(album))
    return { devices, result }
  }

  it('is the one that was chosen', async () => {
    const { result } = await playThroughHeadphones()
    expect(audioContexts[0]?.sinkId).toBe(headphones.id)

    act(() =>
      result.current.settings.setOutput(null))
    expect(audioContexts[0]?.sinkId).toBe('')
  })

  it('leaves the room in peace when it is unplugged, and is used again once it is back', async () => {
    const { devices, result } = await playThroughHeadphones()

    await act(async () =>
      devices.have('Speakers'))
    expect(result.current.audio.isPlaying).toBe(false)
    expect(audioContexts[0]?.sinkId).toBe('')
    expect(noticeStore.getSnapshot().at(-1)?.message).toContain('“Headphones” is not connected any more')

    await act(async () =>
      devices.have('Speakers', 'Headphones'))
    expect(audioContexts[0]?.sinkId).toBe(headphones.id)
    expect(result.current.audio.isPlaying).toBe(false)
  })

  it('is not taken for gone when it was plugged in while nobody asked', async () => {
    const { devices, result } = await playThroughHeadphones()
    act(() =>
      result.current.settings.setOutput(null))
    await act(async () =>
      devices.have('Speakers', 'Headphones', 'Buds'))
    await act(async () =>
      result.current.settings.setOutput({ id: 'id of Buds', name: 'Buds' }))

    expect(result.current.audio.isPlaying).toBe(true)
    expect(audioContexts[0]?.sinkId).toBe('id of Buds')
  })

  it('is missed on Linux as well, where nobody says that it has gone', async () => {
    vi.useFakeTimers()
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('X11; Linux x86_64')

    const { devices, result } = await playThroughHeadphones()
    devices.names             = [ 'Speakers' ]
    await act(async () =>
      await vi.advanceTimersByTimeAsync(3000))
    expect(result.current.audio.isPlaying).toBe(false)

    vi.useRealTimers()
  })

  it('goes on when any other one is', async () => {
    const { devices, result } = await playThroughHeadphones()
    await act(async () =>
      devices.have('Headphones'))
    expect(result.current.audio.isPlaying).toBe(true)
  })
})
