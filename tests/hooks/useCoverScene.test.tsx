import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../../src/app/contexts'
import { useCoverScene } from '../../src/app/hooks/useCoverScene'
import { readCover } from '../../src/app/services/coverScene'
import type { CoverScene } from '../../src/app/services/coverScene'
import { makeTrack } from '../helpers/fixtures'
import { createWrapper } from '../helpers/renderWithProviders'


const WITH_COVER    = makeTrack({ id: 'a', artId: 'cover', coverColor: 'rgb(1 2 3)' })
const WITHOUT_COVER = makeTrack({ id: 'b', coverColor: 'rgb(4 5 6)' })

vi.mock('../../src/app/services/coverScene', () =>
  ({ readCover: vi.fn() }))

const render = (track: Track | null) =>
  renderHook(({ current }) =>
    useCoverScene(current), { wrapper: createWrapper(), initialProps: { current: track }})

beforeEach(() => {
  vi.stubGlobal('URL', Object.assign(URL, { revokeObjectURL: vi.fn() }))
})

describe('useCoverScene', () => {
  it('is empty with nothing playing', () => {
    expect(render(null).result.current).toEqual({ palette: null, backdrop: null })
  })

  it('tints a track without a cover in its own colour', () => {
    expect(render(WITHOUT_COVER).result.current).toMatchObject({ palette: { vibrant: 'rgb(4 5 6)' }, backdrop: null })
  })

  it('keeps the last scene up until the next cover has been read, then lets go of it', async () => {
    vi.useFakeTimers()

    let finish: (scene: CoverScene) => void = () => {}
    vi.mocked(readCover).mockImplementation(async () =>
      await new Promise(resolve => {
        finish = resolve
      }))

    const { result, rerender } = render(WITHOUT_COVER)
    rerender({ current: WITH_COVER })
    expect(result.current.palette?.vibrant).toBe('rgb(4 5 6)')

    await act(async () =>
      finish({ palette: null, backdrop: 'blob:backdrop' }))
    expect(result.current).toMatchObject({ palette: { vibrant: 'rgb(1 2 3)' }, backdrop: 'blob:backdrop' })

    rerender({ current: WITHOUT_COVER })
    await vi.advanceTimersByTimeAsync(15_000)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:backdrop')
    vi.useRealTimers()
  })

  it('keeps the one on screen for as long as skipping puts off the next', async () => {
    vi.useFakeTimers()
    vi.mocked(readCover).mockResolvedValueOnce({ palette: null, backdrop: 'blob:shown' })

    const { result, rerender } = render(WITH_COVER)
    await act(async () => {})

    let finish: (scene: CoverScene) => void = () => {}
    vi.mocked(readCover).mockImplementation(async () =>
      await new Promise(resolve => {
        finish = resolve
      }))
    rerender({ current: makeTrack({ id: 'c', artId: 'other' }) })

    const overtaken = finish
    rerender({ current: makeTrack({ id: 'd', artId: 'third' }) })
    await act(async () => {
      overtaken({ palette: null, backdrop: 'blob:overtaken' })
      await vi.advanceTimersByTimeAsync(30_000)
    })

    expect(result.current.backdrop).toBe('blob:shown')
    expect(vi.mocked(URL.revokeObjectURL).mock.calls).toEqual([[ 'blob:overtaken' ]])
    vi.useRealTimers()
  })

  it('falls back to the colour when the cover cannot be read', async () => {
    vi.mocked(readCover).mockRejectedValue(new Error('broken'))

    const { result } = render(WITH_COVER)
    await act(async () => {})
    expect(result.current).toMatchObject({ palette: { vibrant: 'rgb(1 2 3)' }, backdrop: null })
  })
})
