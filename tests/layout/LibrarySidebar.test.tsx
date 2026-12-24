import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAudio, useLibrary, useUI } from '../../src/app/contexts'
import { LibrarySidebar } from '../../src/app/layout/LibrarySidebar'
import { noticeStore } from '../../src/app/services/notices'
import { DND_MIME } from '../../src/app/utils/dnd'
import type { DragPayload } from '../../src/app/utils/dnd'
import { fakeData } from '../helpers/fakeData'
import { idsOf, makeTrack } from '../helpers/fixtures'
import { renderWithProviders } from '../helpers/renderWithProviders'


const LIBRARY = [ '/music/rock/one.mp3', '/music/rock/two.mp3', '/music/jazz/three.mp3' ].map(path =>
  makeTrack({ id: path, path, title: path.split('/').at(-1) }))

let app: AppType

type AppType = { audio: ReturnType<typeof useAudio>; library: ReturnType<typeof useLibrary>; ui: ReturnType<typeof useUI> }

function Probe () {
  app = { audio: useAudio(), library: useLibrary(), ui: useUI() }
  return null
}

async function renderSidebar () {
  localStorage.setItem('desktop-audio-settings', JSON.stringify({ libraryPaths: [ '/music' ]}))

  const data = fakeData()
  renderWithProviders(
    <>
      <Probe />
      <LibrarySidebar />
    </>, { data })
  await act(async () => {
    data.emit({ type: 'hydrate-batch', tracks: LIBRARY })
    data.emit({ type: 'hydrate-done' })
  })
}

const dropOn = (element: Element, payload: DragPayload) =>
  fireEvent.drop(element, { dataTransfer: {
    types:   [ DND_MIME ],
    getData: () =>
      JSON.stringify(payload),
  }})

const button = (name: RegExp) =>
  screen.getByRole('button', { name })

const zone = () =>
  screen.getByRole('region', { name: 'Playlists' })

describe('dropping on the sidebar', () => {
  it('turns a folder on empty space into a playlist of its tracks, and shows it', async () => {
    await renderSidebar()
    dropOn(zone(), { kind: 'folder', path: '/music/rock', label: 'rock' })

    expect(app.library.playlists).toMatchObject([{ name: 'rock' }])
    expect(idsOf(app.library.playlists[0]?.tracks ?? [])).toEqual([ '/music/rock/one.mp3', '/music/rock/two.mp3' ])
    expect(app.ui.selectedPlaylistId).toBe(app.library.playlists[0]?.id)
  })

  it('adds tracks to the playlist they land on, once each', async () => {
    await renderSidebar()
    act(() => {
      app.library.addPlaylist('Mix', { trackIds: [ '/music/rock/one.mp3' ]})
    })
    dropOn(button(/Mix/), { kind: 'tracks', trackIds: [ '/music/rock/one.mp3', '/music/jazz/three.mp3' ], label: '2 tracks' })

    expect(button(/Mix/)).toHaveTextContent('2')
  })

  it('files a playlist in a folder, and lifts it back out', async () => {
    await renderSidebar()

    let id = ''
    act(() => {
      app.library.addPlaylistFolder('Sets')
      id = app.library.addPlaylist('Mix')
    })

    const folderId = app.library.playlistFolders[0]?.id
    dropOn(button(/Sets/), { kind: 'playlist', id, label: 'Mix' })
    expect(app.library.playlists[0]?.folderId).toBe(folderId)

    dropOn(zone(), { kind: 'playlist', id, label: 'Mix' })
    expect(app.library.playlists[0]?.folderId).toBeNull()
  })
})

describe('the sections', () => {
  it('lead with what playback itself produces', async () => {
    await renderSidebar()
    await act(async () =>
      app.audio.playQueue(LIBRARY))

    expect(button(/Playback queue/)).toHaveTextContent('3')
    fireEvent.click(button(/Last played/))
    expect(app.ui.selectedList).toBe('history')
  })

  it('open the branch leading to a folder picked elsewhere', async () => {
    await renderSidebar()
    fireEvent.click(screen.getByRole('treeitem', { name: /music/ }))
    expect(screen.queryByText('jazz')).toBeNull()

    act(() =>
      app.ui.selectFolder('/music/jazz'))
    expect(screen.getByText('jazz')).toBeInTheDocument()
  })
})

describe('a playlist\'s own menu', () => {
  const choose = (item: string) => {
    fireEvent.contextMenu(button(/Mix/))
    fireEvent.click(screen.getByRole('button', { name: item, hidden: true }))
  }

  async function withPlaylist () {
    await renderSidebar()
    act(() => {
      app.library.addPlaylist('Mix', { trackIds: idsOf(LIBRARY) })
    })
  }

  it('plays it, or adds it to the queue', async () => {
    await withPlaylist()
    choose('Play')
    await act(async () => {})
    expect(idsOf(app.audio.queue)).toEqual(idsOf(LIBRARY))
  })

  it('renames it', async () => {
    await withPlaylist()
    choose('Rename')

    const field = screen.getByPlaceholderText('Name…')
    fireEvent.change(field, { target: { value: 'Better mix' }})
    fireEvent.submit(field.closest('form') as HTMLFormElement)

    expect(app.library.playlists[0]?.name).toBe('Better mix')
  })

  it('deletes it, and stops showing it', async () => {
    await withPlaylist()
    fireEvent.click(button(/Mix/))
    choose('Delete')

    expect(app.library.playlists).toEqual([])
    expect(app.ui.selectedPlaylistId).toBeNull()

    act(() =>
      noticeStore.getSnapshot().at(-1)?.action?.onSelect())
    expect(app.library.playlists).toMatchObject([{ name: 'Mix' }])
  })
})

describe('playlist files', () => {
  const file = (name: string, text: string) =>
    Object.assign(new File([ text ], name), { arrayBuffer: async () =>
      new TextEncoder().encode(text).buffer })

  /** Clicks Import and answers the file dialog. */
  async function choose (...files: readonly File[]) {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {})
    fireEvent.click(button(/Import playlist/))

    const input = click.mock.contexts.at(-1) as HTMLInputElement
    Object.defineProperty(input, 'files', { value: files })
    await act(async () => {
      fireEvent.change(input)
      await new Promise(resolve => {
        setTimeout(resolve, 0)
      })
    })
  }

  it('become playlists of the tracks that are here, and say how many are not', async () => {
    await renderSidebar()
    await choose(file('Road trip.m3u8', 'D:\\Songs\\jazz\\three.mp3\nrock/one.mp3\nrock/one.mp3\ngone.mp3'))

    expect(app.library.playlists).toMatchObject([{ name: 'Road trip' }])
    expect(idsOf(app.library.playlists[0]?.tracks ?? [])).toEqual([ '/music/jazz/three.mp3', '/music/rock/one.mp3' ])
    expect(app.ui.selectedPlaylistId).toBe(app.library.playlists[0]?.id)
    expect(noticeStore.getSnapshot().at(-1)?.message).toBe('Imported “Road trip” with 2 tracks; 1 not in your library')
  })

  it('with nothing to play in them are said to be so', async () => {
    await renderSidebar()
    await choose(file('Elsewhere.m3u', 'gone.mp3'))
    expect(app.library.playlists).toEqual([])
    expect(noticeStore.getSnapshot().at(-1)).toMatchObject({ tone: 'error', message: 'Nothing in “Elsewhere” is in your library' })
  })
})
