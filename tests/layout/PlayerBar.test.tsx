import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useAudio, useLibrary, useUI } from '../../src/app/contexts'
import { useWindowTitle } from '../../src/app/hooks/useWindowTitle'
import { PlayerBar } from '../../src/app/layout/PlayerBar'
import { fakeData } from '../helpers/fakeData'
import { makeTrack } from '../helpers/fixtures'
import { renderWithProviders } from '../helpers/renderWithProviders'


const TRACK = makeTrack({ id: '/music/1.mp3', title: 'One', artist: 'X', album: 'Loud' })

let app: AppType

type AppType = { audio: ReturnType<typeof useAudio>; library: ReturnType<typeof useLibrary>; ui: ReturnType<typeof useUI> }

function Probe () {
  app = { audio: useAudio(), library: useLibrary(), ui: useUI() }
  useWindowTitle()
  return null
}

async function renderBar () {
  const data = fakeData()
  renderWithProviders(
    <>
      <Probe />
      <PlayerBar />
    </>, { data })
  act(() => {
    data.emit({ type: 'hydrate-batch', tracks: [ TRACK ]})
    data.emit({ type: 'hydrate-done' })
  })
}

const rightClick = () =>
  fireEvent.contextMenu(screen.getByRole('article', { name: /playing|Player/ }))

const item = (name: string) =>
  screen.queryByRole('button', { name, hidden: true })

describe('PlayerBar', () => {
  it('has the menu of the track that is in it', async () => {
    await renderBar()
    rightClick()
    expect(item('Go to artist')).toBeNull()

    await act(async () =>
      app.audio.playQueue([ TRACK ], 0))
    rightClick()
    fireEvent.click(item('Go to artist')!)
    expect(app.ui.selectedGroup).toEqual({ grouping: 'artist', key: 'X', label: 'X' })
  })

  it('has the window named after it, for as long as it plays', async () => {
    await renderBar()
    expect(document.title).toBe('Desktop Audio')
    await act(async () =>
      app.audio.playQueue([ TRACK ], 0))
    expect(document.title).toBe('One – X – Desktop Audio')
    act(() =>
      app.audio.toggle())
    expect(document.title).toBe('Desktop Audio')
  })
})
