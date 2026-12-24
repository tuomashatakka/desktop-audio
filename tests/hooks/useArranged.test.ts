import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useArranged } from '../../src/app/hooks/useArranged'
import type { Arrangement } from '../../src/app/hooks/useArranged'
import type { Grouping, SortOrder, Track } from '../../src/app/contexts'
import { makeTrack } from '../helpers/fixtures'


const TITLE: SortOrder = { key: 'title', dir: 'asc' }

interface Wanted { readonly tracks: readonly Track[]; readonly order: SortOrder | null; readonly grouping: Grouping }

/** Backwards, two to an album. */
const library = (count: number): readonly Track[] =>
  Array.from({ length: count }, (_, i) =>
    makeTrack({ id: `${count - i}`, title: `${count - i}`, album: `Album ${(count - i) % (count / 2)}`, albumArtist: 'X' }))

const SMALL_LIST = library(10)
const BIG_LIST   = library(5000)

const render = (initialProps: Wanted) =>
  renderHook(({ tracks, order, grouping }: Wanted) =>
    useArranged(tracks, order, grouping), { initialProps })

const firstTitles = (arrangement: Arrangement | null) =>
  arrangement?.groups[0]?.tracks.slice(0, 3).map(({ title }) =>
    title)

describe('useArranged', () => {
  it('has a small list ready in the render that asks', () => {
    const { result } = render({ tracks: SMALL_LIST, order: TITLE, grouping: 'none' })
    expect(firstTitles(result.current)).toEqual([ '1', '2', '3' ])
  })

  it('has a big one ready a little later, and shows the last one until the next is', async () => {
    const { result, rerender } = render({ tracks: BIG_LIST, order: TITLE, grouping: 'none' })
    expect(result.current).toBeNull()
    await waitFor(() =>
      expect(firstTitles(result.current)).toEqual([ '1', '2', '3' ]))

    rerender({ tracks: BIG_LIST, order: null, grouping: 'album' })
    // Still what it says it is: one list, not half of a grouped one.
    expect(result.current).toMatchObject({ grouping: 'none' })
    expect(result.current?.groups).toHaveLength(1)

    await waitFor(() =>
      expect(result.current?.grouping).toBe('album'))
    expect(result.current?.groups).toHaveLength(2500)
  })

  it('ends up with the last thing asked for', async () => {
    const { result, rerender } = render({ tracks: BIG_LIST, order: TITLE, grouping: 'none' })
    rerender({ tracks: BIG_LIST, order: { key: 'title', dir: 'desc' }, grouping: 'none' })
    rerender({ tracks: BIG_LIST.slice(0, 3000), order: { key: 'title', dir: 'desc' }, grouping: 'none' })
    await waitFor(() =>
      expect(result.current?.groups[0]?.tracks).toHaveLength(3000))
    expect(firstTitles(result.current)).toEqual([ '5000', '4999', '4998' ])
  })

  it('has a big one at once the next time it is looked at, but not once it is another', async () => {
    const wanted = { tracks: library(5000), order: TITLE, grouping: 'album' } as const
    const first  = render(wanted)
    await waitFor(() =>
      expect(first.result.current).not.toBeNull())
    first.unmount()

    expect(render(wanted).result.current).toBe(first.result.current)
    expect(render({ ...wanted, order: null }).result.current).toBeNull()
    expect(render({ ...wanted, tracks: [ ...wanted.tracks ]}).result.current).toBeNull()
  })
})
