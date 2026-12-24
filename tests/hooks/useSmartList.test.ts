import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useSmartList } from '../../src/app/hooks/useSmartList'
import type { OwnList } from '../../src/app/services/ownLists'
import { makeTrack } from '../helpers/fixtures'


/** Too many to be gone through as part of rendering them. */
const LIBRARY = Array.from({ length: 5000 }, (_, i) =>
  makeTrack({ id: `${i}`, addedAt: i, playCount: i % 100 === 0 ? 5000 - i : undefined }))

type InitialPropsType = { list: OwnList | null; tracks?: typeof LIBRARY }

const render = (initialProps: InitialPropsType) =>
  renderHook(({ list, tracks = LIBRARY }: typeof initialProps) =>
    useSmartList(list, tracks), { initialProps })

describe('useSmartList', () => {
  it('has a small library\'s ready in the render that asks', () => {
    expect(render({ list: 'added', tracks: LIBRARY.slice(0, 10) }).result.current?.[0]?.id).toBe('9')
  })

  it('has nothing to say about any other list', () => {
    expect(render({ list: 'queue' }).result.current).toBeNull()
    expect(render({ list: null }).result.current).toBeNull()
  })

  it('never passes one list off as another while that is worked out', async () => {
    const { result, rerender } = render({ list: 'added' })
    expect(result.current).toBeNull()
    await waitFor(() =>
      expect(result.current?.[0]?.id).toBe('4999'))

    rerender({ list: 'most-played' })
    expect(result.current).toBeNull()
    await waitFor(() =>
      expect(result.current?.[0]?.id).toBe('0'))
  })

  it('keeps showing one while something in the library changes', async () => {
    const { result, rerender } = render({ list: 'most-played' })
    await waitFor(() =>
      expect(result.current).toHaveLength(50))

    rerender({ list:   'most-played',
      tracks: LIBRARY.map(track =>
        track.id === '100' ? { ...track, playCount: 9999 } : track) })
    expect(result.current).toHaveLength(50)
    await waitFor(() =>
      expect(result.current?.[0]?.id).toBe('100'))
  })
})
