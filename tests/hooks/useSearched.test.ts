import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useSearched } from '../../src/app/hooks/useSearched'
import type { Track } from '../../src/app/services/types'
import { makeTrack } from '../helpers/fixtures'


/** Too long to be searched as part of rendering it. */
const COUNT = 5000

const WORDS = [ 'echo', 'thorn', 'theory' ]

interface Looking { readonly name: keyof typeof LISTS; readonly query: string }

const list = (name: string): readonly Track[] =>
  Array.from({ length: COUNT }, (_, i) =>
    makeTrack({ id: `${name}-${i}`, title: `${WORDS[i % WORDS.length]!} ${i}` }))

const LISTS = { one: list('one'), two: list('two') }

/** Keeps note of everything that was ever shown. */
function setUp (initialProps: Looking) {
  const shown: { readonly query: string; readonly name: string; readonly tracks: readonly Track[] }[] = []

  const view = renderHook(({ name, query }: Looking) => {
    const tracks = useSearched(name, LISTS[name], query)
    shown.push({ name, query, tracks })
    return tracks
  }, { initialProps })

  const titles = () =>
    new Set(view.result.current.map(({ title }) =>
      title.split(' ')[0]))
  const settle = async (...words: readonly string[]) =>
    await waitFor(() =>
      expect(titles()).toEqual(new Set(words)))

  return { ...view, shown, settle }
}

describe('useSearched', () => {
  it('is the very same list while nothing is looked for', () => {
    expect(setUp({ name: 'one', query: ' ' }).result.current).toBe(LISTS.one)
  })

  it('keeps what matched so far while more is typed', async () => {
    const { rerender, shown, settle } = setUp({ name: 'one', query: 'th' })
    await settle('thorn', 'theory')

    shown.length = 0
    rerender({ name: 'one', query: 'tho' })
    await settle('thorn')
    expect(shown.every(({ tracks }) =>
      tracks.length < COUNT)).toBe(true)
  })

  it('never shows what another search found, nor that it found nothing', async () => {
    const { rerender, shown, settle } = setUp({ name: 'one', query: 'nothing like it' })
    await settle()

    rerender({ name: 'one', query: '' })
    shown.length = 0
    rerender({ name: 'one', query: 'thorn' })
    await settle('thorn')
    expect(shown.filter(({ tracks }) =>
      tracks.length === 0)).toEqual([])
  })

  it('never shows what was found in another list', async () => {
    const { rerender, shown, settle } = setUp({ name: 'one', query: 'echo' })
    await settle('echo')

    rerender({ name: 'two', query: 'echo' })
    await settle('echo')
    expect(shown.filter(({ name, tracks }) =>
      !tracks[0]?.id.startsWith(name))).toEqual([])
  })
})
