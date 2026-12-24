import { waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useLyrics } from '../../src/app/hooks/useLyrics'
import type { Track } from '../../src/app/services/types'
import { fakeData } from '../helpers/fakeData'
import { makeTrack } from '../helpers/fixtures'
import { renderHookWithProviders } from '../helpers/renderWithProviders'


const track = makeTrack({ id: '/a.mp3' })

function setUp () {
  const stored = new Map([[ '/a.mp3', 'one' ], [ '/b.mp3', 'two' ]])
  const data   = fakeData({ readTrack: vi.fn(async (id: string) =>
    makeTrack({ id, lyrics: stored.get(id) })) })
  type PropsType = { playing: Track }

  const view = renderHookWithProviders(({ playing }: PropsType) =>
    useLyrics(playing), { data, initialProps: { playing: track }})

  const text = () =>
    view.result.current?.lines[0]?.text
  return { ...view, data, stored, text }
}

describe('useLyrics', () => {
  it('stays with the reader when something else about the track changes', async () => {
    const { data, rerender, result, text } = setUp()
    await waitFor(() =>
      expect(text()).toBe('one'))

    const read = result.current

    rerender({ playing: { ...track, playCount: 1 }})
    expect(result.current).toBe(read)
    await waitFor(() =>
      expect(data.readTrack).toHaveBeenCalledTimes(2))
    expect(result.current).toBe(read)
  })

  it('keeps them when they cannot be read again', async () => {
    const { data, rerender, result, text } = setUp()
    await waitFor(() =>
      expect(text()).toBe('one'))

    vi.mocked(data.readTrack).mockRejectedValueOnce(new Error('busy'))
    rerender({ playing: { ...track, playCount: 1 }})
    await waitFor(() =>
      expect(data.readTrack).toHaveBeenCalledTimes(2))
    expect(result.current?.lines[0]?.text).toBe('one')
  })

  it('shows what they were changed to, and never those of another track', async () => {
    const { rerender, result, stored, text } = setUp()
    await waitFor(() =>
      expect(text()).toBe('one'))

    stored.set('/a.mp3', 'changed')
    rerender({ playing: { ...track }})
    await waitFor(() =>
      expect(text()).toBe('changed'))

    rerender({ playing: makeTrack({ id: '/b.mp3' }) })
    expect(result.current).toBeUndefined()
    await waitFor(() =>
      expect(text()).toBe('two'))
  })
})
