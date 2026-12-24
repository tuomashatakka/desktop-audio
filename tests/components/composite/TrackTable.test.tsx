import { act, createEvent, fireEvent, screen, waitFor } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { TrackTable } from '../../../src/app/components/composite/TrackTable'
import type { Grouping, Track } from '../../../src/app/contexts'
import { DND_MIME } from '../../../src/app/utils/dnd'
import { idsOf, makeAlbum, makeTrack } from '../../helpers/fixtures'
import { renderWithProviders } from '../../helpers/renderWithProviders'


// Interleaved artists: by title the order is Alpha, Bravo, Charlie, but grouped
// by artist it renders Alpha, Charlie (Xylo) and then Bravo (Yarrow).
const ALPHA   = makeTrack({ id: 'a', title: 'Alpha', artist: 'Xylo', album: 'X', duration: 185, rating: 4, path: '/x/a.mp3' })
const BRAVO   = makeTrack({ id: 'b', title: 'Bravo', artist: 'Yarrow', album: 'Y', path: '/y/b.mp3' })
const CHARLIE = makeTrack({ id: 'c', title: 'Charlie', artist: 'Xylo', album: 'X', path: '/x/c.mp3' })
const TRACKS  = [ ALPHA, BRAVO, CHARLIE ]

type Props = Partial<ComponentProps<typeof TrackTable>>

function renderTable (props: Props = {}) {
  const onPlay = vi.fn()
  const view   = renderWithProviders(
    <TrackTable
      tracks={ TRACKS }
      grouping='none'
      density='normal'
      isLoading={ false }
      currentTrack={ null }
      isPlaying={ false }
      { ...props }
      onPlay={ onPlay } />
  )
  return { onPlay, ...view }
}

const row = (name: string) =>
  screen.getByRole('row', { name: new RegExp(name, 'i') })

/** The tracks on screen, top to bottom. */
const showing = () =>
  Array.from(document.querySelectorAll('.track-row'), element =>
    element.querySelector('.col-title')?.textContent)

const selected = () =>
  Array.from(document.querySelectorAll('.track-row[aria-selected="true"]'), element =>
    element.getAttribute('data-track-id')).sort()

const press = (name: string, key: string, modifiers = {}) =>
  fireEvent.keyDown(row(name), { key, ...modifiers })

beforeEach(() => {
  // Focus moves a frame later, once the row it moves to exists.
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const frame = setTimeout(callback, 0, 0)
    onTestFinished(() =>
      clearTimeout(frame))
    return frame
  })
})

describe('a very long list', () => {
  it('can be reached with Tab wherever it has been scrolled to', () => {
    const many = Array.from({ length: 1000 }, (_, i) =>
      makeTrack({ id: `${i}`, title: `Song ${String(i).padStart(4, '0')}` }))
    renderTable({ tracks: many })

    const tabStops = () =>
      Array.from(document.querySelectorAll('.track-row[tabindex="0"]'), element =>
        Number(element.getAttribute('data-track-id')))
    expect(tabStops()).toEqual([ 0 ])

    const scroller = document.querySelector('.track-scroll')!
    act(() => {
      scroller.scrollTop = 20_000
      scroller.dispatchEvent(new Event('scroll'))
    })
    expect(tabStops()).toHaveLength(1)
    expect(tabStops()[0]).toBeGreaterThan(300)
  })
})

describe('the list', () => {
  it('is a grid, sorted by title until told otherwise', () => {
    renderTable()

    expect(showing()).toEqual([ 'Alpha', 'Bravo', 'Charlie' ])
    expect(screen.getByRole('grid', { name: 'Tracks' })).toHaveAttribute('aria-rowcount', '4')
    expect(screen.getByText('3:05')).toHaveAttribute('datetime', 'PT3M5S')
  })

  it('sorts by a column, the other way, and then not at all', async () => {
    renderTable()

    const header = screen.getByRole('columnheader', { name: /artist/i })
    const click  = async () =>
      await act(async () =>
        fireEvent.click(header.querySelector('button') ?? header))

    await click()
    await waitFor(() =>
      expect(showing()).toEqual([ 'Alpha', 'Charlie', 'Bravo' ]))
    expect(header).toHaveAttribute('aria-sort', 'ascending')

    await click()
    await waitFor(() =>
      expect(showing()).toEqual([ 'Bravo', 'Alpha', 'Charlie' ]))

    await click()
    expect(header).not.toHaveAttribute('aria-sort', 'descending')
  })

  it('shows a list whose order is the point exactly as it came', () => {
    renderTable({ tracks: [ CHARLIE, ALPHA, BRAVO ], naturalOrder: 'queue', grouping: 'album' })
    expect(showing()).toEqual([ 'Charlie', 'Alpha', 'Bravo' ])
  })

  /* Six thousand rows used to be six thousand elements once they were grouped. */
  it.each([ 'none', 'album' ] as const)('mounts only what is near the viewport, grouped by %s', async grouping => {
    renderTable({ tracks: makeAlbum(5000), grouping })

    await waitFor(() =>
      expect(showing().length).toBeGreaterThan(5))
    expect(showing().length).toBeLessThan(60)
  })

  it('shows placeholders while an empty library is being read, and only then', () => {
    const { rerender } = renderTable({ tracks: [], isLoading: true })
    expect(document.querySelectorAll('.track-row[aria-hidden]').length).toBeGreaterThan(5)

    rerender(
      <TrackTable isLoading grouping='none' density='normal' tracks={ TRACKS } currentTrack={ null } isPlaying={ false } onPlay={ vi.fn() } />
    )
    expect(showing()).toEqual([ 'Alpha', 'Bravo', 'Charlie' ])
  })
})

// Picking and playing are two gestures: when a single click played, picking
// three tracks to drag somewhere was impossible without playing all three.
describe('selecting and playing', () => {
  it('selects on a click and plays the list as shown on a double click', () => {
    const { onPlay } = renderTable()
    fireEvent.click(row('Bravo'))
    expect(selected()).toEqual([ 'b' ])
    expect(onPlay).not.toHaveBeenCalled()

    fireEvent.doubleClick(row('Bravo'))
    expect(onPlay).toHaveBeenCalledExactlyOnceWith(TRACKS, 1)
  })

  it('adds one at a time with ctrl or cmd, and takes a run with shift', () => {
    renderTable()
    fireEvent.click(row('Alpha'))
    fireEvent.click(row('Charlie'), { ctrlKey: true })
    expect(selected()).toEqual([ 'a', 'c' ])

    fireEvent.click(row('Bravo'), { shiftKey: true })
    expect(selected()).toEqual([ 'b', 'c' ])
  })

  it('selects everything with ctrl+a and nothing with escape', () => {
    renderTable()
    press('Alpha', 'a', { ctrlKey: true })
    expect(selected()).toEqual([ 'a', 'b', 'c' ])

    press('Alpha', 'Escape')
    expect(selected()).toEqual([])
  })

  it('plays from the keyboard', () => {
    const { onPlay } = renderTable()
    press('Charlie', 'Enter')
    expect(onPlay).toHaveBeenCalledWith(TRACKS, 2)
  })

  it('hands the whole selection to the menu, or moves the selection to the row', () => {
    const onContextMenu = vi.fn()
    renderTable({ onContextMenu })
    fireEvent.click(row('Alpha'))
    fireEvent.click(row('Charlie'), { ctrlKey: true })

    fireEvent.contextMenu(row('Charlie'), { clientX: 5, clientY: 7 })
    expect(onContextMenu).toHaveBeenLastCalledWith([ ALPHA, CHARLIE ], { x: 5, y: 7 })

    fireEvent.contextMenu(row('Bravo'))
    expect(idsOf(onContextMenu.mock.lastCall?.[0])).toEqual([ 'b' ])
    expect(selected()).toEqual([ 'b' ])
  })

  it('removes the selection with delete, where there is a list to leave', () => {
    const onRemove = vi.fn()
    renderTable({ onRemove })
    fireEvent.click(row('Alpha'))
    fireEvent.click(row('Bravo'), { ctrlKey: true })
    press('Bravo', 'Delete')

    expect(onRemove).toHaveBeenCalledExactlyOnceWith([ 'a', 'b' ])
  })
})

describe('moving with the keyboard', () => {
  it('has one row to tab to, and the arrows do the rest', async () => {
    renderTable({ currentTrack: BRAVO })
    expect(row('Bravo')).toHaveAttribute('tabindex', '0')
    expect(row('Alpha')).toHaveAttribute('tabindex', '-1')

    press('Bravo', 'ArrowDown')
    await waitFor(() =>
      expect(row('Charlie')).toHaveFocus())
    press('Charlie', 'Home')
    await waitFor(() =>
      expect(row('Alpha')).toHaveFocus())
  })

  it('follows what is on screen across a group boundary, not the sort order', async () => {
    renderTable({ grouping: 'artist' })
    expect(showing()).toEqual([ 'Alpha', 'Charlie', 'Bravo' ])

    press('Alpha', 'ArrowDown')
    await waitFor(() =>
      expect(row('Charlie')).toHaveFocus())
    press('Charlie', 'End')
    await waitFor(() =>
      expect(row('Bravo')).toHaveFocus())
  })

  it('extends the selection with shift', async () => {
    renderTable()
    fireEvent.click(row('Alpha'))
    press('Alpha', 'ArrowDown', { shiftKey: true })
    expect(selected()).toEqual([ 'a', 'b' ])
  })
})

describe('groups', () => {
  it('collapse one at a time, or all together with alt', () => {
    renderTable({ grouping: 'artist' })
    press('Alpha', 'ArrowLeft')
    expect(showing()).toEqual([ 'Bravo' ])

    fireEvent.click(screen.getByRole('button', { name: 'Expand Xylo' }))
    expect(showing()).toHaveLength(3)

    fireEvent.click(screen.getByRole('button', { name: 'Collapse Xylo' }), { altKey: true })
    expect(showing()).toEqual([])
  })

  it('play an album from its cover, and only that album', () => {
    const { onPlay, container } = renderTable({ grouping: 'album' })
    fireEvent.click(screen.getByRole('button', { name: 'Play X' }))

    expect(onPlay).toHaveBeenCalledExactlyOnceWith([ ALPHA, CHARLIE ], 0)
    expect(container.querySelector('button button')).toBeNull()
  })
})

describe('keeping one\'s place', () => {
  const ROW_HEIGHT = 40
  const LONG_LIST  = makeAlbum(100)

  /** Scrolled `rows` down a long list, and then handed different props. */
  function scrolledBy (rows: number) {
    const table = (props: Props) =>
      <TrackTable grouping='none' density='normal' tracks={ LONG_LIST } naturalOrder='queue' currentTrack={ null } isLoading={ false } isPlaying={ false } { ...props } onPlay={ vi.fn() } />
    const { container, rerender } = renderWithProviders(table({}))
    const scroller                = container.querySelector('.track-scroll') as HTMLElement

    scroller.scrollTop = rows * ROW_HEIGHT
    fireEvent.scroll(scroller)
    return { scroller,
      update: (props: Props) =>
        rerender(table(props)) }
  }

  it('stays with the same rows when others turn up above them', () => {
    const { scroller, update } = scrolledBy(50)
    update({ tracks: [ ALPHA, BRAVO, ...LONG_LIST ]})
    expect(scroller.scrollTop).toBe(52 * ROW_HEIGHT)
    expect(row('Track 51')).toBeInTheDocument()
  })

  it('stays at the top when that is where it is', () => {
    const { scroller, update } = scrolledBy(0)
    update({ tracks: [ ALPHA, BRAVO, ...LONG_LIST ]})
    expect(scroller.scrollTop).toBe(0)
  })

  it('reads a new search from the top', () => {
    const { scroller, update } = scrolledBy(50)
    update({ query: 'track' })
    expect(scroller.scrollTop).toBe(0)
  })
})

describe('reordering by drag', () => {
  // jsdom drops nothing on its own; this carries a payload the way a drag does.
  const transfer = (trackIds: readonly string[]) =>
    ({
      types:      [ DND_MIME ],
      dropEffect: 'none',
      getData:    () =>
        JSON.stringify({ kind: 'tracks', trackIds, label: '' }),
    })

  /** jsdom has no `DragEvent`, so the pointer's position is added by hand. */
  const drag = (type: 'dragOver' | 'drop', target: HTMLElement, clientY: number) => {
    const event = createEvent[type](target, { dataTransfer: transfer([ 'c' ]) })
    Object.defineProperty(event, 'clientY', { value: clientY })
    fireEvent(target, event)
  }

  it('moves tracks before the row they are dropped on', () => {
    const onReorder     = vi.fn()
    const { container } = renderTable({ onReorder, naturalOrder: 'playlist' })
    const body          = container.querySelector('.track-body') as HTMLElement

    // Forty pixels a row: this is the gap between the first and the second.
    drag('dragOver', body, 42)
    expect(container.querySelector('.drop-indicator')).toBeInTheDocument()

    drag('drop', body, 42)
    expect(onReorder).toHaveBeenCalledExactlyOnceWith([ 'c' ], 'b')
    expect(container.querySelector('.drop-indicator')).toBeNull()
  })

  it('is not offered where the order is not the user\'s', () => {
    const { container } = renderTable()
    fireEvent.dragOver(container.querySelector('.track-body') as HTMLElement, { dataTransfer: transfer([ 'c' ]) })
    expect(container.querySelector('.drop-indicator')).toBeNull()
  })
})

describe('folders above the tracks', () => {
  const folders = [
    { path: '/music/rock', name: 'Rock', trackCount: 12 },
    { path: '/music/jazz', name: 'Jazz', trackCount: 1 },
  ]

  it('say what they hold, and open on a double click', () => {
    const onNavigate = vi.fn()
    renderTable({ folders, onNavigate })

    const rock = screen.getByRole('button', { name: /Rock/ })
    expect(rock).toHaveTextContent('12 tracks')
    expect(screen.getByRole('button', { name: /Jazz/ })).toHaveTextContent('1 track')

    fireEvent.click(rock)
    expect(onNavigate).not.toHaveBeenCalled()
    fireEvent.doubleClick(rock)
    expect(onNavigate).toHaveBeenCalledWith('/music/rock')
  })
})

describe('the column menu', () => {
  it('opens at the pointer and shows a column at once', () => {
    const { container } = renderTable()
    fireEvent.contextMenu(screen.getByRole('columnheader', { name: /title/i }), { clientX: 137, clientY: 59 })

    expect(document.querySelector('.popover-panel.at-point')).toHaveStyle({ left: '137px', top: '59px' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Rating', hidden: true }))
    expect(container.querySelector('.track-row .col-rating')).toHaveTextContent('★★★★')
  })
})

/* What has to hold for the list to stay smooth: one click, one or two rows. */
it('re-renders only the rows a click is about', () => {
  const reads  = vi.fn()
  const tracks = [ 'uno', 'dos', 'tres' ].map(id =>
    Object.defineProperty({ ...makeTrack({ id, title: id }) }, 'title', {
      enumerable: true,
      get:        () => {
        reads(id)
        return id
      },
    }) as Track)
  renderTable({ tracks })
  fireEvent.click(row('uno'))
  reads.mockClear()
  fireEvent.click(row('dos'))

  expect(new Set(reads.mock.calls.flat())).toEqual(new Set([ 'uno', 'dos' ]))
})
