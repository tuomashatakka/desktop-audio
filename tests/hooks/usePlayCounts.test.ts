import { act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useAudio, useLibrary } from '../../src/app/contexts'
import { usePlayCounts } from '../../src/app/hooks/usePlayCounts'
import type { Track } from '../../src/app/services/types'
import { audioElements } from '../helpers/fakeAudio'
import { fakeData } from '../helpers/fakeData'
import { makeTrack } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const known = makeTrack({ id: '/music/known.mp3', playCount: 4 })
const loose = makeTrack({ id: '/elsewhere/loose.mp3' })

async function listenTo (track: Track) {
  localStorage.setItem('desktop-audio-settings', JSON.stringify({ libraryPaths: [ '/music' ]}))

  const data       = fakeData()
  const { result } = renderHookWithProviders(() => {
    usePlayCounts()
    return { audio: useAudio(), library: useLibrary() }
  }, { data })

  await act(async () => {
    data.emit({ type: 'hydrate-batch', tracks: [ known ]})
    data.emit({ type: 'hydrate-done' })
  })
  await act(async () =>
    result.current.audio.play(track))
  await act(async () => {
    const deck = audioElements.find(({ src }) =>
      src.endsWith(track.id))
    deck?.become(100)
    deck?.reach(60)
  })
  return { data, result }
}

describe('usePlayCounts', () => {
  it('notes what was listened to, in the library and on screen', async () => {
    const before           = Date.now()
    const { data, result } = await listenTo(known)

    expect(data.updateTracks).toHaveBeenCalledExactlyOnceWith([ known.id ], { playCount: 5, playedAt: expect.any(Number) as number }, false)
    expect(result.current.library.trackById.get(known.id)).toMatchObject({ playCount: 5 })
    expect(result.current.library.trackById.get(known.id)?.playedAt).toBeGreaterThanOrEqual(before)
  })

  it('leaves alone what is not in the library', async () => {
    expect((await listenTo(loose)).data.updateTracks).not.toHaveBeenCalled()
  })
})
