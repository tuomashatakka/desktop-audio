/**
 * Three cases sit right next to each other and only one of them should open the
 * overlay: pressing play on something new (yes), resuming what was paused (no),
 * and the queue advancing while you are already listening (no).
 */
import { act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useAudio, useSettings, useUI } from '../../src/app/contexts'
import { useAutoNowPlaying } from '../../src/app/hooks/useAutoNowPlaying'
import { makeAlbum } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const album = makeAlbum(3)

async function listening () {
  const { result } = renderHookWithProviders(() => {
    useAutoNowPlaying()
    return { audio: useAudio(), ui: useUI(), settings: useSettings() }
  })
  const step = async (change: (app: typeof result.current) => void) =>
    await act(async () =>
      change(result.current))

  await step(({ audio }) =>
    audio.playQueue(album))
  return { result, step }
}

describe('useAutoNowPlaying', () => {
  it('opens when something new starts, and again for something else after a pause', async () => {
    const { result, step } = await listening()
    expect(result.current.ui.overlay).toBe('player')

    await step(({ ui, audio }) => {
      ui.closeOverlay()
      audio.pause()
    })
    await step(({ audio }) =>
      audio.jumpTo('/music/3.mp3'))
    expect(result.current.ui.overlay).toBe('player')
  })

  it('stays out of the way when what was paused resumes', async () => {
    const { result, step } = await listening()
    await step(({ ui, audio }) => {
      ui.closeOverlay()
      audio.pause()
    })
    await step(({ audio }) =>
      audio.resume())
    expect(result.current.ui.overlay).toBeNull()
  })

  it('stays out of the way when the queue moves on', async () => {
    const { result, step } = await listening()
    await step(({ ui }) =>
      ui.closeOverlay())
    await step(({ audio }) =>
      audio.next())

    expect(result.current.audio.currentTrack?.id).toBe('/music/2.mp3')
    expect(result.current.ui.overlay).toBeNull()
  })

  it('stays out of the way of anyone who said so', async () => {
    const { result, step } = await listening()
    await step(({ settings, ui, audio }) => {
      settings.setOpenPlayerOnPlay(false)
      ui.closeOverlay()
      audio.pause()
    })
    await step(({ audio }) =>
      audio.jumpTo('/music/3.mp3'))
    expect(result.current.ui.overlay).toBeNull()
  })
})
