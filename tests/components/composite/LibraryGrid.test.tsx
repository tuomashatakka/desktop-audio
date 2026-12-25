import { fireEvent, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LibraryGrid } from '../../../src/app/components/composite/LibraryGrid'
import { idsOf, makeTrack } from '../../helpers/fixtures'
import { createWrapper } from '../../helpers/renderWithProviders'


const TRACKS = [
  makeTrack({ id: 'a', title: 'a', artist: 'Radiohead', album: 'Kid A', path: '/kid/a.mp3', trackNumber: 1 }),
  makeTrack({ id: 'b', title: 'b', artist: 'Radiohead', album: 'Kid A', path: '/kid/b.mp3', trackNumber: 2 }),
  makeTrack({ id: 'c', title: 'c', artist: 'Radiohead', album: 'Amnesiac', path: '/amnesiac/c.mp3' }),
]

type Props = Partial<ComponentProps<typeof LibraryGrid>>

function renderGrid (props: Props = {}) {
  const spies = { onOpen: vi.fn(), onPlay: vi.fn(), onContextMenu: vi.fn() }
  const view  = render(
    <LibraryGrid tracks={ TRACKS } grouping='album' density='grid-sm' { ...spies } { ...props } />,
    { wrapper: createWrapper() }
  )
  return { ...spies, ...view }
}

beforeEach(() => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800)
})

describe('LibraryGrid', () => {
  it('renders one card per bucket, with the heading still a heading', () => {
    renderGrid()

    expect(screen.getAllByRole('article')).toHaveLength(2)
    expect(screen.getByRole('heading', { name: 'Kid A' })).toBeInTheDocument()
    expect(screen.getByText('Radiohead · 2 tracks')).toBeInTheDocument()
  })

  it('opens a bucket, or plays the whole of it from the top', () => {
    const { onOpen, onPlay, container } = renderGrid()
    fireEvent.click(screen.getByRole('button', { name: 'Kid A' }))
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ grouping: 'album', label: 'Kid A' }))

    fireEvent.click(screen.getByRole('button', { name: 'Play Kid A' }))
    expect(idsOf(onPlay.mock.lastCall?.[0])).toEqual([ 'a', 'b' ])

    // A button inside a button is invalid and gets unnested by the parser.
    expect(container.querySelector('button button')).toBeNull()
  })

  it('shows one card per track when ungrouped, and opening one plays it', () => {
    const { onPlay } = renderGrid({ grouping: 'none', density: 'grid-lg' })
    expect(screen.getAllByRole('article')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: /^Play / })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'b' }))
    expect(onPlay).toHaveBeenCalledWith(TRACKS, 1)
  })

  it('mounts only the cards near the viewport of a large library', () => {
    renderGrid({ grouping: 'none',
      tracks:   Array.from({ length: 1000 }, (_, i) =>
        makeTrack({ id: `track-${i}`, title: `track-${i}` })) })

    const { length } = screen.getAllByRole('article')
    expect(length).toBeGreaterThan(0)
    expect(length).toBeLessThan(100)
  })

  it('moves between cards with the arrow keys, as they are laid out', () => {
    renderGrid({ grouping: 'none',
      tracks:   Array.from({ length: 12 }, (_, i) =>
        makeTrack({ id: `card ${i}`, title: `card ${i}` })) })

    const card  = (index: number) =>
      screen.getByRole('button', { name: `card ${index}` })
    const press = (key: string) =>
      fireEvent.keyDown(document.activeElement as Element, { key })

    // Five across at this width.
    card(0).focus()
    press('ArrowRight')
    expect(card(1)).toHaveFocus()
    press('ArrowDown')
    expect(card(6)).toHaveFocus()
    press('ArrowUp')
    press('ArrowUp')
    expect(card(1)).toHaveFocus()

    // With Alt it is a way back through the library, and none of the grid's.
    expect(fireEvent.keyDown(card(1), { key: 'ArrowLeft', altKey: true })).toBe(true)
    expect(card(1)).toHaveFocus()
  })

  it('hands a card\'s tracks to the menu: one, or the whole bucket', () => {
    const point   = { clientX: 40, clientY: 60 }
    const grouped = renderGrid()
    fireEvent.contextMenu(screen.getByRole('article', { name: 'Kid A' }), point)
    expect(grouped.onContextMenu).toHaveBeenCalledWith([ TRACKS[0], TRACKS[1] ], { x: 40, y: 60 })
    grouped.unmount()

    const ungrouped = renderGrid({ grouping: 'none' })
    fireEvent.contextMenu(screen.getByRole('article', { name: 'a' }), point)
    expect(ungrouped.onContextMenu).toHaveBeenCalledWith([ TRACKS[0] ], { x: 40, y: 60 })
  })
})
