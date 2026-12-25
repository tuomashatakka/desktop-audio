import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useAudio, useLibrary, useUI } from '../../src/app/contexts'
import { LibrarySidebar } from '../../src/app/layout/LibrarySidebar'
import { noticeStore } from '../../src/app/services/notices'
import { DND_MIME } from '../../src/app/utils/dnd'
import type { DragPayload } from '../../src/app/utils/dnd'
import { fakeData } from '../helpers/fakeData'
import { chooseFiles, textFile } from '../helpers/fileDialog'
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

  it('offer the lists the library makes itself', async () => {
    await renderSidebar()
    fireEvent.click(button(/Most played/))

    expect(app.ui.selectedList).toBe('most-played')
    expect(button(/Most played/)).toHaveAttribute('aria-current', 'true')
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
  const importing = () =>
    fireEvent.click(button(/Import playlist/))

  it('become playlists of the tracks that are here, and say how many are not', async () => {
    await renderSidebar()
    await chooseFiles(importing, textFile('Road trip.m3u8', 'D:\\Songs\\jazz\\three.mp3\nrock/one.mp3\nrock/one.mp3\ngone.mp3'))

    await waitFor(() =>
      expect(app.library.playlists).toMatchObject([{ name: 'Road trip' }]))
    expect(idsOf(app.library.playlists[0]?.tracks ?? [])).toEqual([ '/music/jazz/three.mp3', '/music/rock/one.mp3' ])
    expect(app.ui.selectedPlaylistId).toBe(app.library.playlists[0]?.id)
    expect(noticeStore.getSnapshot().at(-1)?.message).toBe('Imported “Road trip” with 2 tracks; 1 not in your library')
  })

  it('with nothing to play in them are said to be so', async () => {
    await renderSidebar()
    await chooseFiles(importing, textFile('Elsewhere.m3u', 'gone.mp3'))
    await waitFor(() =>
      expect(noticeStore.getSnapshot().at(-1)).toMatchObject({ tone: 'error', message: 'Nothing in “Elsewhere” is in your library' }))
    expect(app.library.playlists).toEqual([])
  })

  describe('the sections', () => {
    const headings = () =>
      Array.from(document.querySelectorAll('.sidebar-sections summary'))

    const titles = () =>
      headings().map(heading =>
        heading.textContent)

    it('are where they were dragged to', async () => {
      await renderSidebar()
      expect(titles()).toEqual([ 'Playback', 'Collections', 'Folders', 'Playlists' ])

      const held         = new Map<string, string>()
      const dataTransfer = {
        get types () {
          return [ ...held.keys() ]
        },
        setData: (type: string, value: string) =>
          held.set(type, value),
        getData: (type: string) =>
          held.get(type),
      }

      // Every box is at nought in here, so that below them all is the end of the list.
      const [ playback ] = headings()
      fireEvent.dragStart(playback!, { dataTransfer })
      fireEvent.dragOver(playback!, { dataTransfer, clientY: 100 })
      fireEvent.drop(playback!, { dataTransfer })
      expect(titles()).toEqual([ 'Collections', 'Folders', 'Playlists', 'Playback' ])
    })

    it('are moved from the keyboard, and no further than there is', async () => {
      await renderSidebar()

      const press = (at: number, key: string) =>
        fireEvent.keyDown(headings()[at]!, { key, altKey: true })

      press(0, 'ArrowUp')
      press(0, 'ArrowDown')
      expect(titles()).toEqual([ 'Collections', 'Playback', 'Folders', 'Playlists' ])
      press(3, 'ArrowDown')
      press(3, 'ArrowUp')
      expect(titles()).toEqual([ 'Collections', 'Playback', 'Playlists', 'Folders' ])
    })
  })
})
