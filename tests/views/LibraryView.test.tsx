import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useAudio, useLibrary, useUI } from '../../src/app/contexts'
import type { Track } from '../../src/app/contexts'
import { LibraryView } from '../../src/app/views/LibraryView'
import { fakeData, fakeHost } from '../helpers/fakeData'
import { idsOf, makeTrack } from '../helpers/fixtures'
import { renderWithProviders } from '../helpers/renderWithProviders'


const LIBRARY = [
  makeTrack({ id: '/music/rock/1.mp3', title: 'One', album: 'Loud', artist: 'X', trackNumber: 1 }),
  makeTrack({ id: '/music/rock/2.mp3', title: 'Two', album: 'Loud', artist: 'X', trackNumber: 2 }),
  makeTrack({ id: '/music/jazz/3.mp3', title: 'Three', album: 'Quiet', artist: 'Y' }),
]

let app: AppType

type AppType = { audio: ReturnType<typeof useAudio>; library: ReturnType<typeof useLibrary>; ui: ReturnType<typeof useUI> }

interface Options {
  readonly tracks?: readonly Track[]
  readonly paths?:  readonly string[]
}

function Probe () {
  app = { audio: useAudio(), library: useLibrary(), ui: useUI() }
  return null
}

async function renderLibrary ({ tracks = LIBRARY, paths = [ '/music' ]}: Options = {}) {
  localStorage.setItem('desktop-audio-settings', JSON.stringify({ libraryPaths: paths }))

  const data = fakeData()
  const host = fakeHost({ revealFile: () => {} })
  renderWithProviders(
    <>
      <Probe />
      <LibraryView />
    </>, { data, host })
  await act(async () => {
    data.emit({ type: 'hydrate-batch', tracks })
    data.emit({ type: 'hydrate-done' })
  })
  return data
}

const showing = () =>
  Array.from(document.querySelectorAll('.track-row .col-title'), element =>
    element.textContent)

const row = (title: string) =>
  screen.getByRole('row', { name: new RegExp(title) })

const choose = (...items: readonly string[]) => {
  for (const item of items)
    fireEvent.click(screen.getByRole('button', { name: item, hidden: true }))
}

describe('the toolbar', () => {
  it('puts the layout options away and has them back', async () => {
    await renderLibrary()

    const options = screen.getByRole('group', { name: 'Layout' })
    expect(options).toBeEnabled()

    fireEvent.click(screen.getByRole('button', { name: 'Hide layout options' }))
    expect(options).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Show layout options' }))
    expect(options).toBeEnabled()
  })

  it('sits above the collection it acts on, and offers both list and grid', async () => {
    await renderLibrary()
    expect(screen.getByRole('region', { name: 'Library' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Group tracks by' })).toBeInTheDocument()

    const layout = within(screen.getByRole('group', { name: 'Collection layout' }))
    for (const name of [ 'Compact rows', 'Normal rows', 'Relaxed rows', 'Small grid', 'Large grid' ])
      expect(layout.getByRole('radio', { name })).toBeInTheDocument()

    fireEvent.click(layout.getByRole('radio', { name: 'Small grid' }))
    expect(screen.getAllByRole('article')).toHaveLength(3)
  })

  it('counts what is showing, and says how far a scan has got', async () => {
    const data = await renderLibrary()
    expect(screen.getByText('3 tracks · 9 min')).toBeInTheDocument()

    await act(async () => {
      data.emit({ type: 'scan-start' })
      data.emit({ type: 'scan-progress', seen: 1200 })
    })
    expect(screen.getByText(/Scanning… 1,200/)).toBeInTheDocument()
  })
})

describe('nothing to show', () => {
  it('says where to start when there is no folder', async () => {
    await renderLibrary({ tracks: [], paths: []})
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }))
    expect(app.ui.overlay).toBe('settings')
  })

  it('says why, in the words of whatever is empty', async () => {
    await renderLibrary({ tracks: []})
    expect(screen.getByText('No music was found in your library folders')).toBeInTheDocument()

    act(() =>
      app.ui.selectList('queue'))
    expect(screen.getByText(/Nothing is queued/)).toBeInTheDocument()

    await act(async () =>
      app.library.setSearchQuery('zzz'))
    expect(screen.getByText('Nothing here matches that search')).toBeInTheDocument()
  })
})

describe('narrowing', () => {
  it('to a folder and a group inside it, both at once', async () => {
    await renderLibrary()
    act(() =>
      app.ui.selectFolder('/music/rock'))
    expect(showing()).toEqual([ 'One', 'Two' ])

    act(() =>
      app.ui.selectGroup({ grouping: 'artist', key: 'Y', label: 'Y' }))
    expect(showing()).toEqual([])
  })

  it('to an artist from the menu, which is one step to come back from', async () => {
    await renderLibrary()
    act(() =>
      app.ui.selectFolder('/music/rock'))
    fireEvent.contextMenu(row('One'))
    await act(async () =>
      choose('Go to artist'))
    expect(app.ui).toMatchObject({ selectedFolderPath: null, selectedGroup: { grouping: 'artist', label: 'X' }})

    act(() =>
      app.ui.goBack(() =>
        true))
    expect(app.ui).toMatchObject({ selectedFolderPath: '/music/rock', selectedGroup: null })
  })

  it('puts what a search found first, not the folders it was found in', async () => {
    await renderLibrary()

    const folders = () =>
      screen.queryByRole('rowgroup', { name: 'Folders' })
    expect(folders()).toBeInTheDocument()

    await act(async () =>
      app.library.setSearchQuery('one'))
    expect(folders()).toBeNull()
    expect(showing()).toEqual([ 'One' ])
  })

  it('opens a card as the list it stands for', async () => {
    await renderLibrary()
    act(() => {
      app.ui.setDensity('grid-sm')
      app.ui.setGrouping('album')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Loud' }))
    expect(showing()).toEqual([ 'One', 'Two' ])
  })
})

describe('the queue', () => {
  it('is walked, not restarted, when something in it is played', async () => {
    await renderLibrary()
    await act(async () =>
      fireEvent.doubleClick(row('One')))
    act(() =>
      app.ui.selectList('queue'))
    await act(async () =>
      fireEvent.doubleClick(row('Two')))

    expect(app.audio.currentTrack?.title).toBe('Two')
    expect(app.audio.queue).toHaveLength(3)
    expect(app.audio.queueIndex).toBe(idsOf(app.audio.queue).indexOf('/music/rock/2.mp3'))
  })

  it('clears down to what is playing', async () => {
    await renderLibrary()
    await act(async () =>
      app.audio.playQueue(LIBRARY))
    act(() =>
      app.ui.selectList('queue'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear queue' }))
    expect(showing()).toEqual([ 'One' ])
  })
})

describe('the track menu', () => {
  it('plays next, or adds to the end', async () => {
    await renderLibrary()
    await act(async () =>
      app.audio.playQueue(LIBRARY.slice(0, 2)))
    fireEvent.contextMenu(row('Three'))
    choose('Play next')
    expect(app.audio.queue.map(({ title }) =>
      title)).toEqual([ 'One', 'Three', 'Two' ])
  })

  it('files tracks in an existing playlist, or a new one that then opens', async () => {
    await renderLibrary()
    act(() => {
      app.library.addPlaylist('Mix')
    })
    fireEvent.contextMenu(row('One'))
    choose('Add to playlist', 'Mix')
    expect(app.library.playlists[0]?.trackIds).toEqual([ '/music/rock/1.mp3' ])

    fireEvent.contextMenu(row('Two'))
    choose('Add to playlist', 'New playlist…')

    const field = screen.getByPlaceholderText('Playlist name...')
    fireEvent.change(field, { target: { value: 'Fresh' }})
    fireEvent.submit(field.closest('form') as HTMLFormElement)

    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Fresh' })).toBeInTheDocument())
    expect(showing()).toEqual([ 'Two' ])
  })

  it('takes tracks out of the playlist being looked at', async () => {
    await renderLibrary()
    act(() =>
      app.ui.selectPlaylist(app.library.addPlaylist('Mix', { trackIds: idsOf(LIBRARY) })))
    fireEvent.contextMenu(row('Two'))
    choose('Remove from playlist')
    expect(showing()).toEqual([ 'One', 'Three' ])
  })

  it('rates tracks, and takes that back', async () => {
    const data = await renderLibrary()
    fireEvent.contextMenu(row('One'))
    choose('Rate')
    await act(async () =>
      choose('4 stars'))
    expect(data.updateTracks).toHaveBeenLastCalledWith([ '/music/rock/1.mp3' ], { rating: 4 }, false)
    act(() =>
      app.ui.selectList('top-rated'))
    expect(showing()).toEqual([ 'One' ])

    fireEvent.contextMenu(row('One'))
    choose('Rating: 4 stars')
    await act(async () =>
      choose('No rating'))
    expect(data.updateTracks).toHaveBeenLastCalledWith([ '/music/rock/1.mp3' ], { rating: undefined }, false)
    expect(showing()).toEqual([])
  })

  it('opens the tag editor on the whole selection', async () => {
    await renderLibrary()
    fireEvent.click(row('One'))
    fireEvent.click(row('Two'), { ctrlKey: true })
    fireEvent.contextMenu(row('Two'))
    fireEvent.click(screen.getByRole('button', { name: /edit tags/i, hidden: true }))

    expect(app.ui).toMatchObject({ overlay: 'tag-editor' })
    expect([ ...app.ui.editingTrackIds ].sort()).toEqual([ '/music/rock/1.mp3', '/music/rock/2.mp3' ])
  })
})
